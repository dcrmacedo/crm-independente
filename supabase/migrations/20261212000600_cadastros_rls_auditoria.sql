-- =============================================================================
-- Etapa 03 — Cadastros: triggers de integridade, RLS, grants, auditoria,
-- histórico e RPCs de usuários. Incremental (não remove nem enfraquece políticas).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Integridade: empresas
-- -----------------------------------------------------------------------------
create or replace function public.companies_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- CNPJ é armazenado só com dígitos (aceita "00.000.000/0000-00" ou "00000000000000").
  -- Vazio vira NULL: empresa sem CNPJ é permitida.
  if new.cnpj is not null then
    new.cnpj := nullif(regexp_replace(new.cnpj, '\D', '', 'g'), '');
  end if;

  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.updated_by := auth.uid();
    if new.owner_user_id is null then
      new.owner_user_id := auth.uid();  -- responsável padrão: quem cadastrou
    end if;
    return new;
  end if;

  if new.tenant_id <> old.tenant_id then
    raise exception 'Não é permitido mudar a conta de um registro' using errcode = '42501';
  end if;
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  new.updated_by := auth.uid();

  -- Desativar/reativar exige a ação "delete" no escopo do registro.
  if new.status is distinct from old.status
     and not public.can_access_record(old.tenant_id, old.owner_user_id, 'companies', 'delete') then
    raise exception 'Sem permissão para ativar ou desativar esta empresa' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger companies_before_write
  before insert or update on public.companies
  for each row execute function public.companies_before_write();

-- -----------------------------------------------------------------------------
-- Integridade: contatos (responsável padrão, empresa acessível, duplicidade)
-- -----------------------------------------------------------------------------
create or replace function public.contacts_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_hit text;
  v_label text;
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.updated_by := auth.uid();
    if new.owner_user_id is null then
      new.owner_user_id := auth.uid();
    end if;
  else
    if new.tenant_id <> old.tenant_id then
      raise exception 'Não é permitido mudar a conta de um registro' using errcode = '42501';
    end if;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_by := auth.uid();
    if new.status is distinct from old.status
       and not public.can_access_record(old.tenant_id, old.owner_user_id, 'contacts', 'delete') then
      raise exception 'Sem permissão para ativar ou desativar este contato' using errcode = '42501';
    end if;
  end if;

  -- A empresa vinculada precisa ser visível ao usuário (esta consulta respeita a RLS).
  if new.company_id is not null
     and (tg_op = 'INSERT' or new.company_id is distinct from old.company_id) then
    if not exists (select 1 from public.companies c
                    where c.id = new.company_id and c.tenant_id = new.tenant_id) then
      raise exception 'Empresa vinculada não encontrada ou sem acesso' using errcode = 'P0001';
    end if;
  end if;

  -- Duplicidade conforme as regras da conta (somente contatos ativos).
  if new.status = 'active' then
    v_hit := public.contact_duplicate_rule_hit(
      new.tenant_id,
      case when tg_op = 'UPDATE' then old.id end,
      new.email, new.phone, new.whatsapp);
    if v_hit is not null then
      v_label := case v_hit when 'email' then 'e-mail'
                            when 'whatsapp' then 'WhatsApp'
                            else 'telefone' end;
      raise exception 'Já existe contato ativo com este %, nesta conta', v_label
        using errcode = '23505';
    end if;
  end if;

  return new;
end;
$$;

create trigger contacts_before_write
  before insert or update on public.contacts
  for each row execute function public.contacts_before_write();

