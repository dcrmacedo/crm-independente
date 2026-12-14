-- =============================================================================
-- Etapa 08 — Relatórios e dashboard (migration 1070).
--
-- Princípios:
--   * Nenhuma tabela nova, nenhuma política alterada, nenhum grant de tabela ampliado.
--   * Todas as funções de leitura são SECURITY INVOKER: as políticas RLS existentes de
--     opportunities, tickets, tasks, whatsapp_conversations, whatsapp_messages, pipeline_stages
--     e profiles filtram as linhas pelo usuário que chama (tenant, escopo own/team/tenant e
--     permissão de módulo). Sem RLS específica, nenhum dado de outro tenant ou escopo sai daqui.
--   * As funções públicas (report_*) verificam a permissão do módulo (reports.view ou dashboard.view)
--     e validam parâmetros; as funções *_core só montam o agregado e não verificam permissão.
--   * Exportação: a função register_report_export grava somente o nome do relatório e a
--     quantidade de linhas na auditoria. Nenhum valor financeiro, nome de contato ou conteúdo.
-- =============================================================================

-- ---------------------------------------------------------------- índices de suporte ---
create index if not exists tickets_tenant_created_idx
  on public.tickets (tenant_id, created_at);
create index if not exists whatsapp_conversations_tenant_created_idx
  on public.whatsapp_conversations (tenant_id, created_at);
create index if not exists whatsapp_messages_tenant_occurred_idx
  on public.whatsapp_messages (tenant_id, occurred_at);
create index if not exists opportunities_tenant_won_lost_idx
  on public.opportunities (tenant_id, won_at, lost_at);

-- ---------------------------------------------------------------- limites do período ---
-- Datas de calendário do Brasil (America/Sao_Paulo). Período fechado: [from, to].
create or replace function public.report_lower_bound(p_from date)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select case when p_from is null then '-infinity'::timestamptz
              else (p_from::timestamp at time zone 'America/Sao_Paulo') end;
$$;

create or replace function public.report_upper_bound(p_to date)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select case when p_to is null then 'infinity'::timestamptz
              else ((p_to + 1)::timestamp at time zone 'America/Sao_Paulo') end;
$$;

-- Valida permissão do módulo e parâmetros comuns. Lança erro se algo não estiver correto.
create or replace function public.report_check(
  p_tenant uuid, p_module text, p_action text, p_from date, p_to date
)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_tenant is null or not public.has_permission(p_tenant, p_module, p_action) then
    raise exception 'Sem permissão para este relatório' using errcode = '42501';
  end if;
  if p_from is not null and p_to is not null and p_from > p_to then
    raise exception 'Período inválido: a data inicial é posterior à final' using errcode = '22023';
  end if;
end;
$$;

