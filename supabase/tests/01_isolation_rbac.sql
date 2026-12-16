-- =============================================================================
-- pgTAP — isolamento multiempresa, RBAC, escopos e RLS.
-- Executado após as migrations (scripts/test-db.sh).
-- =============================================================================
begin;
set client_min_messages to warning;
set search_path to public, extensions;

-- Helpers de identidade (mesmo mecanismo do Supabase: JWT em request.jwt.claims).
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

-- RESET ROLE volta ao usuário de sessão (postgres), independentemente de quem chama.
create or replace function public._test_as_db() returns void
language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);
end $$;

grant execute on function public._test_as_user(uuid), public._test_as_anon(), public._test_as_db() to anon, authenticated;
create temp table _ids (k text primary key, v uuid);
grant all on _ids to anon, authenticated;

select plan(44);

-- ---------------------------------------------------------------- fixtures ---
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000a001', 'admin.a@exemplo.com',  now()),
  ('00000000-0000-0000-0000-00000000a002', 'gestor.a@exemplo.com', now()),
  ('00000000-0000-0000-0000-00000000a003', 'vend.a@exemplo.com',   now()),
  ('00000000-0000-0000-0000-00000000a004', 'leit.a@exemplo.com',   now()),
  ('00000000-0000-0000-0000-00000000b001', 'admin.b@exemplo.com',  now()),
  ('00000000-0000-0000-0000-00000000c001', 'fora@exemplo.com',     now());

-- Empresas criadas pelo RPC, como usuários reais.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select public.create_tenant('Empresa A', 'empresa-a');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select public.create_tenant('Empresa B', 'empresa-b');
select public._test_as_db();

insert into _ids select 'ta', id from tenants where slug = 'empresa-a';
insert into _ids select 'tb', id from tenants where slug = 'empresa-b';
insert into memberships (tenant_id, user_id, role_key) select v, '00000000-0000-0000-0000-00000000a002', 'gestor'     from _ids where k = 'ta';
insert into memberships (tenant_id, user_id, role_key) select v, '00000000-0000-0000-0000-00000000a003', 'vendedor'   from _ids where k = 'ta';
insert into memberships (tenant_id, user_id, role_key) select v, '00000000-0000-0000-0000-00000000a004', 'leitura'    from _ids where k = 'ta';

-- ------------------------------------------------------------ estrutura -----
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  0, 'todas as tabelas públicas têm RLS habilitado');

select is(
  (select role_key from memberships m join _ids i on i.v = m.tenant_id
    where i.k = 'ta' and m.user_id = '00000000-0000-0000-0000-00000000a001'),
  'admin', 'create_tenant torna o criador administrador da empresa');

select is(
  (select count(*)::int from profiles where user_id = '00000000-0000-0000-0000-00000000a003'),
  1, 'perfil é criado automaticamente ao registrar usuário');

-- ------------------------------------------------------- criação de empresa -
select public._test_as_user('00000000-0000-0000-0000-00000000c001');
select throws_ok(
  $$select public.create_tenant('X', 'x')$$, '23514',
  null, 'nome e slug inválidos são rejeitados pelo banco');
select public._test_as_db();

select public._test_as_anon();
select throws_ok(
  $$select public.create_tenant('Anon', 'anon-co')$$, '42501',
  null, 'anônimo não executa create_tenant');
select throws_ok($$select count(*) from public.tenants$$, '42501',
  null, 'anônimo não lê tabela de empresas');
select public._test_as_db();

-- ------------------------------------------------------------- isolamento ---
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select is((select count(*)::int from tenants), 1, 'admin A enxerga somente a própria empresa');
select is((select count(*)::int from tenants where slug = 'empresa-b'), 0, 'admin A não enxerga a empresa B');
select is((select count(*)::int from memberships), 4, 'admin A enxerga os 4 vínculos da própria empresa');
select is((select count(*)::int from audit_logs where tenant_id = (select v from _ids where k = 'tb')), 0,
  'admin A não enxerga auditoria da empresa B');
