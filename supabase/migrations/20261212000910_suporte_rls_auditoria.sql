-- =============================================================================
-- Etapa 05 — Suporte: numeração, integridade, histórico, auditoria, RLS e grants.
-- Incremental: não remove nem enfraquece políticas existentes.
-- =============================================================================

-- Permissões do módulo suporte e inbox para os papéis que faltavam (aditivo).
insert into public.role_permissions (role_key, module, action, scope) values
  ('gestor',  'support', 'delete', 'team'),
  ('suporte', 'inbox',   'view',   'team'),
  ('suporte', 'inbox',   'create', 'team'),
  ('suporte', 'inbox',   'edit',   'team'),
  ('leitura', 'support', 'view',   'tenant'),
  ('leitura', 'inbox',   'view',   'tenant')
on conflict (role_key, module, action) do nothing;

-- Numeração atômica por conta. Só usuário ativo da conta; não expõe outras contas.
create or replace function public.next_ticket_number(p_tenant uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next integer;
begin
  if auth.uid() is not null and not public.is_active_member(p_tenant) then
    raise exception 'Sem acesso à conta' using errcode = '42501';
  end if;
  insert into public.ticket_counters (tenant_id, last_number) values (p_tenant, 1)
  on conflict (tenant_id) do update set last_number = public.ticket_counters.last_number + 1
  returning last_number into v_next;
  return v_next;
end;
$$;
revoke all on function public.next_ticket_number(uuid) from public, anon;
grant execute on function public.next_ticket_number(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Integridade (invoker: a RLS de empresas e contatos se aplica às checagens)
-- -----------------------------------------------------------------------------
create or replace function public.tickets_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null and not public.is_active_member(new.tenant_id) then
      raise exception 'Sem acesso à conta' using errcode = '42501';
    end if;
    new.number := public.next_ticket_number(new.tenant_id);
    new.created_by := auth.uid();
    new.updated_by := auth.uid();
    if new.owner_user_id is null then
      new.owner_user_id := auth.uid();
    end if;
    new.state := 'aberto';
    new.status := 'active';
    new.resolved_at := null;
    new.closed_at := null;
  else
    if new.tenant_id <> old.tenant_id or new.number <> old.number then
      raise exception 'Tenant e número do chamado não podem ser alterados' using errcode = 'P0001';
    end if;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_by := auth.uid();

    -- Exclusão lógica exige a ação delete no escopo do chamado.
    if new.status is distinct from old.status
       and not public.can_access_record(old.tenant_id, old.owner_user_id, 'support', 'delete') then
      raise exception 'Sem permissão para desativar ou reativar este chamado' using errcode = '42501';
    end if;

    -- Datas do fluxo acompanham a situação.
    if new.state is distinct from old.state then
      if new.state = 'resolvido' then
        new.resolved_at := now();
        new.closed_at := null;
      elsif new.state = 'fechado' then
        new.closed_at := now();
        if new.resolved_at is null then new.resolved_at := now(); end if;
      else
        new.resolved_at := null;
        new.closed_at := null;
      end if;
    end if;
  end if;

  -- Vínculos: a checagem usa a RLS de empresas e contatos (invoker), então só aceita o que o usuário enxerga.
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
  return new;
end;
$$;

create trigger tickets_before_write
  before insert or update on public.tickets
  for each row execute function public.tickets_before_write();

-- Histórico (security definer: grava a linha mesmo quando o usuário só pode editar)
create or replace function public.tickets_record_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.ticket_history (tenant_id, ticket_id, from_state, to_state, from_priority, to_priority,
                                       from_owner, to_owner, changed_by)
    values (new.tenant_id, new.id, null, new.state, null, new.priority, null, new.owner_user_id, auth.uid());
  elsif new.state is distinct from old.state or new.priority is distinct from old.priority
        or new.owner_user_id is distinct from old.owner_user_id then
    insert into public.ticket_history (tenant_id, ticket_id, from_state, to_state, from_priority, to_priority,
                                       from_owner, to_owner, changed_by)
    values (new.tenant_id, new.id, old.state, new.state, old.priority, new.priority,
            old.owner_user_id, new.owner_user_id, auth.uid());
  end if;
  return null;
end;
$$;

create trigger tickets_record_history
  after insert or update on public.tickets
  for each row execute function public.tickets_record_history();

-- Auditoria: somente nomes de campos. Assunto, descrição e comentários não entram.
create or replace function public.tickets_audit()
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
    perform public.record_audit(new.tenant_id, 'ticket.created', 'tickets', new.id::text,
                                jsonb_build_object('op', 'INSERT'));
    return new;
  end if;

  select coalesce(array_agg(n.key order by n.key), '{}')
    into v_fields
  from jsonb_each(to_jsonb(new)) n
  join jsonb_each(to_jsonb(old)) o on o.key = n.key
  where n.value is distinct from o.value
    and n.key not in ('updated_at', 'updated_by', 'resolved_at', 'closed_at');

  if cardinality(v_fields) = 0 then
    return new;
  end if;

  v_action := case
    when new.status is distinct from old.status and new.status = 'inactive' then 'ticket.deactivated'
    when new.status is distinct from old.status then 'ticket.reactivated'
    when new.state is distinct from old.state then 'ticket.state_changed'
    when new.owner_user_id is distinct from old.owner_user_id then 'ticket.owner_changed'
    when new.priority is distinct from old.priority then 'ticket.priority_changed'
    else 'ticket.updated'
  end;

  perform public.record_audit(new.tenant_id, v_action, 'tickets', new.id::text,
                              jsonb_build_object('op', 'UPDATE', 'fields', to_jsonb(v_fields)));
  return new;
end;
$$;

create trigger tickets_audit
  after insert or update on public.tickets
  for each row execute function public.tickets_audit();

-- Comentários: o autor é sempre quem está logado; exige a ação edit no chamado.
create or replace function public.ticket_comments_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_active_member(new.tenant_id) then
    raise exception 'Sem acesso à conta' using errcode = '42501';
  end if;
  new.author_id := auth.uid();
  return new;
end;
$$;

create trigger ticket_comments_before_insert
  before insert on public.ticket_comments
  for each row execute function public.ticket_comments_before_insert();

create or replace function public.ticket_comments_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Somente o tipo do comentário; o texto nunca é gravado na auditoria.
  perform public.record_audit(new.tenant_id, 'ticket.comment_added', 'tickets', new.ticket_id::text,
                              jsonb_build_object('internal', new.internal));
  return null;
end;
$$;

create trigger ticket_comments_audit
  after insert on public.ticket_comments
  for each row execute function public.ticket_comments_audit();

-- -----------------------------------------------------------------------------
-- RLS e grants
-- -----------------------------------------------------------------------------
-- RLS habilitada em todas as tabelas novas do suporte (sem ela as políticas não se aplicam).
alter table public.tickets enable row level security;
alter table public.ticket_comments enable row level security;
alter table public.ticket_history enable row level security;

revoke all on public.ticket_counters from anon, authenticated;

grant select on public.tickets to authenticated;
grant insert (tenant_id, subject, description, category, priority, company_id, contact_id, owner_user_id, sla_due_at)
  on public.tickets to authenticated;
grant update (subject, description, category, priority, state, status, company_id, contact_id,
              owner_user_id, sla_due_at)
  on public.tickets to authenticated;

create policy tickets_select on public.tickets for select to authenticated
  using (public.is_active_member(tenant_id)
         and public.can_access_record(tenant_id, owner_user_id, 'support', 'view'));
create policy tickets_insert on public.tickets for insert to authenticated
  with check (public.can_access_record(tenant_id, owner_user_id, 'support', 'create'));
create policy tickets_update on public.tickets for update to authenticated
  using (public.can_access_record(tenant_id, owner_user_id, 'support', 'edit'))
  with check (public.can_access_record(tenant_id, owner_user_id, 'support', 'edit'));

-- Histórico: somente leitura, para quem enxerga o chamado.
revoke all on public.ticket_history from anon, authenticated;
grant select on public.ticket_history to authenticated;
create policy ticket_history_select on public.ticket_history for select to authenticated
  using (public.is_active_member(tenant_id)
         and exists (select 1 from public.tickets t
                      where t.id = ticket_history.ticket_id and t.tenant_id = ticket_history.tenant_id));

-- Comentários: leitura para quem vê o chamado; internos, só para quem pode editá-lo.
grant select on public.ticket_comments to authenticated;
grant insert (tenant_id, ticket_id, body, internal) on public.ticket_comments to authenticated;

create policy ticket_comments_select on public.ticket_comments for select to authenticated
  using (
    public.is_active_member(tenant_id)
    and exists (select 1 from public.tickets t
                 where t.id = ticket_comments.ticket_id and t.tenant_id = ticket_comments.tenant_id
                   and (not ticket_comments.internal
                        or public.can_access_record(t.tenant_id, t.owner_user_id, 'support', 'edit')))
  );
create policy ticket_comments_insert on public.ticket_comments for insert to authenticated
  with check (
    exists (select 1 from public.tickets t
             where t.id = ticket_comments.ticket_id and t.tenant_id = ticket_comments.tenant_id
               and public.can_access_record(t.tenant_id, t.owner_user_id, 'support', 'edit'))
  );

-- Trilha de auditoria de chamados: visível a quem enxerga o chamado (permissiva).
create policy audit_logs_select_suporte on public.audit_logs for select to authenticated
  using (
    audit_logs.entity = 'tickets' and exists (
      select 1 from public.tickets t
      where t.id::text = audit_logs.entity_id and t.tenant_id = audit_logs.tenant_id)
  );
