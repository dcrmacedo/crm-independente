-- =============================================================================
-- Etapa 06 — Tarefas e automações: permissões, integridade, auditoria, RLS, validação,
-- motor de execução (gatilho → condições → ações) e RPCs de teste e duplicação.
-- Incremental: não remove nem enfraquece políticas existentes.
-- =============================================================================

-- Permissões adicionais (aditivo). Automações são de configuração da conta: admin total, gestor e leitura só leem.
insert into public.role_permissions (role_key, module, action, scope) values
  ('gestor',  'activities', 'delete', 'team'),
  ('gestor',  'automation', 'view',   'tenant'),
  ('leitura', 'activities', 'view',   'tenant'),
  ('leitura', 'automation', 'view',   'tenant')
on conflict (role_key, module, action) do nothing;

-- Profundidade do motor: evita cadeias de automações infinitas (uma ação dispara outro gatilho).
create or replace function public.automation_depth()
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(current_setting('crm.automation_depth', true), ''), '0')::integer;
$$;

-- ----------------------------------------------------------------------------- tarefas
create or replace function public.tasks_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auto boolean := public.automation_depth() > 0;
begin
  if tg_op = 'INSERT' then
    if not v_auto and auth.uid() is not null and not public.is_active_member(new.tenant_id) then
      raise exception 'Sem acesso à conta' using errcode = '42501';
    end if;
    if new.origin = 'automacao' and not v_auto then
      raise exception 'Origem automática só pelo motor de automações' using errcode = '42501';
    end if;
    if new.state <> 'pendente' then
      raise exception 'Uma tarefa nova começa pendente' using errcode = 'P0001';
    end if;
    new.created_by := auth.uid();
    new.updated_by := auth.uid();
    if new.owner_user_id is null then
      new.owner_user_id := auth.uid();  -- responsável padrão: quem criou
    end if;
    new.completed_at := null;
  else
    if new.tenant_id <> old.tenant_id then
      raise exception 'Não é permitido mudar a conta de uma tarefa' using errcode = '42501';
    end if;
    if new.origin <> old.origin then
      raise exception 'A origem da tarefa não pode ser alterada' using errcode = '42501';
    end if;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_by := auth.uid();
    if not v_auto and new.status is distinct from old.status
       and not public.can_access_record(old.tenant_id, old.owner_user_id, 'activities', 'delete') then
      raise exception 'Sem permissão para ativar ou desativar esta tarefa' using errcode = '42501';
    end if;
    if new.state is distinct from old.state then
      new.completed_at := case when new.state = 'concluida' then now() else null end;
    end if;
  end if;

  -- Vínculos só podem apontar para registros visíveis ao usuário (o motor já respeitou o disparo).
  if not v_auto then
    if new.opportunity_id is not null and (tg_op = 'INSERT' or new.opportunity_id is distinct from old.opportunity_id) then
      if not exists (select 1 from public.opportunities o where o.id = new.opportunity_id and o.tenant_id = new.tenant_id
                     and public.can_access_record(o.tenant_id, o.owner_user_id, 'pipeline', 'view')) then
        raise exception 'Oportunidade vinculada não encontrada ou sem acesso' using errcode = 'P0001';
      end if;
    end if;
    if new.ticket_id is not null and (tg_op = 'INSERT' or new.ticket_id is distinct from old.ticket_id) then
      if not exists (select 1 from public.tickets t where t.id = new.ticket_id and t.tenant_id = new.tenant_id
                     and public.can_access_record(t.tenant_id, t.owner_user_id, 'support', 'view')) then
        raise exception 'Chamado vinculado não encontrado ou sem acesso' using errcode = 'P0001';
      end if;
    end if;
    if new.company_id is not null and (tg_op = 'INSERT' or new.company_id is distinct from old.company_id) then
      if not exists (select 1 from public.companies c where c.id = new.company_id and c.tenant_id = new.tenant_id
                     and public.can_access_record(c.tenant_id, c.owner_user_id, 'companies', 'view')) then
        raise exception 'Empresa vinculada não encontrada ou sem acesso' using errcode = 'P0001';
      end if;
    end if;
    if new.contact_id is not null and (tg_op = 'INSERT' or new.contact_id is distinct from old.contact_id) then
      if not exists (select 1 from public.contacts c where c.id = new.contact_id and c.tenant_id = new.tenant_id
                     and public.can_access_record(c.tenant_id, c.owner_user_id, 'contacts', 'view')) then
        raise exception 'Contato vinculado não encontrado ou sem acesso' using errcode = 'P0001';
      end if;
    end if;
  end if;
  return new;