update tenants set name = 'Hackeado' where slug = 'empresa-b';
select public._test_as_db();
select is((select name from tenants where slug = 'empresa-b'), 'Empresa B',
  'update cruzado entre empresas não altera nada');

select public._test_as_user('00000000-0000-0000-0000-00000000c001');
select is((select count(*)::int from memberships), 0, 'usuário sem vínculo não enxerga vínculos');
select is((select count(*)::int from tenants), 0, 'usuário sem vínculo não enxerga empresas');
select public._test_as_db();

-- ------------------------------------------------------------- perfis -------
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from profiles where user_id = '00000000-0000-0000-0000-00000000a002'), 1,
  'vendedor vê perfil de colega da mesma empresa');
select is((select count(*)::int from profiles where user_id = '00000000-0000-0000-0000-00000000b001'), 0,
  'vendedor não vê perfil de usuário de outra empresa');
update profiles set full_name = 'Invadido' where user_id = '00000000-0000-0000-0000-00000000a002';
select public._test_as_db();
select is((select full_name from profiles where user_id = '00000000-0000-0000-0000-00000000a002'), '',
  'vendedor não altera perfil de colega');

-- --------------------------------------------------------- RBAC: vínculos ---
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from memberships), 1, 'vendedor enxerga somente o próprio vínculo');
select throws_ok(
  $$insert into memberships (tenant_id, user_id, role_key) select id, '00000000-0000-0000-0000-00000000c001', 'admin' from tenants where slug = 'empresa-a'$$,
  '42501', null, 'inserção direta de vínculo é bloqueada (somente RPC)');
select throws_ok(
  $$update memberships set user_id = '00000000-0000-0000-0000-00000000c001' where user_id = auth.uid()$$,
  '42501', null, 'coluna user_id do vínculo não é alterável pelo cliente');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a002');
update memberships set role_key = 'admin' where user_id = '00000000-0000-0000-0000-00000000a003';
select public._test_as_db();
select is((select role_key from memberships where user_id = '00000000-0000-0000-0000-00000000a003'), 'vendedor',
  'gestor não promove vendedor a administrador');

select public._test_as_user('00000000-0000-0000-0000-00000000a004');
update memberships set role_key = 'admin' where user_id = '00000000-0000-0000-0000-00000000a004';
select public._test_as_db();
select is((select role_key from memberships where user_id = '00000000-0000-0000-0000-00000000a004'), 'leitura',
  'usuário somente leitura não altera o próprio papel');

-- Remoção de vínculo é governada pela policy memberships_delete (permissão administration.delete).
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
delete from memberships where user_id = '00000000-0000-0000-0000-00000000a003';
select public._test_as_db();
select is((select count(*)::int from memberships where user_id = '00000000-0000-0000-0000-00000000a003'), 1,
  'admin de outro tenant não remove vínculo do tenant A');

-- O SELECT já esconde vínculos alheios; a policy de DELETE é a barreira para o próprio vínculo.
select public._test_as_user('00000000-0000-0000-0000-00000000a004');
delete from memberships where user_id = '00000000-0000-0000-0000-00000000a004';
select public._test_as_db();
select is((select count(*)::int from memberships where user_id = '00000000-0000-0000-0000-00000000a004'), 1,
  'leitura não remove o próprio vínculo sem permissão administration.delete');

-- ------------------------------------------------------- RBAC: equipes -------
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$insert into teams (tenant_id, name) select id, 'Pirata' from tenants where slug = 'empresa-a'$$,
  '42501', null, 'vendedor não cria equipe');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
insert into teams (tenant_id, name) select id, 'Vendas' from tenants where slug = 'empresa-a';
insert into _ids select 'equipe', id from teams where name = 'Vendas';
insert into team_members (team_id, tenant_id, user_id)
  select i.v, t.id, '00000000-0000-0000-0000-00000000a003' from _ids i, tenants t where i.k = 'equipe' and t.slug = 'empresa-a';