-- ---------------------------------------------------------------- vendas (core) ---
-- Data de referência: ganhas -> won_at; perdidas -> lost_at; abertas -> created_at.
-- Situação: 'todas' | 'aberta' | 'ganha' | 'perdida'.
create or replace function public.report_sales_core(
  p_tenant uuid, p_from date, p_to date, p_owner uuid, p_stage uuid, p_situacao text
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with params as (
    select public.report_lower_bound(p_from) as lo,
           public.report_upper_bound(p_to) as hi,
           case p_situacao when 'aberta' then 'open' when 'ganha' then 'won' when 'perdida' then 'lost' end as outcome
  ),
  base as (
    select o.id, o.stage_id, o.owner_user_id, o.value, o.probability, o.outcome,
           case o.outcome when 'won' then o.won_at when 'lost' then o.lost_at else o.created_at end as ref_at
    from public.opportunities o
    where o.tenant_id = p_tenant
      and o.status = 'active'
      and (p_owner is null or o.owner_user_id = p_owner)
      and (p_stage is null or o.stage_id = p_stage)
  ),
  filtered as (
    select b.* from base b, params pr
    where b.ref_at >= pr.lo and b.ref_at < pr.hi
      and (pr.outcome is null or b.outcome = pr.outcome)
  ),
  summary as (
    select count(*)::int as total,
      count(*) filter (where outcome = 'open')::int as open_count,
      coalesce(sum(value) filter (where outcome = 'open'), 0) as open_value,
      coalesce(sum(value * probability / 100.0) filter (where outcome = 'open'), 0) as weighted_value,
      count(*) filter (where outcome = 'won')::int as won_count,
      coalesce(sum(value) filter (where outcome = 'won'), 0) as won_value,
      count(*) filter (where outcome = 'lost')::int as lost_count,
      coalesce(sum(value) filter (where outcome = 'lost'), 0) as lost_value,
      round(100.0 * count(*) filter (where outcome = 'won')
            / nullif(count(*) filter (where outcome in ('won', 'lost')), 0), 1) as conversion_pct
    from filtered
  ),
  by_stage as (
    select f.stage_id, s.name as stage_name, s.position,
      count(*)::int as total,
      count(*) filter (where f.outcome = 'open')::int as open_count,
      coalesce(sum(f.value) filter (where f.outcome = 'open'), 0) as open_value,
      count(*) filter (where f.outcome = 'won')::int as won_count,
      count(*) filter (where f.outcome = 'lost')::int as lost_count
    from filtered f
    left join public.pipeline_stages s on s.id = f.stage_id and s.tenant_id = p_tenant
    group by f.stage_id, s.name, s.position
  ),
  by_owner as (
    select f.owner_user_id, coalesce(pr.full_name, '') as owner_name,
      count(*)::int as total,
      count(*) filter (where f.outcome = 'open')::int as open_count,
      coalesce(sum(f.value) filter (where f.outcome = 'open'), 0) as open_value,
      count(*) filter (where f.outcome = 'won')::int as won_count,
      coalesce(sum(f.value) filter (where f.outcome = 'won'), 0) as won_value,
      count(*) filter (where f.outcome = 'lost')::int as lost_count,
      coalesce(sum(f.value) filter (where f.outcome = 'lost'), 0) as lost_value
    from filtered f
    left join public.profiles pr on pr.user_id = f.owner_user_id
    group by f.owner_user_id, pr.full_name
  )
  select jsonb_build_object(
    'summary', (select to_jsonb(s) from summary s),
    'by_stage', coalesce((select jsonb_agg(to_jsonb(bs) order by bs.position nulls last) from by_stage bs), '[]'::jsonb),
    'by_owner', coalesce((select jsonb_agg(to_jsonb(bo) order by bo.won_value desc, bo.open_value desc) from by_owner bo), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------- suporte (core) ---
-- Período sobre created_at. Situação: 'todas' | 'abertas' | 'resolvidas'.
create or replace function public.report_tickets_core(
  p_tenant uuid, p_from date, p_to date, p_owner uuid, p_situacao text
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with params as (
    select public.report_lower_bound(p_from) as lo, public.report_upper_bound(p_to) as hi
  ),
  base as (
    select t.id, t.state, t.priority, t.owner_user_id, t.sla_due_at,
           (t.state in ('aberto', 'em_andamento', 'aguardando_cliente')) as is_open
    from public.tickets t, params pr
    where t.tenant_id = p_tenant
      and t.status = 'active'
      and t.created_at >= pr.lo and t.created_at < pr.hi
      and (p_owner is null or t.owner_user_id = p_owner)
  ),
  filtered as (
    select b.* from base b
    where p_situacao = 'todas'
       or (p_situacao = 'abertas' and b.is_open)
       or (p_situacao = 'resolvidas' and not b.is_open)
  ),
  summary as (
    select count(*)::int as total,
      count(*) filter (where is_open)::int as open_count,
      count(*) filter (where state = 'resolvido')::int as resolved_count,
      count(*) filter (where state = 'fechado')::int as closed_count,
      count(*) filter (where is_open and sla_due_at is not null and sla_due_at < now())::int as sla_overdue_count,
      round(100.0 * count(*) filter (where not is_open)
            / nullif(count(*), 0), 1) as resolution_pct
    from filtered
  ),
  by_state as (
    select state, count(*)::int as total from filtered group by state
  ),
  by_priority as (
    select priority, count(*)::int as total,
      count(*) filter (where is_open)::int as open_count
    from filtered group by priority
  ),
  by_owner as (
    select f.owner_user_id, coalesce(pr.full_name, '') as owner_name,
      count(*)::int as total,
      count(*) filter (where f.is_open)::int as open_count,
      count(*) filter (where not f.is_open)::int as resolved_count
    from filtered f
    left join public.profiles pr on pr.user_id = f.owner_user_id
    group by f.owner_user_id, pr.full_name
  )
  select jsonb_build_object(
    'summary', (select to_jsonb(s) from summary s),
    'by_state', coalesce((select jsonb_agg(to_jsonb(bs)) from by_state bs), '[]'::jsonb),
    'by_priority', coalesce((select jsonb_agg(to_jsonb(bp)) from by_priority bp), '[]'::jsonb),
    'by_owner', coalesce((select jsonb_agg(to_jsonb(bo) order by bo.open_count desc, bo.total desc) from by_owner bo), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------- tarefas (core) ---
-- Período sobre due_at (ou created_at quando não há prazo). Situação: 'todas' | 'pendente' | 'concluida' | 'cancelada'.
create or replace function public.report_tasks_core(
  p_tenant uuid, p_from date, p_to date, p_owner uuid, p_situacao text
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with params as (
    select public.report_lower_bound(p_from) as lo, public.report_upper_bound(p_to) as hi
  ),
  base as (
    select t.id, t.state, t.priority, t.owner_user_id, t.due_at,
           (t.state = 'pendente' and t.due_at is not null and t.due_at < now()) as is_overdue
    from public.tasks t, params pr
    where t.tenant_id = p_tenant
      and t.status = 'active'
      and coalesce(t.due_at, t.created_at) >= pr.lo
      and coalesce(t.due_at, t.created_at) < pr.hi
      and (p_owner is null or t.owner_user_id = p_owner)
  ),
  filtered as (
    select b.* from base b
    where p_situacao = 'todas' or b.state = p_situacao
  ),
  summary as (
    select count(*)::int as total,
      count(*) filter (where state = 'pendente')::int as pending_count,
      count(*) filter (where state = 'concluida')::int as completed_count,
      count(*) filter (where state = 'cancelada')::int as cancelled_count,
      count(*) filter (where is_overdue)::int as overdue_count,
      round(100.0 * count(*) filter (where state = 'concluida')
            / nullif(count(*) filter (where state in ('concluida', 'cancelada')), 0), 1) as completion_pct
    from filtered
  ),
  by_owner as (
    select f.owner_user_id, coalesce(pr.full_name, '') as owner_name,
      count(*)::int as total,
      count(*) filter (where f.state = 'pendente')::int as pending_count,
      count(*) filter (where f.is_overdue)::int as overdue_count,
      count(*) filter (where f.state = 'concluida')::int as completed_count
    from filtered f
    left join public.profiles pr on pr.user_id = f.owner_user_id
    group by f.owner_user_id, pr.full_name
  )
  select jsonb_build_object(
    'summary', (select to_jsonb(s) from summary s),
    'by_owner', coalesce((select jsonb_agg(to_jsonb(bo) order by bo.overdue_count desc, bo.pending_count desc) from by_owner bo), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------- conversas (core) ---
-- Período sobre created_at da conversa; mensagens contadas pela data de ocorrência dentro do período.
create or replace function public.report_conversations_core(
  p_tenant uuid, p_from date, p_to date, p_owner uuid
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with params as (
    select public.report_lower_bound(p_from) as lo, public.report_upper_bound(p_to) as hi
  ),
  filtered as (
    select c.id, c.state, c.unread, c.owner_user_id
    from public.whatsapp_conversations c, params pr
    where c.tenant_id = p_tenant
      and c.created_at >= pr.lo and c.created_at < pr.hi
      and (p_owner is null or c.owner_user_id = p_owner)
  ),
  msgs as (
    select m.direction, count(*)::int as total
    from public.whatsapp_messages m
    join filtered f on f.id = m.conversation_id
    , params pr
    where m.tenant_id = p_tenant
      and m.occurred_at >= pr.lo and m.occurred_at < pr.hi
    group by m.direction
  ),
  summary as (
    select count(*)::int as total,
      count(*) filter (where state = 'open')::int as open_count,
      count(*) filter (where state = 'open' and unread)::int as unread_count,
      coalesce((select total from msgs where direction = 'in'), 0) as inbound_messages,
      coalesce((select total from msgs where direction = 'out'), 0) as outbound_messages
    from filtered
  ),
  by_owner as (
    select f.owner_user_id, coalesce(pr.full_name, '') as owner_name,
      count(*)::int as total,
      count(*) filter (where f.state = 'open')::int as open_count,
      count(*) filter (where f.state = 'open' and f.unread)::int as unread_count
    from filtered f
    left join public.profiles pr on pr.user_id = f.owner_user_id
    group by f.owner_user_id, pr.full_name
  )
  select jsonb_build_object(
    'summary', (select to_jsonb(s) from summary s),
    'by_owner', coalesce((select jsonb_agg(to_jsonb(bo) order by bo.open_count desc) from by_owner bo), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------- funções públicas ---
-- Vendas: exige reports.view. Situação: 'todas' | 'aberta' | 'ganha' | 'perdida'.
create or replace function public.report_sales(
  p_tenant uuid, p_from date default null, p_to date default null,
  p_owner uuid default null, p_stage uuid default null, p_situacao text default 'todas'
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform public.report_check(p_tenant, 'reports', 'view', p_from, p_to);
  if p_situacao not in ('todas', 'aberta', 'ganha', 'perdida') then
    raise exception 'Situação inválida' using errcode = '22023';
  end if;
  return public.report_sales_core(p_tenant, p_from, p_to, p_owner, p_stage, p_situacao);
end;
$$;

-- Suporte: exige reports.view. Situação: 'todas' | 'abertas' | 'resolvidas'.
create or replace function public.report_tickets(
  p_tenant uuid, p_from date default null, p_to date default null,
  p_owner uuid default null, p_situacao text default 'todas'
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform public.report_check(p_tenant, 'reports', 'view', p_from, p_to);
  if p_situacao not in ('todas', 'abertas', 'resolvidas') then
    raise exception 'Situação inválida' using errcode = '22023';
  end if;
  return public.report_tickets_core(p_tenant, p_from, p_to, p_owner, p_situacao);
end;
$$;

-- Tarefas: exige reports.view. Situação: 'todas' | 'pendente' | 'concluida' | 'cancelada'.
create or replace function public.report_tasks(
  p_tenant uuid, p_from date default null, p_to date default null,
  p_owner uuid default null, p_situacao text default 'todas'
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform public.report_check(p_tenant, 'reports', 'view', p_from, p_to);
  if p_situacao not in ('todas', 'pendente', 'concluida', 'cancelada') then
    raise exception 'Situação inválida' using errcode = '22023';
  end if;
  return public.report_tasks_core(p_tenant, p_from, p_to, p_owner, p_situacao);
end;
$$;

-- Conversas: exige reports.view.
create or replace function public.report_conversations(
  p_tenant uuid, p_from date default null, p_to date default null, p_owner uuid default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform public.report_check(p_tenant, 'reports', 'view', p_from, p_to);
  return public.report_conversations_core(p_tenant, p_from, p_to, p_owner);
end;
$$;

-- Dashboard: exige dashboard.view. Cada seção só traz linhas que o usuário já enxerga pelas políticas
-- (sem permissão de módulo a seção vem vazia, como nas telas próprias do módulo).
create or replace function public.report_dashboard(
  p_tenant uuid, p_from date default null, p_to date default null, p_owner uuid default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform public.report_check(p_tenant, 'dashboard', 'view', p_from, p_to);
  return jsonb_build_object(
    'sales', (public.report_sales_core(p_tenant, p_from, p_to, p_owner, null, 'todas') -> 'summary'),
    'by_stage', (public.report_sales_core(p_tenant, p_from, p_to, p_owner, null, 'todas') -> 'by_stage'),
    'tickets', (public.report_tickets_core(p_tenant, p_from, p_to, p_owner, 'todas') -> 'summary'),
    'tickets_by_state', (public.report_tickets_core(p_tenant, p_from, p_to, p_owner, 'todas') -> 'by_state'),
    'tasks', (public.report_tasks_core(p_tenant, p_from, p_to, p_owner, 'todas') -> 'summary'),
    'conversations', (public.report_conversations_core(p_tenant, p_from, p_to, p_owner) -> 'summary')
  );
end;
$$;

-- Registro de exportação (auditoria sem valores): apenas nome do relatório e quantidade de linhas.
-- SECURITY DEFINER só para chamar record_audit (que não é executável por authenticated). A guarda
-- reports.export é verificada aqui, dentro da função, antes de qualquer escrita.
create or replace function public.register_report_export(p_tenant uuid, p_report text, p_rows integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_tenant is null or not public.has_permission(p_tenant, 'reports', 'export') then
    raise exception 'Sem permissão para exportar relatórios' using errcode = '42501';
  end if;
  if p_report not in ('vendas', 'suporte', 'tarefas', 'conversas') then
    raise exception 'Relatório inválido' using errcode = '22023';
  end if;
  if p_rows is null or p_rows < 0 or p_rows > 100000 then
    raise exception 'Quantidade de linhas inválida' using errcode = '22023';
  end if;
  perform public.record_audit(p_tenant, 'report.exported', 'reports', p_report,
    jsonb_build_object('rows', p_rows));
end;
$$;

-- ---------------------------------------------------------------- permissões de execução ---
-- Única função de relatório SECURITY DEFINER: register_report_export (ver comentário acima).
-- Nada para anon. Funções *_core ficam executáveis por authenticated porque são chamadas com
-- SECURITY INVOKER pelas funções públicas; o acesso real continua limitado pelo RLS.
revoke all on function public.report_lower_bound(date) from public, anon;
revoke all on function public.report_upper_bound(date) from public, anon;
revoke all on function public.report_check(uuid, text, text, date, date) from public, anon;
revoke all on function public.report_sales_core(uuid, date, date, uuid, uuid, text) from public, anon;
revoke all on function public.report_tickets_core(uuid, date, date, uuid, text) from public, anon;
revoke all on function public.report_tasks_core(uuid, date, date, uuid, text) from public, anon;
revoke all on function public.report_conversations_core(uuid, date, date, uuid) from public, anon;
revoke all on function public.report_sales(uuid, date, date, uuid, uuid, text) from public, anon;
revoke all on function public.report_tickets(uuid, date, date, uuid, text) from public, anon;
revoke all on function public.report_tasks(uuid, date, date, uuid, text) from public, anon;
revoke all on function public.report_conversations(uuid, date, date, uuid) from public, anon;
revoke all on function public.report_dashboard(uuid, date, date, uuid) from public, anon;
revoke all on function public.register_report_export(uuid, text, integer) from public, anon;

grant execute on function public.report_lower_bound(date) to authenticated;
grant execute on function public.report_upper_bound(date) to authenticated;
grant execute on function public.report_check(uuid, text, text, date, date) to authenticated;
grant execute on function public.report_sales_core(uuid, date, date, uuid, uuid, text) to authenticated;
grant execute on function public.report_tickets_core(uuid, date, date, uuid, text) to authenticated;
grant execute on function public.report_tasks_core(uuid, date, date, uuid, text) to authenticated;
grant execute on function public.report_conversations_core(uuid, date, date, uuid) to authenticated;
grant execute on function public.report_sales(uuid, date, date, uuid, uuid, text) to authenticated;
grant execute on function public.report_tickets(uuid, date, date, uuid, text) to authenticated;
grant execute on function public.report_tasks(uuid, date, date, uuid, text) to authenticated;
grant execute on function public.report_conversations(uuid, date, date, uuid) to authenticated;
grant execute on function public.report_dashboard(uuid, date, date, uuid) to authenticated;
grant execute on function public.register_report_export(uuid, text, integer) to authenticated;