end;
$$;

create trigger tasks_before_write
  before insert or update on public.tasks
  for each row execute function public.tasks_before_write();

-- Auditoria: ações e nomes de campos. Título e descrição nunca entram no registro.
create or replace function public.tasks_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fields text[] := '{}';
  v_action text;
begin
  if tg_op = 'INSERT' then
    perform public.record_audit(new.tenant_id,
      case when new.origin = 'automacao' then 'task.created_by_automation' else 'task.created' end,
      'tasks', new.id::text, jsonb_build_object('op', 'INSERT'));
    return new;
  end if;

  select coalesce(array_agg(n.key order by n.key), '{}')
    into v_fields
  from jsonb_each(to_jsonb(new)) n
  join jsonb_each(to_jsonb(old)) o on o.key = n.key
  where n.value is distinct from o.value
    and n.key not in ('updated_at', 'updated_by', 'completed_at', 'created_at', 'created_by');

  if cardinality(v_fields) = 0 then
    return new;
  end if;

  v_action := case
    when new.status is distinct from old.status and new.status = 'inactive' then 'task.deactivated'
    when new.status is distinct from old.status then 'task.reactivated'
    when new.state is distinct from old.state and new.state = 'concluida' then 'task.completed'
    when new.state is distinct from old.state and new.state = 'cancelada' then 'task.cancelled'
    when new.state is distinct from old.state then 'task.reopened'
    when new.owner_user_id is distinct from old.owner_user_id then 'task.owner_changed'
    else 'task.updated'
  end;

  perform public.record_audit(new.tenant_id, v_action, 'tasks', new.id::text,
                              jsonb_build_object('op', 'UPDATE', 'fields', to_jsonb(v_fields)));
  return new;
end;
$$;

create trigger tasks_audit
  after insert or update on public.tasks
  for each row execute function public.tasks_audit();

alter table public.tasks enable row level security;

revoke all on public.tasks from anon, authenticated;
grant select on public.tasks to authenticated;
grant insert (tenant_id, title, description, task_type, priority, due_at, reminder_at, duration_minutes,
              owner_user_id, company_id, contact_id, opportunity_id, ticket_id) on public.tasks to authenticated;
grant update (title, description, task_type, priority, state, status, due_at, reminder_at, duration_minutes,
              owner_user_id, company_id, contact_id, opportunity_id, ticket_id) on public.tasks to authenticated;
-- Sem DELETE para clientes: a exclusão é lógica (status = 'inactive').

create policy tasks_select on public.tasks for select to authenticated
  using (public.is_active_member(tenant_id)
         and public.can_access_record(tenant_id, owner_user_id, 'activities', 'view'));
create policy tasks_insert on public.tasks for insert to authenticated
  with check (public.can_access_record(tenant_id, owner_user_id, 'activities', 'create'));
create policy tasks_update on public.tasks for update to authenticated
  using (public.can_access_record(tenant_id, owner_user_id, 'activities', 'edit'))
  with check (public.can_access_record(tenant_id, owner_user_id, 'activities', 'edit'));

create policy audit_logs_select_tarefas on public.audit_logs for select to authenticated
  using (
    audit_logs.entity = 'tasks' and exists (
      select 1 from public.tasks t
      where t.id::text = audit_logs.entity_id and t.tenant_id = audit_logs.tenant_id
        and public.can_access_record(t.tenant_id, t.owner_user_id, 'activities', 'view'))
  );

