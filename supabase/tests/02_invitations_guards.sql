-- =============================================================================
-- pgTAP — convites (token com hash), aceite, último administrador e auditoria.
-- =============================================================================
begin;
set client_min_messages to warning;
set search_path to public, extensions;

create or replace function public._test_as_user(p_uid uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, false);
  perform set_config('request.jwt.claim.sub', p_uid::text, false);
  execute 'set role authenticated';
end $$;

create or replace function public._test_as_anon() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);
  execute 'set role anon';
end $$;

create or replace function public._test_as_db() returns void
language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);
end $$;

grant execute on function public._test_as_user(uuid), public._test_as_anon(), public._test_as_db() to anon, authenticated;
create temp table _tk (k text primary key, v text);
grant all on _tk to anon, authenticated;

select plan(24);

-- ---------------------------------------------------------------- fixtures ---
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000a001', 'admin.a@exemplo.com', now()),
  ('00000000-0000-0000-0000-00000000a002', 'gestor.a@exemplo.com', now()),
  ('00000000-0000-0000-0000-00000000a003', 'vend.a@exemplo.com', now()),
  ('00000000-0000-0000-0000-00000000d001', 'novo@exemplo.com', now()),
  ('00000000-0000-0000-0000-00000000d002', 'pend@exemplo.com', null),
  ('00000000-0000-0000-0000-00000000d003', 'expirado@exemplo.com', now()),
  ('00000000-0000-0000-0000-00000000e001', 'fora@exemplo.com', now());

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select public.create_tenant('Empresa A', 'empresa-a');
select public._test_as_db();

insert into memberships (tenant_id, user_id, role_key)
select id, '00000000-0000-0000-0000-00000000a002', 'gestor' from tenants where slug = 'empresa-a';
insert into memberships (tenant_id, user_id, role_key)
select id, '00000000-0000-0000-0000-00000000a003', 'vendedor' from tenants where slug = 'empresa-a';

-- ----------------------------------------------------------- convite: criação
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
insert into _tk select 'novo', public.create_invitation(
  (select id from tenants where slug = 'empresa-a'), 'Novo@Exemplo.com', 'vendedor');
select public._test_as_db();

select isnt(
  (select token_hash from invitations where email = 'novo@exemplo.com'),
  (select v from _tk where k = 'novo'),
  'o banco guarda o hash do token, nunca o token');
select is(
  (select token_hash from invitations where email = 'novo@exemplo.com'),
  (select encode(extensions.digest(v, 'sha256'), 'hex') from _tk where k = 'novo'),
  'hash armazenado é SHA-256 do token entregue');

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select is((select count(*)::int from invitations), 1, 'administrador enxerga convites da empresa');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from invitations), 0, 'vendedor não enxerga convites');
select throws_ok(
  $$select public.create_invitation((select id from tenants where slug='empresa-a'), 'x@exemplo.com', 'vendedor')$$,
  '42501', null, 'vendedor não cria convite');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$select public.create_invitation((select id from tenants where slug='empresa-a'), 'x@exemplo.com', 'superusuario')$$,
  'P0001', null, 'papel inexistente é rejeitado em convite');
select public._test_as_db();

-- Novo convite para o mesmo e-mail substitui o pendente anterior.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select public.create_invitation((select id from tenants where slug = 'empresa-a'), 'novo@exemplo.com', 'leitura');
select public._test_as_db();
select is((select count(*)::int from invitations where email = 'novo@exemplo.com' and accepted_at is null), 1,
  'reconvidar o mesmo e-mail mantém apenas um convite pendente');

-- --------------------------------------------------------- convite: aceite ---
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
insert into _tk select 'novo2', public.create_invitation(
  (select id from tenants where slug = 'empresa-a'), 'novo@exemplo.com', 'vendedor');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000e001');
select throws_ok(
  $$select public.accept_invitation((select v from _tk where k = 'novo2'))$$,
  'P0001', null, 'usuário com outro e-mail não aceita o convite');
select public._test_as_db();

-- Convite para usuário com e-mail ainda não confirmado.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
insert into _tk select 'pend', public.create_invitation(
  (select id from tenants where slug = 'empresa-a'), 'pend@exemplo.com', 'vendedor');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000d002');