insert into team_members (team_id, tenant_id, user_id)
  select i.v, t.id, '00000000-0000-0000-0000-00000000a002' from _ids i, tenants t where i.k = 'equipe' and t.slug = 'empresa-a';
select public._test_as_db();

select is((select count(*)::int from team_members where user_id = '00000000-0000-0000-0000-00000000a003'), 1,
  'administrador cria equipe e adiciona membros');

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$insert into team_members (team_id, tenant_id, user_id) select v, (select id from tenants where slug='empresa-a'), '00000000-0000-0000-0000-00000000c001' from _ids where k='equipe'$$,
  '23503', null, 'não é possível incluir em equipe quem não é membro da empresa');
select public._test_as_db();

-- -------------------------------------------------------- escopos (RBAC) -----
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select is(public.permission_scope((select v from _ids where k='ta'), 'leads', 'view'), 'team',
  'gestor tem escopo de equipe em leads.view');
select is((select count(*)::int from teams), 1, 'gestor enxerga equipes da própria empresa');
select is(public.can_access_record((select v from _ids where k='ta'), '00000000-0000-0000-0000-00000000a003', 'leads', 'view'), true,
  'gestor acessa registro de vendedor da mesma equipe');
select is(public.can_access_record((select v from _ids where k='ta'), '00000000-0000-0000-0000-00000000a004', 'leads', 'view'), false,
  'gestor não acessa registro de usuário fora da equipe');
select is((select count(*)::int from audit_logs), 0, 'gestor não enxerga auditoria (restrita ao administrador)');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is(public.permission_scope((select v from _ids where k='ta'), 'leads', 'view'), 'own',
  'vendedor tem escopo próprio em leads.view');
select is(public.can_access_record((select v from _ids where k='ta'), '00000000-0000-0000-0000-00000000a003', 'leads', 'view'), true,
  'vendedor acessa o próprio registro');
select is(public.can_access_record((select v from _ids where k='ta'), '00000000-0000-0000-0000-00000000a002', 'leads', 'view'), false,
  'vendedor não acessa registro de colega, mesmo da equipe');
select is((select count(*)::int from audit_logs), 0, 'vendedor não enxerga auditoria');
select is((select count(*)::int from my_permissions((select v from _ids where k='ta'))
           where scope <> 'own'), 0, 'my_permissions do vendedor só retorna escopo próprio');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a004');
select is(public.permission_scope((select v from _ids where k='ta'), 'leads', 'edit'), null,
  'leitura não tem permissão de edição de leads');
select public._test_as_db();

-- --------------------------------------------------- administração e auditoria
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select is((select count(*)::int from audit_logs where tenant_id = (select v from _ids where k='ta')) > 0, true,
  'administrador enxerga a trilha de auditoria da própria empresa');
select public._test_as_db();

select throws_ok($$update audit_logs set action = 'x'$$, 'P0001',
  null, 'audit_logs não aceita alteração, nem mesmo de superusuário');
select throws_ok($$delete from audit_logs$$, 'P0001',
  null, 'audit_logs não aceita exclusão');
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok($$insert into audit_logs (tenant_id, action, entity) select id, 'forjado', 'x' from tenants where slug='empresa-a'$$,
  '42501', null, 'cliente não forja entradas de auditoria');
select public._test_as_db();

-- Alterações de configuração: gestor não altera empresa; administrador altera.
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
update tenants set name = 'Gestor Mudou' where slug = 'empresa-a';
select public._test_as_db();
select is((select name from tenants where slug='empresa-a'), 'Empresa A', 'gestor não altera o nome da empresa');

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
update tenants set name = 'Empresa A Ltda' where slug = 'empresa-a';
select public._test_as_db();
select is((select name from tenants where slug='empresa-a'), 'Empresa A Ltda', 'administrador altera o nome da empresa');

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$update tenants set status = 'active' where slug = 'empresa-a'$$, '42501',
  null, 'status da empresa não é alterável pelo cliente');
select public._test_as_db();

select * from finish();
rollback;