-- ----------------------------------------------------------------------------- automações
-- Campos que cada gatilho pode usar em condições.
create or replace function public.automation_fields(p_trigger text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case
    when p_trigger in ('opportunity_stage_changed', 'opportunity_won', 'opportunity_lost')
      then array['stage_id', 'pipeline_id', 'outcome', 'probability', 'value', 'source', 'owner_user_id']
    when p_trigger in ('ticket_created', 'ticket_state_changed')
      then array['state', 'priority', 'category', 'owner_user_id']
    when p_trigger = 'task_completed'
      then array['priority', 'task_type', 'owner_user_id']
    else array[]::text[]
  end;
$$;

-- Valida condições e ações na gravação. Nenhuma ação aceita texto livre além de título e rótulos fixos.
create or replace function public.automation_validate_definition()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  c jsonb;
  a jsonb;
  v_fields text[];
  v_module text;
  v_t text;
begin
  if new.name is null or new.name = '' then
    raise exception 'Nome do fluxo obrigatório' using errcode = 'P0001';
  end if;
  v_fields := public.automation_fields(new.trigger_type);
  v_module := case when new.trigger_type like 'opportunity%' then 'opportunities'
                   when new.trigger_type like 'ticket%' then 'tickets' else 'tasks' end;

  for c in select * from jsonb_array_elements(new.conditions) loop
    if jsonb_typeof(c) <> 'object' then
      raise exception 'Condição inválida' using errcode = 'P0001';
    end if;
    if c->>'field' is null or not (c->>'field' = any(v_fields)) then
      raise exception 'Campo de condição não permitido para este gatilho' using errcode = 'P0001';
    end if;
    if c->>'op' is null or c->>'op' not in ('eq', 'neq', 'gt', 'lt', 'empty', 'filled') then
      raise exception 'Operador de condição inválido' using errcode = 'P0001';
    end if;
    if c->>'op' in ('eq', 'neq', 'gt', 'lt') and (c->>'value' is null or char_length(c->>'value') > 120) then
      raise exception 'Condição sem valor (ou valor longo demais)' using errcode = 'P0001';
    end if;
    if c->>'op' in ('gt', 'lt') then
      if c->>'field' not in ('value', 'probability') then
        raise exception 'Comparação numérica só vale para valor e probabilidade' using errcode = 'P0001';
      end if;
      if (c->>'value') !~ '^-?[0-9]+(\.[0-9]+)?$' then
        raise exception 'Valor numérico inválido' using errcode = 'P0001';
      end if;
    end if;
  end loop;

  for a in select * from jsonb_array_elements(new.actions) loop
    if jsonb_typeof(a) <> 'object' then
      raise exception 'Ação inválida' using errcode = 'P0001';
    end if;
    v_t := a->>'type';
    if v_t is null then
      raise exception 'Tipo de ação obrigatório' using errcode = 'P0001';
    end if;
    if v_t = 'create_task' then
      if char_length(coalesce(a->>'title', '')) not between 3 and 160 then
        raise exception 'Título da tarefa deve ter entre 3 e 160 caracteres' using errcode = 'P0001';
      end if;
      if coalesce(a->>'task_type', 'retorno') not in ('ligacao', 'reuniao', 'demonstracao', 'visita', 'email', 'retorno', 'proposta', 'personalizada') then
        raise exception 'Tipo de tarefa inválido' using errcode = 'P0001';
      end if;
      if coalesce(a->>'priority', 'media') not in ('baixa', 'media', 'alta', 'urgente') then
        raise exception 'Prioridade inválida' using errcode = 'P0001';
      end if;
      if a->>'due_in_hours' is not null and ((a->>'due_in_hours') !~ '^[0-9]{1,5}$' or (a->>'due_in_hours')::int > 8760) then
        raise exception 'Prazo em horas inválido (0 a 8760)' using errcode = 'P0001';
      end if;
    elsif v_t = 'set_owner' then
      if v_module not in ('opportunities', 'tickets') then
        raise exception 'Ação de responsável não se aplica a este gatilho' using errcode = 'P0001';
      end if;
      if (a->>'user_id') is null or (a->>'user_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or not exists (select 1 from public.memberships m
                        where m.tenant_id = new.tenant_id and m.user_id = (a->>'user_id')::uuid and m.status = 'active') then
        raise exception 'Responsável deve ser membro ativo da conta' using errcode = 'P0001';
      end if;
    elsif v_t = 'set_ticket_priority' then
      if v_module <> 'tickets' then
        raise exception 'Ação de prioridade só se aplica a chamados' using errcode = 'P0001';
      end if;
      if coalesce(a->>'priority', '') not in ('baixa', 'media', 'alta', 'urgente') then
        raise exception 'Prioridade inválida' using errcode = 'P0001';
      end if;
    else
      raise exception 'Tipo de ação inválido' using errcode = 'P0001';
    end if;
  end loop;
  return new;
end;
$$;

create trigger automation_flows_validate
  before insert or update on public.automation_flows
  for each row execute function public.automation_validate_definition();

-- Versão sobe quando a definição (gatilho, condições ou ações) muda. Execuções guardam a versão usada.
create or replace function public.automation_flows_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.tenant_id <> old.tenant_id then
    raise exception 'Não é permitido mudar a conta de um fluxo' using errcode = '42501';
  end if;
  if new.trigger_type is distinct from old.trigger_type
     or new.conditions is distinct from old.conditions
     or new.actions is distinct from old.actions then
    new.version := old.version + 1;
  end if;
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  new.updated_by := auth.uid();
  return new;
end;
$$;

create trigger automation_flows_version
  before update on public.automation_flows
  for each row execute function public.automation_flows_version();

create or replace function public.automation_flows_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null and not public.is_active_member(new.tenant_id) then
    raise exception 'Sem acesso à conta' using errcode = '42501';
  end if;
  new.created_by := auth.uid();
  new.updated_by := auth.uid();
  -- Fluxo novo nasce em rascunho: ativação é uma ação separada e auditada.
  new.flow_status := 'rascunho';
  new.version := 1;
  return new;
end;
$$;

create trigger automation_flows_before_insert
  before insert on public.automation_flows
  for each row execute function public.automation_flows_before_insert();

create or replace function public.automation_flows_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fields text[] := '{}';
begin
  if tg_op = 'INSERT' then
    perform public.record_audit(new.tenant_id, 'automation.flow_created', 'automation_flows', new.id::text,
                                jsonb_build_object('op', 'INSERT', 'version', new.version));
    return new;
  end if;

  if new.flow_status is distinct from old.flow_status then
    perform public.record_audit(new.tenant_id, 'automation.flow_status_changed', 'automation_flows', new.id::text,
                                jsonb_build_object('op', 'UPDATE', 'version', new.version));
  end if;
  if new.status is distinct from old.status then
    perform public.record_audit(new.tenant_id,
      case when new.status = 'inactive' then 'automation.flow_deactivated' else 'automation.flow_reactivated' end,
      'automation_flows', new.id::text, jsonb_build_object('op', 'UPDATE'));
  end if;

  select coalesce(array_agg(n.key order by n.key), '{}')
    into v_fields
  from jsonb_each(to_jsonb(new)) n
  join jsonb_each(to_jsonb(old)) o on o.key = n.key
  where n.value is distinct from o.value
    and n.key not in ('updated_at', 'updated_by', 'flow_status', 'status', 'version', 'created_at', 'created_by');

  if cardinality(v_fields) > 0 then
    perform public.record_audit(new.tenant_id, 'automation.flow_updated', 'automation_flows', new.id::text,
      jsonb_build_object('op', 'UPDATE', 'version', new.version, 'fields', to_jsonb(v_fields)));
  end if;
  return new;
end;
$$;

create trigger automation_flows_audit
  after insert or update on public.automation_flows
  for each row execute function public.automation_flows_audit();

-- Condições: avalia o conjunto (E). Usado pelo motor e pela simulação.
create or replace function public.automation_conditions_match(p_conditions jsonb, p_payload jsonb)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  c jsonb;
  v_field text;
  v_op text;
  v_value text;
  v_actual text;
begin
  for c in select * from jsonb_array_elements(p_conditions) loop
    v_field := c->>'field';
    v_op := c->>'op';
    v_value := c->>'value';
    v_actual := p_payload->>v_field;
    if v_op = 'eq' and v_actual is distinct from v_value then return false; end if;
    if v_op = 'neq' and v_actual is not distinct from v_value then return false; end if;
    if v_op = 'gt' and not (v_actual is not null and v_actual::numeric > v_value::numeric) then return false; end if;
    if v_op = 'lt' and not (v_actual is not null and v_actual::numeric < v_value::numeric) then return false; end if;
    if v_op = 'empty' and coalesce(v_actual, '') <> '' then return false; end if;
    if v_op = 'filled' and coalesce(v_actual, '') = '' then return false; end if;
  end loop;
  return true;
end;
$$;

-- Motor. Roda na mesma transação do registro que disparou (AFTER trigger).
-- Idempotência: uma execução por (conta, fluxo, chave do evento); evento repetido não faz nada.
-- Falha de uma ação é registrada e não desfaz a alteração que a disparou.
create or replace function public.run_automations(
  p_tenant uuid, p_trigger text, p_record_table text, p_record_id uuid, p_payload jsonb, p_event_key text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
  a jsonb;
  v_depth integer := public.automation_depth();
  v_exec uuid;
  v_started timestamptz;
  v_results jsonb;
  v_status text;
  v_err text;
  v_ref uuid;
  v_user uuid;
begin
  for f in
    select * from public.automation_flows
    where tenant_id = p_tenant and trigger_type = p_trigger and flow_status = 'ativo' and status = 'active'
    order by created_at, id
  loop
    if not public.automation_conditions_match(f.conditions, p_payload) then
      continue;
    end if;
    v_started := clock_timestamp();

    if v_depth >= 3 then
      insert into public.automation_executions
        (tenant_id, flow_id, flow_version, trigger_type, event_key, record_table, record_id, status,
         actor_user_id, decisions, error_code, started_at, finished_at, duration_ms)
      values (p_tenant, f.id, f.version, p_trigger, p_event_key, p_record_table, p_record_id, 'skipped',
              auth.uid(), '{"matched": true}', 'profundidade_maxima', v_started, clock_timestamp(), 0)
      on conflict (tenant_id, flow_id, event_key) do nothing;
      continue;
    end if;

    insert into public.automation_executions
      (tenant_id, flow_id, flow_version, trigger_type, event_key, record_table, record_id, status,
       actor_user_id, decisions, started_at)
    values (p_tenant, f.id, f.version, p_trigger, p_event_key, p_record_table, p_record_id, 'succeeded',
            auth.uid(), '{"matched": true}', v_started)
    on conflict (tenant_id, flow_id, event_key) do nothing
    returning id into v_exec;

    if v_exec is null then
      continue;  -- evento já processado por este fluxo
    end if;

    v_results := '[]'::jsonb;
    v_status := 'succeeded';
    v_err := null;
    perform set_config('crm.automation_depth', (v_depth + 1)::text, true);

    for a in select * from jsonb_array_elements(f.actions) loop
      begin
        if a->>'type' = 'create_task' then
          insert into public.tasks
            (tenant_id, title, task_type, priority, due_at, owner_user_id, origin,
             company_id, contact_id, opportunity_id, ticket_id)
          values (
            p_tenant, a->>'title', coalesce(a->>'task_type', 'retorno'), coalesce(a->>'priority', 'media'),
            case when a->>'due_in_hours' is null then null
                 else now() + ((a->>'due_in_hours')::int * interval '1 hour') end,
            coalesce(nullif(p_payload->>'owner_user_id', '')::uuid, auth.uid()), 'automacao',
            nullif(p_payload->>'company_id', '')::uuid, nullif(p_payload->>'contact_id', '')::uuid,
            case when p_record_table = 'opportunities' then p_record_id end,
            case when p_record_table = 'tickets' then p_record_id end)
          returning id into v_ref;
          v_results := v_results || jsonb_build_array(jsonb_build_object('type', 'create_task', 'status', 'ok', 'ref_id', v_ref));

        elsif a->>'type' = 'set_owner' then
          v_user := (a->>'user_id')::uuid;
          if p_record_table = 'opportunities' then
            update public.opportunities set owner_user_id = v_user where id = p_record_id and tenant_id = p_tenant;
          elsif p_record_table = 'tickets' then
            update public.tickets set owner_user_id = v_user where id = p_record_id and tenant_id = p_tenant;
          else
            raise exception 'Ação de responsável não se aplica' using errcode = 'P0001';
          end if;
          v_results := v_results || jsonb_build_array(jsonb_build_object('type', 'set_owner', 'status', 'ok'));

        elsif a->>'type' = 'set_ticket_priority' then
          update public.tickets set priority = a->>'priority' where id = p_record_id and tenant_id = p_tenant;
          v_results := v_results || jsonb_build_array(jsonb_build_object('type', 'set_ticket_priority', 'status', 'ok'));

        else
          raise exception 'Tipo de ação inválido' using errcode = 'P0001';
        end if;
      exception when others then
        v_status := 'failed';
        v_err := coalesce(v_err, sqlstate);
        v_results := v_results || jsonb_build_array(jsonb_build_object('type', a->>'type', 'status', 'failed', 'error_code', sqlstate));
      end;
    end loop;

    perform set_config('crm.automation_depth', v_depth::text, true);
    update public.automation_executions
       set status = v_status, actions_result = v_results, error_code = v_err,
           finished_at = clock_timestamp(),
           duration_ms = (extract(epoch from clock_timestamp() - v_started) * 1000)::integer
     where id = v_exec;
  end loop;
end;
$$;

-- Gatilhos de origem: oportunidades, chamados e tarefas.
create or replace function public.opportunities_automation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
begin
  if tg_op <> 'UPDATE' then
    return new;
  end if;
  v_payload := jsonb_build_object(
    'id', new.id, 'stage_id', new.stage_id, 'pipeline_id', new.pipeline_id, 'outcome', new.outcome,
    'value', new.value, 'probability', new.probability, 'source', new.source,
    'owner_user_id', new.owner_user_id, 'company_id', new.company_id, 'contact_id', new.contact_id);
  if new.stage_id is distinct from old.stage_id then
    perform public.run_automations(new.tenant_id, 'opportunity_stage_changed', 'opportunities', new.id, v_payload,
                                   'stage:' || new.stage_id::text || ':' || txid_current()::text);
  end if;
  if new.outcome is distinct from old.outcome and new.outcome in ('won', 'lost') then
    perform public.run_automations(new.tenant_id,
      case when new.outcome = 'won' then 'opportunity_won' else 'opportunity_lost' end,
      'opportunities', new.id, v_payload, 'outcome:' || new.outcome || ':' || txid_current()::text);
  end if;
  return new;
end;
$$;

create trigger opportunities_automation
  after update on public.opportunities
  for each row execute function public.opportunities_automation();

create or replace function public.tickets_automation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
begin
  v_payload := jsonb_build_object(
    'id', new.id, 'state', new.state, 'priority', new.priority, 'category', new.category,
    'owner_user_id', new.owner_user_id, 'company_id', new.company_id, 'contact_id', new.contact_id);
  if tg_op = 'INSERT' then
    perform public.run_automations(new.tenant_id, 'ticket_created', 'tickets', new.id, v_payload,
                                   'created:' || new.id::text);
  elsif new.state is distinct from old.state then
    perform public.run_automations(new.tenant_id, 'ticket_state_changed', 'tickets', new.id, v_payload,
                                   'state:' || new.state || ':' || txid_current()::text);
  end if;
  return new;
end;
$$;

create trigger tickets_automation
  after insert or update on public.tickets
  for each row execute function public.tickets_automation();

create or replace function public.tasks_automation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
begin
  if tg_op = 'UPDATE' and new.state = 'concluida' and old.state is distinct from 'concluida' then
    v_payload := jsonb_build_object(
      'id', new.id, 'priority', new.priority, 'task_type', new.task_type, 'owner_user_id', new.owner_user_id);
    perform public.run_automations(new.tenant_id, 'task_completed', 'tasks', new.id, v_payload,
                                   'completed:' || new.id::text || ':' || txid_current()::text);
  end if;
  return new;
end;
$$;

create trigger tasks_automation
  after update on public.tasks
  for each row execute function public.tasks_automation();

-- ----------------------------------------------------------------------------- RLS e grants (automações)
alter table public.automation_flows enable row level security;
alter table public.automation_executions enable row level security;

revoke all on public.automation_flows from anon, authenticated;
revoke all on public.automation_executions from anon, authenticated;
grant select on public.automation_flows to authenticated;
grant insert (tenant_id, name, description, trigger_type, conditions, actions) on public.automation_flows to authenticated;
grant update (name, description, trigger_type, conditions, actions, flow_status, status) on public.automation_flows to authenticated;
grant select on public.automation_executions to authenticated;

create policy automation_flows_select on public.automation_flows for select to authenticated
  using (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'automation', 'view'));
create policy automation_flows_insert on public.automation_flows for insert to authenticated
  with check (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'automation', 'configure'));
