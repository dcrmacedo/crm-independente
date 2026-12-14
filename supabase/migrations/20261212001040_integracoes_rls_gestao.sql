-- Etapa 07: RLS, colunas sensíveis fora do alcance dos clientes, auditoria sem valores e RPCs de gestão.
-- Permissão: somente quem tem integrations.configure altera; integrations.view lê. Hoje só o administrador
-- possui essas permissões pela matriz de seed (nenhuma linha de seed foi alterada).
-- Clientes não têm INSERT/UPDATE/DELETE direto: toda escrita passa pelas RPCs abaixo (security definer).

alter table public.api_keys enable row level security;
alter table public.api_usage_log enable row level security;
alter table public.api_rate_windows enable row level security;
alter table public.webhook_endpoints enable row level security;
alter table public.webhook_deliveries enable row level security;
alter table public.inbound_sources enable row level security;
alter table public.inbound_events enable row level security;

-- ----------------------------------------------------------------------------- políticas de leitura
create policy api_keys_select_integracoes on public.api_keys for select to authenticated
  using (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'integrations', 'view'));
create policy api_usage_log_select_integracoes on public.api_usage_log for select to authenticated
  using (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'integrations', 'view'));
create policy webhook_endpoints_select_integracoes on public.webhook_endpoints for select to authenticated
  using (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'integrations', 'view'));
create policy webhook_deliveries_select_integracoes on public.webhook_deliveries for select to authenticated
  using (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'integrations', 'view'));
create policy inbound_sources_select_integracoes on public.inbound_sources for select to authenticated
  using (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'integrations', 'view'));
create policy inbound_events_select_integracoes on public.inbound_events for select to authenticated
  using (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'integrations', 'view'));
-- api_rate_windows: sem política alguma. Só funções security definer tocam nesta tabela.

-- ----------------------------------------------------------------------------- colunas
revoke all on public.api_keys, public.api_usage_log, public.api_rate_windows, public.webhook_endpoints,
  public.webhook_deliveries, public.inbound_sources, public.inbound_events from anon, authenticated;

grant select (id, tenant_id, name, key_prefix, scopes, rate_limit_per_minute, status, expires_at,
              last_used_at, revoked_at, created_by, created_at, updated_at)
  on public.api_keys to authenticated;
grant select on public.api_usage_log to authenticated;
grant select (id, tenant_id, name, url, events, status, disabled_reason, consecutive_failures,
              created_by, created_at, updated_at)
  on public.webhook_endpoints to authenticated;
grant select on public.webhook_deliveries to authenticated;
grant select (id, tenant_id, name, source_key, status, created_by, created_at, updated_at)
  on public.inbound_sources to authenticated;
grant select on public.inbound_events to authenticated;
-- Segredos (api_keys.key_hash, webhook_endpoints.signing_secret, inbound_sources.secret) não têm grant para clientes.

-- ----------------------------------------------------------------------------- auditoria (somente nomes)
create policy audit_logs_select_integracoes on public.audit_logs for select to authenticated
  using (
    audit_logs.entity in ('api_keys', 'webhook_endpoints', 'webhook_deliveries', 'inbound_sources')
    and public.is_active_member(audit_logs.tenant_id)
    and public.has_permission(audit_logs.tenant_id, 'integrations', 'view')
  );

