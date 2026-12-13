-- =============================================================================
-- Etapa 04 — Funil de vendas: triggers de integridade, histórico, auditoria, RLS,
-- grants, funil padrão por conta, RPCs de configuração e permissão de desativação.
-- Incremental: não remove nem enfraquece políticas existentes.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Funis
-- -----------------------------------------------------------------------------
create or replace function public.pipelines_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.updated_by := auth.uid();
    return new;
  end if;
  if new.tenant_id <> old.tenant_id then
    raise exception 'Não é permitido mudar a conta de um registro' using errcode = '42501';
  end if;
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  new.updated_by := auth.uid();
  if new.is_default and new.status = 'inactive' then
    raise exception 'O funil padrão não pode ser desativado. Defina outro funil como padrão antes.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger pipelines_before_write
  before insert or update on public.pipelines
  for each row execute function public.pipelines_before_write();

create trigger pipelines_crm_audit
  after insert or update on public.pipelines
  for each row execute function public.crm_audit_change();

create trigger pipeline_stages_crm_audit
  after insert or update on public.pipeline_stages
  for each row execute function public.crm_audit_change();

-- Funil padrão com etapas iniciais. Usado para contas novas e para contas existentes.
create or replace function public.create_default_pipeline(p_tenant uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if exists (select 1 from public.pipelines where tenant_id = p_tenant and is_default) then
    return;
  end if;
  insert into public.pipelines (tenant_id, name, description, is_default)
  values (p_tenant, 'Funil padrão', 'Criado automaticamente. Ajuste as etapas em Configurar funis.', true)
  returning id into v_id;

  insert into public.pipeline_stages (tenant_id, pipeline_id, name, position, probability) values
    (p_tenant, v_id, 'Qualificação', 0, 10),
    (p_tenant, v_id, 'Proposta', 1, 40),
    (p_tenant, v_id, 'Negociação', 2, 70),
    (p_tenant, v_id, 'Fechamento', 3, 90);
end;
$$;

revoke all on function public.create_default_pipeline(uuid) from public, anon, authenticated;

create or replace function public.tenants_default_pipeline()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.create_default_pipeline(new.id);
  return new;
end;
$$;

create trigger tenants_default_pipeline
  after insert on public.tenants
  for each row execute function public.tenants_default_pipeline();

-- Contas já existentes recebem o funil padrão.
do $$
declare t record;
begin
  for t in select id from public.tenants loop
    perform public.create_default_pipeline(t.id);
  end loop;
end $$;

-- Define o funil padrão de forma atômica (o índice único não aceita dois padrões).
create or replace function public.set_default_pipeline(p_pipeline uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_status text;
begin
  select p.tenant_id, p.status into v_tenant, v_status from public.pipelines p where p.id = p_pipeline;
  if v_tenant is null then
    raise exception 'Funil não encontrado' using errcode = 'P0001';
  end if;
  if not public.has_permission(v_tenant, 'settings', 'configure') then
    raise exception 'Sem permissão para configurar funis' using errcode = '42501';
  end if;
  if v_status <> 'active' then
    raise exception 'Funil inativo não pode ser o padrão' using errcode = 'P0001';
  end if;
  update public.pipelines set is_default = false
   where tenant_id = v_tenant and is_default and id <> p_pipeline;
  update public.pipelines set is_default = true where id = p_pipeline;
end;
$$;

-- Reordena as etapas de um funil. A lista precisa conter todas as etapas do funil, uma vez cada.
create or replace function public.reorder_pipeline_stages(p_pipeline uuid, p_stage_ids uuid[])
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_total integer;
  i integer;
begin
  select p.tenant_id into v_tenant from public.pipelines p where p.id = p_pipeline;
  if v_tenant is null then
    raise exception 'Funil não encontrado' using errcode = 'P0001';
  end if;
  if not public.has_permission(v_tenant, 'settings', 'configure') then
    raise exception 'Sem permissão para configurar funis' using errcode = '42501';
  end if;
  select count(*) into v_total from public.pipeline_stages s where s.pipeline_id = p_pipeline;
  if coalesce(cardinality(p_stage_ids), 0) <> v_total
     or (select count(distinct x) from unnest(p_stage_ids) x) <> v_total
     or (select count(*) from public.pipeline_stages s
          where s.pipeline_id = p_pipeline and s.id = any (p_stage_ids)) <> v_total then
    raise exception 'A lista de etapas está incompleta, repetida ou não pertence ao funil' using errcode = 'P0001';
  end if;
  -- Posição única é verificada ao final da transação (constraint deferrable).
  for i in 1..v_total loop
    update public.pipeline_stages set position = i - 1
     where id = p_stage_ids[i] and pipeline_id = p_pipeline;
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Oportunidades: integridade, transições e probabilidade
-- -----------------------------------------------------------------------------
create or replace function public.opportunities_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_stage record;
begin
  if tg_op = 'INSERT' then
    -- Usuário autenticado só cria oportunidade na própria conta (checagem explícita, antes das demais).
    if auth.uid() is not null and not public.is_active_member(new.tenant_id) then
      raise exception 'Sem acesso à conta' using errcode = '42501';
    end if;
    new.created_by := auth.uid();
    new.updated_by := auth.uid();
    if new.owner_user_id is null then
      new.owner_user_id := auth.uid();  -- responsável padrão: quem cadastrou
    end if;
    if new.outcome <> 'open' then
      raise exception 'Uma oportunidade nova começa em aberto' using errcode = 'P0001';
    end if;
  else
    if new.tenant_id <> old.tenant_id or new.pipeline_id <> old.pipeline_id then
      raise exception 'Não é permitido mudar a conta ou o funil de uma oportunidade' using errcode = '42501';
    end if;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_by := auth.uid();
    if new.status is distinct from old.status
       and not public.can_access_record(old.tenant_id, old.owner_user_id, 'pipeline', 'delete') then
      raise exception 'Sem permissão para ativar ou desativar esta oportunidade' using errcode = '42501';
    end if;
  end if;

  select s.status, s.probability into v_stage from public.pipeline_stages s where s.id = new.stage_id;

  if tg_op = 'INSERT' or new.stage_id is distinct from old.stage_id then
    if v_stage.status is distinct from 'active' then
      raise exception 'Etapa inexistente ou inativa' using errcode = 'P0001';
    end if;
  end if;

  -- Probabilidade segue a etapa, salvo quando o usuário informa outro valor.
  if tg_op = 'INSERT' then
    if new.probability is null then
      new.probability := v_stage.probability;
    end if;
  elsif new.stage_id is distinct from old.stage_id and new.probability = old.probability then
    new.probability := v_stage.probability;
  end if;

  -- Empresa e contato vinculados precisam ser visíveis ao usuário (lookups sob RLS).
  if new.company_id is not null and (tg_op = 'INSERT' or new.company_id is distinct from old.company_id) then
    if not exists (select 1 from public.companies c where c.id = new.company_id and c.tenant_id = new.tenant_id) then
      raise exception 'Empresa vinculada não encontrada ou sem acesso' using errcode = 'P0001';
    end if;
  end if;
  if new.contact_id is not null and (tg_op = 'INSERT' or new.contact_id is distinct from old.contact_id) then
    if not exists (select 1 from public.contacts c where c.id = new.contact_id and c.tenant_id = new.tenant_id) then
      raise exception 'Contato vinculado não encontrado ou sem acesso' using errcode = 'P0001';
    end if;
  end if;

  -- Resultado: ganho/perdido/reaberto. Datas e probabilidade são definidas pelo banco.
  if tg_op = 'UPDATE' then
    if new.outcome is distinct from old.outcome then
      if new.outcome = 'won' then
        new.won_at := now(); new.lost_at := null;
        new.lost_reason := null; new.lost_note := null;
        new.probability := 100;
      elsif new.outcome = 'lost' then
        new.lost_at := now(); new.won_at := null;
        new.probability := 0;
      else
        new.won_at := null; new.lost_at := null;
        new.lost_reason := null; new.lost_note := null;
        new.probability := v_stage.probability;
      end if;
    else
      new.won_at := old.won_at;
      new.lost_at := old.lost_at;
      if new.outcome <> 'lost' then
        new.lost_reason := null;
        new.lost_note := null;
      end if;
    end if;
  end if;

  return new;
end;
$$;

create trigger opportunities_before_write
  before insert or update on public.opportunities
  for each row execute function public.opportunities_before_write();

-- Histórico de etapa e de resultado. Inserido somente aqui (security definer).
create or replace function public.opportunities_record_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.opportunity_stage_history
      (tenant_id, opportunity_id, from_stage_id, to_stage_id, from_outcome, to_outcome, changed_by)
    values (new.tenant_id, new.id, null, new.stage_id, null, new.outcome, auth.uid());
  elsif new.stage_id is distinct from old.stage_id or new.outcome is distinct from old.outcome then
    insert into public.opportunity_stage_history
      (tenant_id, opportunity_id, from_stage_id, to_stage_id, from_outcome, to_outcome, changed_by)
    values (new.tenant_id, new.id, old.stage_id, new.stage_id, old.outcome, new.outcome, auth.uid());
  end if;
  return null;
end;
$$;

create trigger opportunities_record_history
  after insert or update on public.opportunities
  for each row execute function public.opportunities_record_history();

-- Auditoria: registra nomes de campos e a ação, nunca valores.
create or replace function public.opportunities_audit()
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
    perform public.record_audit(new.tenant_id, 'opportunities.created', 'opportunities', new.id::text,
                                jsonb_build_object('op', 'INSERT'));
    return new;
  end if;

  select coalesce(array_agg(n.key order by n.key), '{}')
    into v_fields
  from jsonb_each(to_jsonb(new)) n
  join jsonb_each(to_jsonb(old)) o on o.key = n.key
  where n.value is distinct from o.value
    and n.key not in ('updated_at', 'updated_by');

  if cardinality(v_fields) = 0 then
    return new;
  end if;

  v_action := case
    when new.outcome is distinct from old.outcome and new.outcome = 'won' then 'opportunities.won'
    when new.outcome is distinct from old.outcome and new.outcome = 'lost' then 'opportunities.lost'
    when new.outcome is distinct from old.outcome then 'opportunities.reopened'
    when new.status is distinct from old.status and new.status = 'inactive' then 'opportunities.deactivated'
    when new.status is distinct from old.status then 'opportunities.reactivated'
    when new.stage_id is distinct from old.stage_id then 'opportunities.stage_changed'
    else 'opportunities.updated'
  end;

  perform public.record_audit(new.tenant_id, v_action, 'opportunities', new.id::text,
                              jsonb_build_object('op', 'UPDATE', 'fields', to_jsonb(v_fields)));
  return new;
end;
$$;

create trigger opportunities_audit
  after insert or update on public.opportunities
  for each row execute function public.opportunities_audit();

-- -----------------------------------------------------------------------------
-- RLS e grants
-- Sem política de DELETE em nenhuma tabela desta etapa: exclusão física é bloqueada.
-- -----------------------------------------------------------------------------
alter table public.pipelines enable row level security;
alter table public.pipeline_stages enable row level security;
alter table public.opportunities enable row level security;
alter table public.opportunity_stage_history enable row level security;

-- Funis e etapas: leitura para membros; configuração somente com settings.configure.
grant select on public.pipelines to authenticated;
grant insert (tenant_id, name, description, is_default, status) on public.pipelines to authenticated;
grant update (name, description, is_default, status) on public.pipelines to authenticated;

create policy pipelines_select on public.pipelines for select to authenticated
  using (public.is_active_member(tenant_id));
create policy pipelines_insert on public.pipelines for insert to authenticated
  with check (public.has_permission(tenant_id, 'settings', 'configure'));
create policy pipelines_update on public.pipelines for update to authenticated
  using (public.has_permission(tenant_id, 'settings', 'configure'))
  with check (public.has_permission(tenant_id, 'settings', 'configure'));

grant select on public.pipeline_stages to authenticated;
grant insert (tenant_id, pipeline_id, name, position, probability, status) on public.pipeline_stages to authenticated;
grant update (name, position, probability, status) on public.pipeline_stages to authenticated;

create policy pipeline_stages_select on public.pipeline_stages for select to authenticated
  using (public.is_active_member(tenant_id));
create policy pipeline_stages_insert on public.pipeline_stages for insert to authenticated
  with check (public.has_permission(tenant_id, 'settings', 'configure'));
create policy pipeline_stages_update on public.pipeline_stages for update to authenticated
  using (public.has_permission(tenant_id, 'settings', 'configure'))
  with check (public.has_permission(tenant_id, 'settings', 'configure'));

-- Oportunidades: escopo por responsável (own/team/tenant), módulo "pipeline".
grant select on public.opportunities to authenticated;
grant insert (tenant_id, title, pipeline_id, stage_id, company_id, contact_id, value, probability,
              expected_close, owner_user_id, source, notes)
  on public.opportunities to authenticated;
grant update (title, stage_id, company_id, contact_id, value, probability, expected_close, owner_user_id,
              source, notes, outcome, lost_reason, lost_note, status)
  on public.opportunities to authenticated;

create policy opportunities_select on public.opportunities for select to authenticated
  using (public.is_active_member(tenant_id)
         and public.can_access_record(tenant_id, owner_user_id, 'pipeline', 'view'));
create policy opportunities_insert on public.opportunities for insert to authenticated
  with check (public.can_access_record(tenant_id, owner_user_id, 'pipeline', 'create'));
create policy opportunities_update on public.opportunities for update to authenticated
  using (public.can_access_record(tenant_id, owner_user_id, 'pipeline', 'edit'))
  with check (public.can_access_record(tenant_id, owner_user_id, 'pipeline', 'edit'));

-- Histórico: somente leitura, para quem enxerga a oportunidade (RLS da oportunidade se aplica).
revoke all on public.opportunity_stage_history from authenticated;
grant select on public.opportunity_stage_history to authenticated;

create policy opportunity_stage_history_select on public.opportunity_stage_history for select to authenticated
  using (public.is_active_member(tenant_id)
         and exists (select 1 from public.opportunities o
                      where o.id = opportunity_stage_history.opportunity_id
                        and o.tenant_id = opportunity_stage_history.tenant_id));

-- Trilha de auditoria de oportunidades: visível a quem enxerga a oportunidade.
-- Política PERMISSIVA adicional (soma-se à de administração e às de cadastros).
create policy audit_logs_select_funil on public.audit_logs for select to authenticated
  using (
    audit_logs.entity = 'opportunities' and exists (
      select 1 from public.opportunities o
      where o.id::text = audit_logs.entity_id and o.tenant_id = audit_logs.tenant_id)
  );

grant execute on function public.set_default_pipeline(uuid) to authenticated;
grant execute on function public.reorder_pipeline_stages(uuid, uuid[]) to authenticated;
revoke all on function public.set_default_pipeline(uuid) from public, anon;
revoke all on function public.reorder_pipeline_stages(uuid, uuid[]) from public, anon;

-- -----------------------------------------------------------------------------
-- Permissões: gestor pode desativar oportunidades da equipe (ação delete, escopo team).
-- -----------------------------------------------------------------------------
insert into public.role_permissions (role_key, module, action, scope) values
  ('gestor', 'pipeline', 'delete', 'team')
on conflict (role_key, module, action) do nothing;