create policy automation_flows_update on public.automation_flows for update to authenticated
  using (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'automation', 'configure'))
  with check (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'automation', 'configure'));

create policy automation_executions_select on public.automation_executions for select to authenticated
  using (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'automation', 'view'));

create policy audit_logs_select_automacao on public.audit_logs for select to authenticated
  using (
    audit_logs.entity = 'automation_flows' and exists (
      select 1 from public.automation_flows f
      where f.id::text = audit_logs.entity_id and f.tenant_id = audit_logs.tenant_id
        and public.has_permission(f.tenant_id, 'automation', 'view'))
  );

-- Simulação: avalia condições e lista as ações que seriam executadas. Não grava nada e não envia nada.
create or replace function public.simulate_automation_flow(p_flow uuid, p_payload jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
  v_match boolean;
begin
  select * into f from public.automation_flows where id = p_flow;
  if not found or not public.is_active_member(f.tenant_id) or not public.has_permission(f.tenant_id, 'automation', 'view') then
    raise exception 'Fluxo não encontrado ou sem acesso' using errcode = 'P0001';
  end if;
  v_match := public.automation_conditions_match(f.conditions, coalesce(p_payload, '{}'::jsonb));
  return jsonb_build_object(
    'dry_run', true,
    'trigger_type', f.trigger_type,
    'version', f.version,
    'matched', v_match,
    'planned_actions', case when v_match then f.actions else '[]'::jsonb end);
end;
$$;

-- Duplicação: cria cópia em rascunho, com nome único.
create or replace function public.duplicate_automation_flow(p_flow uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
  v_id uuid;
begin
  select * into f from public.automation_flows where id = p_flow;
  if not found or not public.is_active_member(f.tenant_id) or not public.has_permission(f.tenant_id, 'automation', 'configure') then
    raise exception 'Fluxo não encontrado ou sem permissão' using errcode = '42501';
  end if;
  insert into public.automation_flows (tenant_id, name, description, trigger_type, conditions, actions)
  values (f.tenant_id, left(f.name, 100) || ' (cópia ' || substr(gen_random_uuid()::text, 1, 6) || ')',
          f.description, f.trigger_type, f.conditions, f.actions)
  returning id into v_id;
  return v_id;
end;
$$;

-- Funções internas: só o banco as executa. Clientes podem apenas simular e duplicar.
revoke all on function public.automation_depth() from public, anon, authenticated;
revoke all on function public.automation_fields(text) from public, anon;
revoke all on function public.automation_conditions_match(jsonb, jsonb) from public, anon;
revoke all on function public.run_automations(uuid, text, text, uuid, jsonb, text) from public, anon, authenticated;
revoke all on function public.opportunities_automation() from public, anon, authenticated;
revoke all on function public.tickets_automation() from public, anon, authenticated;
revoke all on function public.tasks_automation() from public, anon, authenticated;
revoke all on function public.simulate_automation_flow(uuid, jsonb) from public, anon;
revoke all on function public.duplicate_automation_flow(uuid) from public, anon;
grant execute on function public.automation_fields(text) to authenticated;
grant execute on function public.simulate_automation_flow(uuid, jsonb) to authenticated;
grant execute on function public.duplicate_automation_flow(uuid) to authenticated;
