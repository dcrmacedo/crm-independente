-- =============================================================================
-- Etapa 09 — Segurança, LGPD e auditoria (migration 1080): endurecimento de grants e
-- trilha de auditoria consultável.
--
-- 1) Grants: nenhuma função de public continua executável por PUBLIC ou anon, exceto a API pública
--    v1 (api_v1_*), que é desenhada para anon com x-api-key. authenticated e service_role mantêm
--    os grants que já existiam. Gatilhos e auxiliares deixam de ser chamáveis por anon.
-- 2) Auditoria: audit_search (SECURITY INVOKER; o RLS de audit_logs continua valendo) com filtros
--    de período, ação, entidade e ator, e register_privacy_export para registrar a exportação.
-- Não altera políticas, não altera tabelas existentes e não remove nada.
-- =============================================================================

-- ---------------------------------------------------------------- 1) grants de execução ---
-- Revoga EXECUTE de PUBLIC e anon em todas as funções de public, exceto api_v1_*.
-- authenticated e service_role herdam hoje o EXECUTE via PUBLIC; ao revogar PUBLIC eles perderiam
-- helpers usados em checks e RLS (ex.: valid_tags). Por isso o loop registra quem executava antes
-- e devolve exatamente esse mesmo privilégio, sem conceder nada a mais.
do $$
declare
  r record;
  v_auth boolean;
  v_service boolean;
begin
  for r in
    select p.oid::regprocedure as sig, p.oid as oid
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname not like 'api\_v1\_%'
  loop
    v_auth := has_function_privilege('authenticated', r.oid, 'execute');
    v_service := has_function_privilege('service_role', r.oid, 'execute');
    execute format('revoke execute on function %s from public, anon', r.sig);
    if v_auth then
      execute format('grant execute on function %s to authenticated', r.sig);
    end if;
    if v_service then
      execute format('grant execute on function %s to service_role', r.sig);
    end if;
  end loop;
end
$$;

-- ---------------------------------------------------------------- 1b) auditoria de titular restrita a administradores ---
-- As políticas por entidade (audit_logs_select_cadastros etc.) liberam a linha de auditoria a quem vê
-- o registro. Eventos de direitos do titular, consentimento, privacidade e retenção não devem seguir
-- essa regra: são atos administrativos. Política RESTRICTIVE se soma (AND) às permissivas existentes,
-- sem alterá-las.
create policy audit_logs_titular_admin on public.audit_logs
  as restrictive
  for select
  to authenticated
  using (
    not (
      action like 'lgpd.%'
      or action like 'contact.consent%'
      or action like 'privacy.%'
      or action like 'retention.%'
    )
    or public.has_permission(tenant_id, 'administration', 'admin')
  );

-- ---------------------------------------------------------------- 2) busca de auditoria ---
-- Administrador (administration.admin) consulta a trilha da própria conta, com filtros e paginação.
-- Limite de 1 a 200 linhas por página. O RLS de audit_logs continua aplicado (SECURITY INVOKER).
create or replace function public.audit_search(
  p_tenant uuid,
  p_from date default null,
  p_to date default null,
  p_action text default null,
  p_entity text default null,
  p_actor uuid default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id bigint,
  created_at timestamptz,
  actor_id uuid,
  actor_name text,
  action text,
  entity text,
  entity_id text,
  metadata jsonb,
  total_count bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_lo timestamptz := public.report_lower_bound(p_from);
  v_hi timestamptz := public.report_upper_bound(p_to);
begin
  if p_tenant is null or not public.has_permission(p_tenant, 'administration', 'admin') then
    raise exception 'Sem permissão para consultar a auditoria' using errcode = '42501';
  end if;
  if p_from is not null and p_to is not null and p_from > p_to then
    raise exception 'Período inválido: a data inicial é posterior à final' using errcode = '22023';
  end if;
  return query
  with filtered as (
    select a.*
    from public.audit_logs a
    where a.tenant_id = p_tenant
      and a.created_at >= v_lo and a.created_at < v_hi
      and (p_action is null or a.action = p_action)
      and (p_entity is null or a.entity = p_entity)
      and (p_actor is null or a.actor_id = p_actor)
  )
  select f.id, f.created_at, f.actor_id, coalesce(pr.full_name, '') as actor_name,
         f.action, f.entity, f.entity_id, f.metadata,
         count(*) over () as total_count
  from filtered f
  left join public.profiles pr on pr.user_id = f.actor_id
  order by f.created_at desc, f.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

-- Ações de auditoria distintas da conta (para o filtro da tela). Só nomes de ação, sem valores.
create or replace function public.audit_actions(p_tenant uuid)
returns table (action text)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_tenant is null or not public.has_permission(p_tenant, 'administration', 'admin') then
    raise exception 'Sem permissão para consultar a auditoria' using errcode = '42501';
  end if;
  return query
  select distinct a.action from public.audit_logs a
  where a.tenant_id = p_tenant
  order by a.action
  limit 300;
end;
$$;

-- ---------------------------------------------------------------- 3) registro de exportações ---
-- Exportação de auditoria ou de dados do titular: grava o tipo e a quantidade de linhas.
-- SECURITY DEFINER só para gravar em audit_logs via record_audit; a guarda é verificada aqui.
create or replace function public.register_privacy_export(p_tenant uuid, p_kind text, p_rows integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_tenant is null or not public.has_permission(p_tenant, 'administration', 'admin') then
    raise exception 'Sem permissão para exportar' using errcode = '42501';
  end if;
  if p_kind not in ('auditoria', 'titular') then
    raise exception 'Tipo de exportação inválido' using errcode = '22023';
  end if;
  if p_rows is null or p_rows < 0 or p_rows > 100000 then
    raise exception 'Quantidade de linhas inválida' using errcode = '22023';
  end if;
  perform public.record_audit(p_tenant, 'privacy.exported', 'privacy', p_kind,
    jsonb_build_object('rows', p_rows));
end;
$$;

-- ---------------------------------------------------------------- permissões das novas funções ---
revoke all on function public.audit_search(uuid, date, date, text, text, uuid, integer, integer) from public, anon;
revoke all on function public.audit_actions(uuid) from public, anon;
revoke all on function public.register_privacy_export(uuid, text, integer) from public, anon;
grant execute on function public.audit_search(uuid, date, date, text, text, uuid, integer, integer) to authenticated;
grant execute on function public.audit_actions(uuid) to authenticated;
grant execute on function public.register_privacy_export(uuid, text, integer) to authenticated;
