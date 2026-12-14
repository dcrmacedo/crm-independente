-- Etapa 07: enfileiramento de webhooks de saída, fila de entregas, retry com backoff e desativação por falhas.
-- Entrega HTTP real NÃO acontece aqui: é feita pelo despachante (Edge Function, não implantada), que usa
-- claim_webhook_deliveries e complete_webhook_delivery com service_role. Este arquivo só cria o estado e as regras.
--
-- Regras de retry: até 6 tentativas no total. Intervalos após falhas: 1 min, 5 min, 30 min, 2 h, 12 h.
-- Desativação: 10 falhas consecutivas no mesmo webhook desativam o webhook (motivo "failures") e cancelam
-- as entregas pendentes. Reativação manual zera o contador.
-- Payload mínimo: identificadores, situações e valores de campo. Sem textos livres (descrições, notas, mensagens).

create or replace function public.webhook_enqueue_event(
  p_tenant uuid, p_type text, p_record uuid, p_key text, p_data jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event uuid := extensions.gen_random_uuid();
begin
  insert into public.webhook_deliveries (tenant_id, endpoint_id, event_id, event_type, event_key, payload)
  select e.tenant_id, e.id, v_event, p_type, p_type || ':' || p_record::text || ':' || p_key,
         jsonb_build_object('id', v_event, 'type', p_type, 'tenant_id', p_tenant,
                            'occurred_at', now(), 'data', p_data)
    from public.webhook_endpoints e
   where e.tenant_id = p_tenant and e.status = 'active' and p_type = any (e.events)
  on conflict (endpoint_id, event_key) do nothing;
end;
$$;
revoke all on function public.webhook_enqueue_event(uuid, text, uuid, text, jsonb) from public, anon, authenticated;

-- ----------------------------------------------------------------------------- gatilhos nos módulos existentes
create or replace function public.opportunities_webhook()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := jsonb_build_object('id', new.id, 'pipeline_id', new.pipeline_id, 'stage_id', new.stage_id,
                                     'outcome', new.outcome, 'value', new.value, 'currency', new.currency);
begin
  if new.stage_id is distinct from old.stage_id then
    perform public.webhook_enqueue_event(new.tenant_id, 'opportunity.stage_changed', new.id,
      'stage:' || new.stage_id::text || ':' || txid_current()::text, v_data);
  end if;
  if new.outcome is distinct from old.outcome and new.outcome = 'won' then
    perform public.webhook_enqueue_event(new.tenant_id, 'opportunity.won', new.id, 'won:' || txid_current()::text, v_data);
  elsif new.outcome is distinct from old.outcome and new.outcome = 'lost' then
    perform public.webhook_enqueue_event(new.tenant_id, 'opportunity.lost', new.id, 'lost:' || txid_current()::text, v_data);
  end if;
  return new;
end;
$$;
revoke all on function public.opportunities_webhook() from public, anon, authenticated;
create trigger opportunities_webhook
  after update on public.opportunities
  for each row execute function public.opportunities_webhook();

create or replace function public.tickets_webhook()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_data jsonb := jsonb_build_object('id', new.id, 'number', new.number, 'state', new.state,
                                     'priority', new.priority, 'category', new.category);
begin
  if tg_op = 'INSERT' then
    perform public.webhook_enqueue_event(new.tenant_id, 'ticket.created', new.id, 'created', v_data);
  elsif new.state is distinct from old.state then
    perform public.webhook_enqueue_event(new.tenant_id, 'ticket.state_changed', new.id,
      'state:' || new.state || ':' || txid_current()::text, v_data);
  end if;
  return new;
end;
$$;
revoke all on function public.tickets_webhook() from public, anon, authenticated;
create trigger tickets_webhook
  after insert or update on public.tickets
  for each row execute function public.tickets_webhook();

create or replace function public.tasks_webhook()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.state = 'concluida' and old.state is distinct from new.state then
    perform public.webhook_enqueue_event(new.tenant_id, 'task.completed', new.id, 'completed:' || txid_current()::text,
      jsonb_build_object('id', new.id, 'state', new.state, 'priority', new.priority, 'task_type', new.task_type));
  end if;
  return new;
end;
$$;
revoke all on function public.tasks_webhook() from public, anon, authenticated;
create trigger tasks_webhook
  after update on public.tasks
  for each row execute function public.tasks_webhook();

-- ----------------------------------------------------------------------------- despacho (somente service_role)
create or replace function public.claim_webhook_deliveries(p_limit integer default 20)
returns table (
  delivery_id uuid, endpoint_id uuid, tenant_id uuid, url text, signing_secret text,
  event_id uuid, event_type text, payload jsonb, attempts integer
)
language sql
security definer
set search_path = ''
volatile
as $$
  with due as (
    select d.id
      from public.webhook_deliveries d
      join public.webhook_endpoints e on e.tenant_id = d.tenant_id and e.id = d.endpoint_id
     where d.status = 'pending' and d.next_attempt_at <= now()
       and (d.locked_until is null or d.locked_until < now()) and e.status = 'active'
     order by d.next_attempt_at
     limit greatest(1, least(coalesce(p_limit, 20), 100))
     for update of d skip locked
  ), claimed as (
    update public.webhook_deliveries d
       set locked_until = now() + interval '2 minutes', updated_at = now()
      from due
     where d.id = due.id
    returning d.*
  )
  select c.id, c.endpoint_id, c.tenant_id, e.url, e.signing_secret, c.event_id, c.event_type, c.payload, c.attempts
    from claimed c
    join public.webhook_endpoints e on e.tenant_id = c.tenant_id and e.id = c.endpoint_id;
$$;

create or replace function public.complete_webhook_delivery(
  p_id uuid, p_success boolean, p_status_code integer, p_error_code text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_backoff interval[] := array['1 minute', '5 minutes', '30 minutes', '2 hours', '12 hours']::interval[];
  v_d public.webhook_deliveries;
  v_next integer;
  v_failures integer;
  v_status text;
begin
  select * into v_d from public.webhook_deliveries where id = p_id for update;
  if not found then
    raise exception 'Entrega não encontrada' using errcode = 'P0002';
  end if;
  -- Entrega já concluída, cancelada ou morta não muda de situação por resultado tardio.
  if v_d.status <> 'pending' then
    return v_d.status;
  end if;

  if p_success then
    update public.webhook_deliveries
       set status = 'succeeded', attempts = attempts + 1, locked_until = null, delivered_at = now(),
           last_status_code = p_status_code, last_error_code = null, updated_at = now()
     where id = p_id;
    update public.webhook_endpoints set consecutive_failures = 0, updated_at = now()
     where tenant_id = v_d.tenant_id and id = v_d.endpoint_id;
    return 'succeeded';
  end if;

  v_next := v_d.attempts + 1;
  v_status := case when v_next >= 6 then 'dead' else 'pending' end;
  update public.webhook_deliveries
     set status = v_status, attempts = v_next, locked_until = null,
         next_attempt_at = case when v_status = 'pending' then now() + v_backoff[v_next] else next_attempt_at end,
         last_status_code = p_status_code, last_error_code = left(coalesce(p_error_code, 'unknown'), 80),
         updated_at = now()
   where id = p_id;

  update public.webhook_endpoints set consecutive_failures = consecutive_failures + 1, updated_at = now()
   where tenant_id = v_d.tenant_id and id = v_d.endpoint_id
  returning consecutive_failures into v_failures;

  if v_failures >= 10 then
    update public.webhook_endpoints set status = 'disabled', disabled_reason = 'failures', updated_at = now()
     where tenant_id = v_d.tenant_id and id = v_d.endpoint_id and status = 'active';
    update public.webhook_deliveries set status = 'cancelled', updated_at = now()
     where tenant_id = v_d.tenant_id and endpoint_id = v_d.endpoint_id and status = 'pending';
    perform public.record_audit(v_d.tenant_id, 'webhook_endpoint.disabled_by_failures', 'webhook_endpoints',
      v_d.endpoint_id::text, '{}'::jsonb);
    return 'cancelled';
  end if;
  return v_status;
end;
$$;

revoke all on function public.claim_webhook_deliveries(integer) from public, anon, authenticated;
revoke all on function public.complete_webhook_delivery(uuid, boolean, integer, text) from public, anon, authenticated;
grant execute on function public.claim_webhook_deliveries(integer) to service_role;
grant execute on function public.complete_webhook_delivery(uuid, boolean, integer, text) to service_role;