select throws_ok(
  $$select public.accept_invitation((select v from _tk where k = 'pend'))$$,
  'P0001', null, 'e-mail não confirmado não aceita convite');
select public._test_as_db();

select public._test_as_anon();
select throws_ok(
  $$select public.accept_invitation((select v from _tk where k = 'novo2'))$$,
  '42501', null, 'anônimo não aceita convite');
select public._test_as_db();

insert into _tk select 'tenant', id::text from tenants where slug = 'empresa-a';
select public._test_as_user('00000000-0000-0000-0000-00000000d001');
select is(
  public.accept_invitation((select v from _tk where k = 'novo2')),
  (select v::uuid from _tk where k = 'tenant'),
  'convidado com e-mail confirmado aceita e recebe a empresa');
select throws_ok(
  $$select public.accept_invitation((select v from _tk where k = 'novo2'))$$,
  'P0001', null, 'token de convite é de uso único');
select public._test_as_db();

select is((select role_key from memberships where user_id = '00000000-0000-0000-0000-00000000d001'), 'vendedor',
  'aceite cria vínculo com o papel do convite');
select ok((select accepted_at is not null from invitations where email = 'novo@exemplo.com' and accepted_at is not null limit 1),
  'convite aceito recebe data de aceite');

-- Convite expirado.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
insert into _tk select 'exp', public.create_invitation(
  (select id from tenants where slug = 'empresa-a'), 'expirado@exemplo.com', 'vendedor');
select public._test_as_db();
update invitations set expires_at = now() - interval '1 minute' where email = 'expirado@exemplo.com';
select public._test_as_user('00000000-0000-0000-0000-00000000d003');
select throws_ok(
  $$select public.accept_invitation((select v from _tk where k = 'exp'))$$,
  'P0001', null, 'convite expirado não é aceito');
select public._test_as_db();

-- Revogação de convite pelo administrador.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select public.create_invitation((select id from tenants where slug = 'empresa-a'), 'revogado@exemplo.com', 'leitura');
delete from invitations where email = 'revogado@exemplo.com';
select is((select count(*)::int from invitations where email = 'revogado@exemplo.com'), 0,
  'administrador revoga convite pendente');
select public._test_as_db();

-- Remoção de vínculo pelo administrador.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
delete from memberships where user_id = '00000000-0000-0000-0000-00000000d001';
select public._test_as_db();
select is((select count(*)::int from memberships where user_id = '00000000-0000-0000-0000-00000000d001'), 0,
  'administrador remove vínculo de usuário');
select is((select count(*)::int from audit_logs where action = 'memberships.deleted'), 1,
  'remoção de vínculo fica registrada na auditoria');
select is((select count(*)::int from audit_logs where entity = 'invitation' and metadata::text ~ '(@|token)'), 0,
  'auditoria de convites não guarda e-mail nem token');

-- ---------------------------------------------------- último administrador ---
select throws_ok(
  $$update memberships set role_key = 'vendedor' where user_id = '00000000-0000-0000-0000-00000000a001'$$,
  '23514', null, 'não é possível rebaixar o último administrador (via administrador)');

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
update memberships set role_key = 'admin' where user_id = '00000000-0000-0000-0000-00000000a002';
update memberships set role_key = 'vendedor' where user_id = '00000000-0000-0000-0000-00000000a001';
select public._test_as_db();
select is((select role_key from memberships where user_id = '00000000-0000-0000-0000-00000000a002'), 'admin',
  'administrador promove outro usuário a administrador');

select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select throws_ok(
  $$update memberships set status = 'suspended' where user_id = '00000000-0000-0000-0000-00000000a002'$$,
  '23514', null, 'último administrador ativo não se suspende');
select public._test_as_db();

-- ------------------------------------------------------------- retenção ------
select throws_ok(
  $$delete from tenants where slug = 'empresa-a'$$, '23503',
  null, 'empresa com histórico de auditoria não é apagada (use status closed)');

select is((select count(*)::int from audit_logs where action = 'memberships.updated') > 0, true,
  'alterações de papel ficam registradas na auditoria');

select * from finish();
rollback;
