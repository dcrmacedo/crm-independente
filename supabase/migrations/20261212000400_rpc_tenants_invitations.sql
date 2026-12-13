-- =============================================================================
-- Fase 1 — Funções RPC (SECURITY DEFINER com validação explícita).
-- Criação de empresa, convites (token nunca armazenado em texto puro) e aceite.
-- =============================================================================

-- Cria empresa e torna o usuário atual administrador dela.
create or replace function public.create_tenant(p_name text, p_slug text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid;
begin
  if v_uid is null then
    raise exception 'Não autenticado' using errcode = '28000';
  end if;

  insert into public.tenants (name, slug)
  values (trim(p_name), lower(trim(p_slug)))
  returning id into v_tenant;

  insert into public.memberships (tenant_id, user_id, role_key, status)
  values (v_tenant, v_uid, 'admin', 'active');

  return v_tenant;
end;
$$;

-- Cria convite. Retorna o token bruto UMA única vez; no banco fica apenas o hash.
create or replace function public.create_invitation(p_tenant uuid, p_email text, p_role text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(trim(p_email));
  v_token text;
begin
  if auth.uid() is null then
    raise exception 'Não autenticado' using errcode = '28000';
  end if;

  if not public.has_permission(p_tenant, 'administration', 'create') then
    raise exception 'Sem permissão para convidar usuários' using errcode = '42501';
  end if;

  if not exists (select 1 from public.roles r where r.key = p_role) then
    raise exception 'Papel inválido';
  end if;

  -- Um convite pendente por e-mail e empresa: o mais novo substitui o anterior.
  delete from public.invitations
  where tenant_id = p_tenant and email = v_email and accepted_at is null;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');

  insert into public.invitations (tenant_id, email, role_key, token_hash, invited_by, expires_at)
  values (
    p_tenant, v_email, p_role,
    encode(extensions.digest(v_token, 'sha256'), 'hex'),
    auth.uid(),
    now() + interval '7 days'
  );

  return v_token;
end;
$$;

-- Aceita convite. O e-mail do usuário autenticado precisa ser o convidado e confirmado.
create or replace function public.accept_invitation(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_user_email text;
  v_confirmed timestamptz;
  v_inv public.invitations%rowtype;
begin
  if v_uid is null then
    raise exception 'Não autenticado' using errcode = '28000';
  end if;

  select lower(u.email), u.email_confirmed_at
    into v_user_email, v_confirmed
  from auth.users u where u.id = v_uid;

  select * into v_inv
  from public.invitations i
  where i.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and i.accepted_at is null
    and i.expires_at > now()
  for update;

  -- Mensagem idêntica para qualquer falha, para não revelar a existência de convites.
  if not found or v_confirmed is null or v_user_email <> v_inv.email then
    raise exception 'Convite inválido ou expirado';
  end if;

  insert into public.memberships (tenant_id, user_id, role_key, status)
  values (v_inv.tenant_id, v_uid, v_inv.role_key, 'active')
  on conflict (tenant_id, user_id) do nothing;

  update public.invitations set accepted_at = now() where id = v_inv.id;

  return v_inv.tenant_id;
end;
$$;

-- Permissões efetivas do usuário autenticado na empresa informada.
create or replace function public.my_permissions(p_tenant uuid)
returns table (module text, action text, scope text)
language sql
stable
security invoker
set search_path = ''
as $$
  select rp.module, rp.action, rp.scope
  from public.memberships m
  join public.role_permissions rp on rp.role_key = m.role_key
  where m.tenant_id = p_tenant
    and m.user_id = auth.uid()
    and m.status = 'active';
$$;

revoke all on function public.create_tenant(text, text) from public, anon;
revoke all on function public.create_invitation(uuid, text, text) from public, anon;
revoke all on function public.accept_invitation(text) from public, anon;
revoke all on function public.my_permissions(uuid) from public, anon;
grant execute on function public.create_tenant(text, text) to authenticated;
grant execute on function public.create_invitation(uuid, text, text) to authenticated;
grant execute on function public.accept_invitation(text) to authenticated;
grant execute on function public.my_permissions(uuid) to authenticated;
