-- Etapa 07: API pública v1 (somente leitura) e webhook de entrada genérico.
--
-- API pública: funções RPC expostas pelo PostgREST em /rest/v1/rpc/api_v1_<recurso>. Autenticação por cabeçalho
-- "x-api-key" (lido de request.headers). Sem gateway, o status HTTP é 200 e o erro vem no corpo: {"error": "<código>"}.
-- Códigos: unauthorized, revoked, expired, forbidden_scope, rate_limited. Sucesso: {"data": [...], "limit", "offset"}.
-- Registro de uso: uma linha em api_usage_log por chamada autenticada, com o resultado; sem corpo nem IP.
-- Limite de taxa: contador por chave e por minuto (api_rate_windows). Padrão 60/min, configurável por chave.
--
-- Webhook de entrada: a verificação de assinatura HMAC é feita no despachante (Edge Function, não implantada),
-- que lê o segredo por get_inbound_source_secret com service_role. ingest_inbound_event grava com idempotência.
-- Processar o conteúdo recebido (mapear para registros) NÃO está implementado nesta etapa.

-- ----------------------------------------------------------------------------- autenticação da API
create or replace function public.integrations_api_authorize(p_scope text)
returns table (tenant_id uuid, key_id uuid, outcome text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_raw text;
  v_key text;
  r public.api_keys;
  v_count integer;
  v_outcome text;
begin
  begin
    v_raw := current_setting('request.headers', true);
    v_key := case when coalesce(v_raw, '') = '' then null else (v_raw::json) ->> 'x-api-key' end;
  exception when others then
    v_key := null;
  end;
  if v_key is null or left(v_key, 5) <> 'crmk_' then
    return query select null::uuid, null::uuid, 'unauthorized'::text;
    return;
  end if;

  select k.* into r from public.api_keys k
   where k.key_prefix = left(v_key, 12)
     and k.key_hash = encode(extensions.digest(v_key, 'sha256'), 'hex');
  if not found then
    return query select null::uuid, null::uuid, 'unauthorized'::text;
    return;
  end if;

  if r.status <> 'active' then
    v_outcome := 'revoked';
  elsif r.expires_at is not null and r.expires_at <= now() then
    v_outcome := 'expired';
  elsif not (p_scope = any (r.scopes)) then
    v_outcome := 'forbidden_scope';
  else
    insert into public.api_rate_windows (key_id, tenant_id, window_start, request_count)
    values (r.id, r.tenant_id, date_trunc('minute', now()), 1)
    on conflict on constraint api_rate_windows_pkey
    do update set request_count = public.api_rate_windows.request_count + 1
    returning request_count into v_count;
    if v_count > r.rate_limit_per_minute then
      v_outcome := 'rate_limited';
    else
      v_outcome := 'ok';
      update public.api_keys set last_used_at = now() where id = r.id;
    end if;
  end if;

  insert into public.api_usage_log (tenant_id, api_key_id, resource, outcome)
  values (r.tenant_id, r.id, split_part(p_scope, ':', 1), v_outcome);

  return query select r.tenant_id, r.id, v_outcome;
end;
$$;
revoke all on function public.integrations_api_authorize(text) from public, anon, authenticated;

-- ----------------------------------------------------------------------------- recursos (somente leitura)
create or replace function public.api_v1_companies(p_id uuid default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a record;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_rows jsonb;
begin
  select * into a from public.integrations_api_authorize('companies:read');
  if a.outcome <> 'ok' then
    return jsonb_build_object('error', a.outcome);
  end if;
  select coalesce(jsonb_agg(to_jsonb(s) order by s.created_at desc), '[]'::jsonb) into v_rows from (
    select c.id, c.legal_name, c.trade_name, c.cnpj, c.email, c.phone, c.website, c.status, c.created_at, c.updated_at
      from public.companies c
     where c.tenant_id = a.tenant_id and (p_id is null or c.id = p_id)
     order by c.created_at desc
     limit v_limit offset v_offset) s;
  return jsonb_build_object('data', v_rows, 'limit', v_limit, 'offset', v_offset);
end;
$$;

create or replace function public.api_v1_contacts(p_id uuid default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a record;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_rows jsonb;
begin
  select * into a from public.integrations_api_authorize('contacts:read');
  if a.outcome <> 'ok' then
    return jsonb_build_object('error', a.outcome);
  end if;
  select coalesce(jsonb_agg(to_jsonb(s) order by s.created_at desc), '[]'::jsonb) into v_rows from (
    select c.id, c.first_name, c.last_name, c.email, c.phone, c.whatsapp, c.job_title, c.company_id,
           c.source, c.status, c.created_at, c.updated_at
      from public.contacts c
     where c.tenant_id = a.tenant_id and (p_id is null or c.id = p_id)
     order by c.created_at desc
     limit v_limit offset v_offset) s;
  return jsonb_build_object('data', v_rows, 'limit', v_limit, 'offset', v_offset);
end;
$$;

create or replace function public.api_v1_opportunities(p_id uuid default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a record;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_rows jsonb;
begin
  select * into a from public.integrations_api_authorize('opportunities:read');
  if a.outcome <> 'ok' then
    return jsonb_build_object('error', a.outcome);
  end if;
  select coalesce(jsonb_agg(to_jsonb(s) order by s.created_at desc), '[]'::jsonb) into v_rows from (
    select o.id, o.title, o.pipeline_id, o.stage_id, o.company_id, o.contact_id, o.value, o.currency,
           o.probability, o.expected_close, o.outcome, o.status, o.created_at, o.updated_at
      from public.opportunities o
     where o.tenant_id = a.tenant_id and (p_id is null or o.id = p_id)
     order by o.created_at desc
     limit v_limit offset v_offset) s;
  return jsonb_build_object('data', v_rows, 'limit', v_limit, 'offset', v_offset);
end;
$$;

create or replace function public.api_v1_tickets(p_id uuid default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a record;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_rows jsonb;
begin
  select * into a from public.integrations_api_authorize('tickets:read');
  if a.outcome <> 'ok' then
    return jsonb_build_object('error', a.outcome);
  end if;
  select coalesce(jsonb_agg(to_jsonb(s) order by s.created_at desc), '[]'::jsonb) into v_rows from (
    select t.id, t.number, t.subject, t.category, t.priority, t.state, t.company_id, t.contact_id,
           t.status, t.created_at, t.updated_at
      from public.tickets t
     where t.tenant_id = a.tenant_id and (p_id is null or t.id = p_id)
     order by t.created_at desc
     limit v_limit offset v_offset) s;
  return jsonb_build_object('data', v_rows, 'limit', v_limit, 'offset', v_offset);
end;
$$;

revoke all on function public.api_v1_companies(uuid, integer, integer) from public;
revoke all on function public.api_v1_contacts(uuid, integer, integer) from public;
revoke all on function public.api_v1_opportunities(uuid, integer, integer) from public;
revoke all on function public.api_v1_tickets(uuid, integer, integer) from public;
grant execute on function public.api_v1_companies(uuid, integer, integer) to anon, authenticated, service_role;
grant execute on function public.api_v1_contacts(uuid, integer, integer) to anon, authenticated, service_role;
grant execute on function public.api_v1_opportunities(uuid, integer, integer) to anon, authenticated, service_role;
grant execute on function public.api_v1_tickets(uuid, integer, integer) to anon, authenticated, service_role;

-- ----------------------------------------------------------------------------- webhook de entrada
create or replace function public.get_inbound_source_secret(p_tenant uuid, p_source_key text)
returns text
language sql
security definer
set search_path = ''
stable
as $$
  select s.secret from public.inbound_sources s
   where s.tenant_id = p_tenant and s.source_key = p_source_key and s.status = 'active';
$$;

create or replace function public.ingest_inbound_event(
  p_tenant uuid, p_source_key text, p_external_event_id text, p_payload jsonb
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source public.inbound_sources;
  v_id uuid;
begin
  select * into v_source from public.inbound_sources s
   where s.tenant_id = p_tenant and s.source_key = p_source_key;
  if not found then
    return 'not_found';
  end if;
  if v_source.status <> 'active' then
    return 'disabled';
  end if;
  insert into public.inbound_events (tenant_id, source_id, external_event_id, payload)
  values (p_tenant, v_source.id, p_external_event_id, p_payload)
  on conflict (tenant_id, source_id, external_event_id) do nothing
  returning id into v_id;
  if v_id is null then
    return 'duplicate';
  end if;
  return 'accepted';
end;
$$;

revoke all on function public.get_inbound_source_secret(uuid, text) from public, anon, authenticated;
revoke all on function public.ingest_inbound_event(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.get_inbound_source_secret(uuid, text) to service_role;
grant execute on function public.ingest_inbound_event(uuid, text, text, jsonb) to service_role;