-- -----------------------------------------------------------------------------
-- Auditoria genérica de cadastros: registra criação, edição (nomes dos campos,
-- nunca valores), ativação e desativação. Sem senhas, tokens ou dados de contato.
-- -----------------------------------------------------------------------------
create or replace function public.crm_audit_change()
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
    perform public.record_audit(new.tenant_id, tg_table_name || '.created', tg_table_name, new.id::text,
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

  if 'status' = any (v_fields) then
    v_action := tg_table_name || case when new.status = 'inactive' then '.deactivated' else '.reactivated' end;
  else
    v_action := tg_table_name || '.updated';
  end if;

  perform public.record_audit(new.tenant_id, v_action, tg_table_name, new.id::text,
                              jsonb_build_object('op', 'UPDATE', 'fields', to_jsonb(v_fields)));
  return new;
end;
$$;

create trigger companies_crm_audit
  after insert or update on public.companies
  for each row execute function public.crm_audit_change();

create trigger contacts_crm_audit
  after insert or update on public.contacts
  for each row execute function public.crm_audit_change();

-- Regras de duplicidade: alterações registradas (sem PII).
create or replace function public.audit_contact_duplicate_rule()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.record_audit(new.tenant_id, 'contact_duplicate_rules.updated', 'contact_duplicate_rules',
                              new.rule, jsonb_build_object('rule', new.rule, 'enabled', new.enabled));
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Auditoria de perfil: registra a alteração do nome em cada conta do usuário.
-- -----------------------------------------------------------------------------
create or replace function public.audit_profile_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.full_name is distinct from old.full_name then
    insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, metadata)
    select m.tenant_id, auth.uid(), 'profile.updated', 'profile', new.user_id::text,
           jsonb_build_object('fields', jsonb_build_array('full_name'))
    from public.memberships m
    where m.user_id = new.user_id;
  end if;
  return new;
end;
$$;

create trigger profiles_audit
  after update on public.profiles
  for each row execute function public.audit_profile_change();

-- -----------------------------------------------------------------------------
-- RLS e grants: empresas e contatos
-- Grants por coluna: tenant_id, created_by e created_at não são alteráveis pelo cliente.
-- Não há política de DELETE: exclusão física é bloqueada; usa-se desativação (status).
-- -----------------------------------------------------------------------------
alter table public.companies enable row level security;
alter table public.contacts enable row level security;
alter table public.contact_duplicate_rules enable row level security;

grant select on public.companies to authenticated;
grant insert (tenant_id, legal_name, trade_name, cnpj, state_registration, email, phone, website,
              address_street, address_number, address_complement, address_district, address_city,
              address_state, address_zip, notes, status, owner_user_id)
  on public.companies to authenticated;
grant update (legal_name, trade_name, cnpj, state_registration, email, phone, website,
              address_street, address_number, address_complement, address_district, address_city,
              address_state, address_zip, notes, status, owner_user_id)
  on public.companies to authenticated;

create policy companies_select on public.companies for select to authenticated
  using (public.is_active_member(tenant_id)
         and public.can_access_record(tenant_id, owner_user_id, 'companies', 'view'));

create policy companies_insert on public.companies for insert to authenticated
  with check (public.can_access_record(tenant_id, owner_user_id, 'companies', 'create'));

create policy companies_update on public.companies for update to authenticated
  using (public.can_access_record(tenant_id, owner_user_id, 'companies', 'edit'))
  with check (public.can_access_record(tenant_id, owner_user_id, 'companies', 'edit'));

grant select on public.contacts to authenticated;
grant insert (tenant_id, first_name, last_name, email, phone, whatsapp, job_title, company_id,
              department, source, owner_user_id, notes, tags, status)
  on public.contacts to authenticated;
grant update (first_name, last_name, email, phone, whatsapp, job_title, company_id,
              department, source, owner_user_id, notes, tags, status)
  on public.contacts to authenticated;

create policy contacts_select on public.contacts for select to authenticated
  using (public.is_active_member(tenant_id)
         and public.can_access_record(tenant_id, owner_user_id, 'contacts', 'view'));

create policy contacts_insert on public.contacts for insert to authenticated
  with check (public.can_access_record(tenant_id, owner_user_id, 'contacts', 'create'));

create policy contacts_update on public.contacts for update to authenticated
  using (public.can_access_record(tenant_id, owner_user_id, 'contacts', 'edit'))
  with check (public.can_access_record(tenant_id, owner_user_id, 'contacts', 'edit'));

-- Regras de duplicidade: leitura para membros; alteração exige configurar a conta.
grant select on public.contact_duplicate_rules to authenticated;
grant insert (tenant_id, rule, enabled), update (enabled) on public.contact_duplicate_rules to authenticated;