-- ----------------------------------------------------------------------------- RPCs de gestão
create or replace function public.integracoes_check_configure(p_tenant uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.has_permission(p_tenant, 'integrations', 'configure') then
    raise exception 'Sem permissão para configurar integrações' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.integracoes_check_configure(uuid) from public, anon;
grant execute on function public.integracoes_check_configure(uuid) to authenticated;

create or replace function public.create_api_key(
  p_tenant uuid, p_name text, p_scopes text[], p_rate_limit integer, p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
  v_row public.api_keys;
begin
  perform public.integracoes_check_configure(p_tenant);
  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'A validade precisa ser futura' using errcode = '22023';
  end if;
  v_key := 'crmk_' || encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.api_keys (tenant_id, name, key_prefix, key_hash, scopes, rate_limit_per_minute, expires_at, created_by)
  values (p_tenant, btrim(p_name), left(v_key, 12), encode(extensions.digest(v_key, 'sha256'), 'hex'),
          p_scopes, coalesce(p_rate_limit, 60), p_expires_at, auth.uid())
  returning * into v_row;
  perform public.record_audit(p_tenant, 'api_key.created', 'api_keys', v_row.id::text,
    jsonb_build_object('fields', array['name', 'scopes', 'rate_limit_per_minute', 'expires_at']));
  -- A chave completa sai apenas nesta resposta. O banco guarda só o hash.
  return jsonb_build_object('id', v_row.id, 'key', v_key, 'key_prefix', v_row.key_prefix, 'scopes', v_row.scopes);
end;
$$;

create or replace function public.revoke_api_key(p_tenant uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.integracoes_check_configure(p_tenant);
  update public.api_keys set status = 'revoked', revoked_at = now(), updated_at = now()
  where tenant_id = p_tenant and id = p_id and status = 'active';
  if not found then
    raise exception 'Chave não encontrada ou já revogada' using errcode = 'P0002';
  end if;
  perform public.record_audit(p_tenant, 'api_key.revoked', 'api_keys', p_id::text, '{}'::jsonb);
end;
$$;

create or replace function public.create_webhook_endpoint(
  p_tenant uuid, p_name text, p_url text, p_events text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text := 'whsec_' || encode(extensions.gen_random_bytes(32), 'hex');
  v_row public.webhook_endpoints;
begin
  perform public.integracoes_check_configure(p_tenant);
  insert into public.webhook_endpoints (tenant_id, name, url, events, signing_secret, created_by)
  values (p_tenant, btrim(p_name), p_url, p_events, v_secret, auth.uid())
  returning * into v_row;
  perform public.record_audit(p_tenant, 'webhook_endpoint.created', 'webhook_endpoints', v_row.id::text,
    jsonb_build_object('fields', array['name', 'url', 'events']));
  return jsonb_build_object('id', v_row.id, 'signing_secret', v_secret);
end;
$$;

create or replace function public.update_webhook_endpoint(
  p_tenant uuid, p_id uuid, p_name text, p_url text, p_events text[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.webhook_endpoints;
  v_changed text[];
begin
  perform public.integracoes_check_configure(p_tenant);
  select * into v_old from public.webhook_endpoints where tenant_id = p_tenant and id = p_id for update;
  if not found then
    raise exception 'Webhook não encontrado' using errcode = 'P0002';
  end if;
  v_changed := array_remove(array[
    case when v_old.name is distinct from btrim(p_name) then 'name' end,
    case when v_old.url is distinct from p_url then 'url' end,
    case when v_old.events is distinct from p_events then 'events' end
  ], null);
  update public.webhook_endpoints set name = btrim(p_name), url = p_url, events = p_events, updated_at = now()
  where tenant_id = p_tenant and id = p_id;
  if cardinality(v_changed) > 0 then
    perform public.record_audit(p_tenant, 'webhook_endpoint.updated', 'webhook_endpoints', p_id::text,
      jsonb_build_object('fields', v_changed));
  end if;
end;
$$;

create or replace function public.set_webhook_endpoint_status(p_tenant uuid, p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.integracoes_check_configure(p_tenant);
  if p_status = 'active' then
    update public.webhook_endpoints
       set status = 'active', disabled_reason = null, consecutive_failures = 0, updated_at = now()
     where tenant_id = p_tenant and id = p_id and status = 'disabled';
    if not found then
      raise exception 'Webhook não encontrado ou já ativo' using errcode = 'P0002';
    end if;
    perform public.record_audit(p_tenant, 'webhook_endpoint.enabled', 'webhook_endpoints', p_id::text, '{}'::jsonb);
  elsif p_status = 'disabled' then
    update public.webhook_endpoints
       set status = 'disabled', disabled_reason = 'manual', updated_at = now()
     where tenant_id = p_tenant and id = p_id and status = 'active';
    if not found then
      raise exception 'Webhook não encontrado ou já desativado' using errcode = 'P0002';
    end if;
    update public.webhook_deliveries set status = 'cancelled', updated_at = now()
     where tenant_id = p_tenant and endpoint_id = p_id and status = 'pending';
    perform public.record_audit(p_tenant, 'webhook_endpoint.disabled', 'webhook_endpoints', p_id::text, '{}'::jsonb);
  else
    raise exception 'Situação inválida' using errcode = '22023';
  end if;
end;
$$;

create or replace function public.rotate_webhook_secret(p_tenant uuid, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text := 'whsec_' || encode(extensions.gen_random_bytes(32), 'hex');
begin
  perform public.integracoes_check_configure(p_tenant);
  update public.webhook_endpoints set signing_secret = v_secret, updated_at = now()
   where tenant_id = p_tenant and id = p_id;
  if not found then
    raise exception 'Webhook não encontrado' using errcode = 'P0002';
  end if;
  perform public.record_audit(p_tenant, 'webhook_endpoint.secret_rotated', 'webhook_endpoints', p_id::text, '{}'::jsonb);
  return jsonb_build_object('signing_secret', v_secret);
end;
$$;

create or replace function public.requeue_webhook_delivery(p_tenant uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_endpoint uuid;
begin
  perform public.integracoes_check_configure(p_tenant);
  update public.webhook_deliveries d
     set status = 'pending', attempts = 0, next_attempt_at = now(), locked_until = null, updated_at = now()
   where d.tenant_id = p_tenant and d.id = p_id and d.status in ('dead', 'cancelled')
     and exists (select 1 from public.webhook_endpoints e
                  where e.tenant_id = d.tenant_id and e.id = d.endpoint_id and e.status = 'active')
  returning d.endpoint_id into v_endpoint;
  if v_endpoint is null then
    raise exception 'Entrega não encontrada, não reenviável ou webhook desativado' using errcode = 'P0002';
  end if;
  perform public.record_audit(p_tenant, 'webhook_delivery.requeued', 'webhook_deliveries', p_id::text, '{}'::jsonb);
end;
$$;

create or replace function public.create_inbound_source(p_tenant uuid, p_name text, p_source_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text := 'whsec_' || encode(extensions.gen_random_bytes(32), 'hex');
  v_row public.inbound_sources;
begin
  perform public.integracoes_check_configure(p_tenant);
  insert into public.inbound_sources (tenant_id, name, source_key, secret, created_by)
  values (p_tenant, btrim(p_name), p_source_key, v_secret, auth.uid())
  returning * into v_row;
  perform public.record_audit(p_tenant, 'inbound_source.created', 'inbound_sources', v_row.id::text,
    jsonb_build_object('fields', array['name', 'source_key']));
  return jsonb_build_object('id', v_row.id, 'source_key', v_row.source_key, 'secret', v_secret);
end;
$$;

create or replace function public.rotate_inbound_secret(p_tenant uuid, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text := 'whsec_' || encode(extensions.gen_random_bytes(32), 'hex');
begin
  perform public.integracoes_check_configure(p_tenant);
  update public.inbound_sources set secret = v_secret, updated_at = now()
   where tenant_id = p_tenant and id = p_id;
  if not found then
    raise exception 'Fonte não encontrada' using errcode = 'P0002';
  end if;
  perform public.record_audit(p_tenant, 'inbound_source.secret_rotated', 'inbound_sources', p_id::text, '{}'::jsonb);
  return jsonb_build_object('secret', v_secret);
end;
$$;

create or replace function public.set_inbound_source_status(p_tenant uuid, p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.integracoes_check_configure(p_tenant);
  if p_status not in ('active', 'disabled') then
    raise exception 'Situação inválida' using errcode = '22023';
  end if;
  update public.inbound_sources set status = p_status, updated_at = now()
   where tenant_id = p_tenant and id = p_id;
  if not found then
    raise exception 'Fonte não encontrada' using errcode = 'P0002';
  end if;
  perform public.record_audit(p_tenant, 'inbound_source.' || case when p_status = 'active' then 'enabled' else 'disabled' end,
    'inbound_sources', p_id::text, '{}'::jsonb);
end;
$$;

-- Permissões de execução: só usuários autenticados (as funções checam o tenant e a permissão).
do $$
declare f text;
begin
  foreach f in array array[
    'create_api_key(uuid, text, text[], integer, timestamptz)',
    'revoke_api_key(uuid, uuid)',
    'create_webhook_endpoint(uuid, text, text, text[])',
    'update_webhook_endpoint(uuid, uuid, text, text, text[])',
    'set_webhook_endpoint_status(uuid, uuid, text)',
    'rotate_webhook_secret(uuid, uuid)',
    'requeue_webhook_delivery(uuid, uuid)',
    'create_inbound_source(uuid, text, text)',
    'rotate_inbound_secret(uuid, uuid)',
    'set_inbound_source_status(uuid, uuid, text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
