-- =============================================================================
-- Fase 1 — RBAC (papel + módulo + ação + escopo) e Row Level Security.
-- Toda autorização é validada no banco: ocultar botões na interface não é controle.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Funções de autorização
-- -----------------------------------------------------------------------------

-- Usuário autenticado possui vínculo ativo com a empresa?
create or replace function public.is_active_member(p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    where m.tenant_id = p_tenant
      and m.user_id = auth.uid()
      and m.status = 'active'
  );
$$;

-- Usuário possui a permissão (módulo + ação) na empresa, em qualquer escopo?
create or replace function public.has_permission(p_tenant uuid, p_module text, p_action text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    join public.role_permissions rp on rp.role_key = m.role_key
    where m.tenant_id = p_tenant
      and m.user_id = auth.uid()
      and m.status = 'active'
      and rp.module = p_module
      and rp.action = p_action
  );
$$;

-- Maior escopo concedido ao usuário para módulo + ação ('tenant' > 'team' > 'own').
create or replace function public.permission_scope(p_tenant uuid, p_module text, p_action text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select rp.scope
  from public.memberships m
  join public.role_permissions rp on rp.role_key = m.role_key
  where m.tenant_id = p_tenant
    and m.user_id = auth.uid()
    and m.status = 'active'
    and rp.module = p_module
    and rp.action = p_action
  order by case rp.scope when 'tenant' then 3 when 'team' then 2 else 1 end desc
  limit 1;
$$;

-- Verifica se o usuário pode acessar um registro de propriedade de p_owner,
-- respeitando o escopo concedido (próprios, equipe ou empresa inteira).
create or replace function public.can_access_record(
  p_tenant uuid, p_owner uuid, p_module text, p_action text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case public.permission_scope(p_tenant, p_module, p_action)
    when 'tenant' then true
    when 'team' then (
      p_owner = auth.uid()
      or exists (
        select 1
        from public.team_members mine
        join public.team_members theirs
          on theirs.team_id = mine.team_id
         and theirs.tenant_id = mine.tenant_id
        where mine.tenant_id = p_tenant
          and mine.user_id = auth.uid()
          and theirs.user_id = p_owner
      )
    )
    when 'own' then p_owner = auth.uid()
    else false
  end;
$$;

-- Dois usuários compartilham uma empresa ativa? (para ver perfis de colegas)
create or replace function public.shares_active_tenant(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships a
    join public.memberships b on b.tenant_id = a.tenant_id
    where a.user_id = auth.uid() and a.status = 'active'
      and b.user_id = p_user and b.status = 'active'
  );
$$;

revoke all on function public.is_active_member(uuid) from public;
revoke all on function public.has_permission(uuid, text, text) from public;
revoke all on function public.permission_scope(uuid, text, text) from public;
revoke all on function public.can_access_record(uuid, uuid, text, text) from public;
revoke all on function public.shares_active_tenant(uuid) from public;
grant execute on function public.is_active_member(uuid) to authenticated;
grant execute on function public.has_permission(uuid, text, text) to authenticated;
grant execute on function public.permission_scope(uuid, text, text) to authenticated;
grant execute on function public.can_access_record(uuid, uuid, text, text) to authenticated;
grant execute on function public.shares_active_tenant(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Auditoria: função interna (sem EXECUTE para clientes)
-- -----------------------------------------------------------------------------
create or replace function public.record_audit(
  p_tenant uuid, p_action text, p_entity text, p_entity_id text, p_metadata jsonb default '{}'
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, metadata)
  values (p_tenant, auth.uid(), p_action, p_entity, p_entity_id, coalesce(p_metadata, '{}'::jsonb));
$$;

revoke all on function public.record_audit(uuid, text, text, text, jsonb) from public;

-- Trigger genérico de auditoria (insert/update/delete) para tabelas com tenant_id.
create or replace function public.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_tenant uuid;
  v_entity_id text;
  v_action text;
begin
  v_row := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;

  if tg_table_name = 'tenants' then
    v_tenant := (v_row ->> 'id')::uuid;
  else
    v_tenant := (v_row ->> 'tenant_id')::uuid;
  end if;

  v_entity_id := case
    when tg_table_name = 'memberships' then v_row ->> 'user_id'
    when tg_table_name = 'team_members' then (v_row ->> 'team_id') || ':' || (v_row ->> 'user_id')
    else v_row ->> 'id'
  end;

  v_action := tg_table_name || '.' || case tg_op
    when 'INSERT' then 'created'
    when 'UPDATE' then 'updated'
    else 'deleted'
  end;

  perform public.record_audit(
    v_tenant, v_action, tg_table_name, v_entity_id,
    jsonb_build_object('op', tg_op)
  );

  return coalesce(new, old);
end;
$$;

-- Dados sensíveis de convite NÃO entram em auditoria (e-mail e token).
create or replace function public.audit_invitation_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.record_audit(
    new.tenant_id,
    case when tg_op = 'INSERT' then 'invitation.created' else 'invitation.updated' end,
    'invitation', new.id::text,
    jsonb_build_object('role_key', new.role_key)
  );
  return new;
end;
$$;

create trigger tenants_audit
  after insert or update on public.tenants
  for each row execute function public.audit_row_change();

create trigger memberships_audit
  after insert or update or delete on public.memberships
  for each row execute function public.audit_row_change();

create trigger teams_audit
  after insert or update or delete on public.teams
  for each row execute function public.audit_row_change();

create trigger team_members_audit
  after insert or delete on public.team_members
  for each row execute function public.audit_row_change();

create trigger invitations_audit
  after insert on public.invitations
  for each row execute function public.audit_invitation_change();

-- Protege contra remoção/rebaixamento do último administrador ativo.
create or replace function public.ensure_admin_remains()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Exclusão em cascata da própria empresa: a guarda não se aplica.
  if tg_op = 'DELETE' and not exists (
       select 1 from public.tenants t where t.id = old.tenant_id
     ) then
    return old;
  end if;

  if old.role_key = 'admin' and old.status = 'active' and (
       tg_op = 'DELETE'
       or new.role_key <> 'admin'
       or new.status <> 'active'
     )
  then
    if not exists (
      select 1 from public.memberships m
      where m.tenant_id = old.tenant_id
        and m.role_key = 'admin'
        and m.status = 'active'
        and m.user_id <> old.user_id
    ) then
      raise exception 'A empresa precisa de pelo menos um administrador ativo'
        using errcode = 'check_violation';
    end if;
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger memberships_keep_admin
  before update or delete on public.memberships
  for each row execute function public.ensure_admin_remains();

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
alter table public.tenants          enable row level security;
alter table public.profiles         enable row level security;
alter table public.roles            enable row level security;
alter table public.role_permissions enable row level security;
alter table public.memberships      enable row level security;
alter table public.teams            enable row level security;
alter table public.team_members     enable row level security;
alter table public.invitations      enable row level security;
alter table public.audit_logs       enable row level security;

-- Nenhum acesso para anon. Permissões de tabela são restringidas por coluna.
revoke all on all tables in schema public from anon, authenticated;

-- tenants: leitura para membros ativos; edição de nome/configurações exige permissão.
grant select on public.tenants to authenticated;
grant update (name, settings) on public.tenants to authenticated;

create policy tenants_select on public.tenants for select to authenticated
  using (public.is_active_member(id));

create policy tenants_update on public.tenants for update to authenticated
  using (public.has_permission(id, 'settings', 'configure'))
  with check (public.has_permission(id, 'settings', 'configure'));

-- profiles: próprio perfil editável; colegas de empresa compartilhada são visíveis.
grant select on public.profiles to authenticated;
grant update (full_name) on public.profiles to authenticated;

create policy profiles_select on public.profiles for select to authenticated
  using (user_id = auth.uid() or public.shares_active_tenant(user_id));

create policy profiles_update on public.profiles for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- roles e role_permissions: catálogo de leitura (somente o sistema altera).
grant select on public.roles, public.role_permissions to authenticated;

create policy roles_select on public.roles for select to authenticated using (true);
create policy role_permissions_select on public.role_permissions for select to authenticated using (true);

-- memberships: o próprio usuário vê seus vínculos (seletor de empresa);
-- administradores veem e alteram papel/status. Inserção só por RPC.
grant select on public.memberships to authenticated;
grant update (role_key, status) on public.memberships to authenticated;
grant delete on public.memberships to authenticated;

create policy memberships_select on public.memberships for select to authenticated
  using (user_id = auth.uid() or public.has_permission(tenant_id, 'administration', 'view'));

create policy memberships_update on public.memberships for update to authenticated
  using (public.has_permission(tenant_id, 'administration', 'edit'))
  with check (public.has_permission(tenant_id, 'administration', 'edit'));

create policy memberships_delete on public.memberships for delete to authenticated
  using (public.has_permission(tenant_id, 'administration', 'delete'));

-- teams
grant select on public.teams to authenticated;
grant insert (tenant_id, name) on public.teams to authenticated;
grant update (name) on public.teams to authenticated;
grant delete on public.teams to authenticated;

create policy teams_select on public.teams for select to authenticated
  using (public.is_active_member(tenant_id));

create policy teams_insert on public.teams for insert to authenticated
  with check (public.has_permission(tenant_id, 'administration', 'create'));

create policy teams_update on public.teams for update to authenticated
  using (public.has_permission(tenant_id, 'administration', 'edit'))
  with check (public.has_permission(tenant_id, 'administration', 'edit'));

create policy teams_delete on public.teams for delete to authenticated
  using (public.has_permission(tenant_id, 'administration', 'delete'));

-- team_members
grant select on public.team_members to authenticated;
grant insert (team_id, tenant_id, user_id) on public.team_members to authenticated;
grant delete on public.team_members to authenticated;

create policy team_members_select on public.team_members for select to authenticated
  using (public.is_active_member(tenant_id));

create policy team_members_insert on public.team_members for insert to authenticated
  with check (public.has_permission(tenant_id, 'administration', 'edit'));

create policy team_members_delete on public.team_members for delete to authenticated
  using (public.has_permission(tenant_id, 'administration', 'edit'));

-- invitations: leitura e revogação por administração; criação e aceite por RPC.
grant select, delete on public.invitations to authenticated;

create policy invitations_select on public.invitations for select to authenticated
  using (public.has_permission(tenant_id, 'administration', 'view'));

create policy invitations_delete on public.invitations for delete to authenticated
  using (public.has_permission(tenant_id, 'administration', 'delete'));

-- audit_logs: leitura restrita ao administrador da empresa; escrita só internamente.
grant select on public.audit_logs to authenticated;

create policy audit_logs_select on public.audit_logs for select to authenticated
  using (tenant_id is not null and public.has_permission(tenant_id, 'administration', 'admin'));

-- Tabelas criadas no futuro não herdam acesso direto dos papéis de cliente:
-- cada módulo declara explicitamente suas permissões e políticas.
alter default privileges in schema public revoke all on tables from anon, authenticated;