create policy contact_duplicate_rules_select on public.contact_duplicate_rules for select to authenticated
  using (public.is_active_member(tenant_id));
create policy contact_duplicate_rules_insert on public.contact_duplicate_rules for insert to authenticated
  with check (public.has_permission(tenant_id, 'settings', 'configure'));
create policy contact_duplicate_rules_update on public.contact_duplicate_rules for update to authenticated
  using (public.has_permission(tenant_id, 'settings', 'configure'))
  with check (public.has_permission(tenant_id, 'settings', 'configure'));

create trigger contact_duplicate_rules_audit
  after insert or update on public.contact_duplicate_rules
  for each row execute function public.audit_contact_duplicate_rule();

-- -----------------------------------------------------------------------------
-- Histórico: quem tem permissão de visualizar o registro vê o histórico dele.
-- Política PERMISSIVA adicional (soma-se à política existente do administrador).
-- -----------------------------------------------------------------------------
create policy audit_logs_select_cadastros on public.audit_logs for select to authenticated
  using (
    (audit_logs.entity = 'companies' and exists (
        select 1 from public.companies c
        where c.id::text = audit_logs.entity_id and c.tenant_id = audit_logs.tenant_id))
    or
    (audit_logs.entity = 'contacts' and exists (
        select 1 from public.contacts c
        where c.id::text = audit_logs.entity_id and c.tenant_id = audit_logs.tenant_id))
  );

-- -----------------------------------------------------------------------------
-- Permissões de desativação (ação "delete") para gestor, no escopo da equipe.
-- Vendedores não desativam; administrador já possui todas as ações.
-- -----------------------------------------------------------------------------
insert into public.role_permissions (role_key, module, action, scope) values
  ('gestor', 'companies', 'delete', 'team'),
  ('gestor', 'contacts',  'delete', 'team')
on conflict (role_key, module, action) do nothing;

-- -----------------------------------------------------------------------------
-- RPCs de usuários
-- -----------------------------------------------------------------------------

-- Lista administrativa: exige administration.view. Traz e-mail e último acesso
-- (dados de auth.users) sem expor a tabela.
create or replace function public.tenant_members_detail(p_tenant uuid)
returns table (
  user_id uuid,
  full_name text,
  email text,
  role_key text,
  status text,
  joined_at timestamptz,
  last_sign_in_at timestamptz,
  team_names text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_permission(p_tenant, 'administration', 'view') then
    raise exception 'Sem permissão para ver os usuários desta conta' using errcode = '42501';
  end if;

  return query
  select m.user_id,
         coalesce(p.full_name, '')::text,
         u.email::text,
         m.role_key,
         m.status,
         m.created_at,
         u.last_sign_in_at,
         coalesce((
           select array_agg(t.name order by t.name)
           from public.team_members tm
           join public.teams t on t.id = tm.team_id
           where tm.tenant_id = p_tenant and tm.user_id = m.user_id
         ), '{}')::text[]
  from public.memberships m
  join auth.users u on u.id = m.user_id
  left join public.profiles p on p.user_id = m.user_id
  where m.tenant_id = p_tenant
  order by coalesce(p.full_name, ''), m.created_at;
end;
$$;

-- Opções de responsável: qualquer membro ativo da conta (sem e-mail, sem papel).
create or replace function public.tenant_member_options(p_tenant uuid)
returns table (user_id uuid, full_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_active_member(p_tenant) then
    raise exception 'Sem acesso à conta' using errcode = '42501';
  end if;
  return query
  select m.user_id, coalesce(p.full_name, '')::text
  from public.memberships m
  left join public.profiles p on p.user_id = m.user_id
  where m.tenant_id = p_tenant and m.status = 'active'
  order by coalesce(p.full_name, '');
end;
$$;

revoke all on function public.tenant_members_detail(uuid) from public, anon;
revoke all on function public.tenant_member_options(uuid) from public, anon;
grant execute on function public.tenant_members_detail(uuid) to authenticated;
grant execute on function public.tenant_member_options(uuid) to authenticated;
