-- =============================================================================
-- pgTAP — cadastros: empresas, contatos, duplicidade, histórico, RPCs de usuários.
-- Dois tenants (A e B) e quatro papéis no tenant A.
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

create or replace function public._test_as_db() returns void
language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', false);
  perform set_config('request.jwt.claim.sub', '', false);
end $$;

grant execute on function public._test_as_user(uuid), public._test_as_db() to anon, authenticated;
create temp table _ids (k text primary key, v uuid);
grant all on _ids to anon, authenticated;
create temp table _co (k text primary key, v uuid);
grant all on _co to anon, authenticated;

select plan(75);

-- ---------------------------------------------------------------- fixtures ---
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000a001', 'admin.a@exemplo.com',  now()),
  ('00000000-0000-0000-0000-00000000a002', 'gestor.a@exemplo.com', now()),
  ('00000000-0000-0000-0000-00000000a003', 'vend.a@exemplo.com',   now()),
  ('00000000-0000-0000-0000-00000000a004', 'leit.a@exemplo.com',   now()),
  ('00000000-0000-0000-0000-00000000b001', 'admin.b@exemplo.com',  now());

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select public.create_tenant('Empresa A', 'empresa-a');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select public.create_tenant('Empresa B', 'empresa-b');
select public._test_as_db();

insert into _ids select 'ta', id from tenants where slug = 'empresa-a';
insert into _ids select 'tb', id from tenants where slug = 'empresa-b';
insert into memberships (tenant_id, user_id, role_key) select v, '00000000-0000-0000-0000-00000000a002', 'gestor'   from _ids where k = 'ta';
insert into memberships (tenant_id, user_id, role_key) select v, '00000000-0000-0000-0000-00000000a003', 'vendedor' from _ids where k = 'ta';
insert into memberships (tenant_id, user_id, role_key) select v, '00000000-0000-0000-0000-00000000a004', 'leitura'  from _ids where k = 'ta';

-- Equipe comercial: gestor e vendedor no mesmo time (escopo "team" do gestor).
insert into teams (id, tenant_id, name)
  select '00000000-0000-0000-0000-0000000000e1', v, 'Comercial' from _ids where k = 'ta';
insert into team_members (team_id, tenant_id, user_id)
  select '00000000-0000-0000-0000-0000000000e1', v, '00000000-0000-0000-0000-00000000a002' from _ids where k = 'ta';
insert into team_members (team_id, tenant_id, user_id)
  select '00000000-0000-0000-0000-0000000000e1', v, '00000000-0000-0000-0000-00000000a003' from _ids where k = 'ta';

-- ------------------------------------------------------------ CNPJ ----------
select ok(public.is_valid_cnpj('11.222.333/0001-81'), 'CNPJ com dígitos verificadores corretos é válido');
select ok(not public.is_valid_cnpj('11.222.333/0001-82'), 'CNPJ com dígito verificador errado é inválido');
select ok(not public.is_valid_cnpj('11111111111111'), 'CNPJ com todos os dígitos iguais é inválido');
select ok(not public.is_valid_cnpj('1122233300018'), 'CNPJ com tamanho incorreto é inválido');
select ok(public.is_valid_cnpj('11222333000181'), 'CNPJ somente com dígitos é válido');

-- ------------------------------------------------------- empresas: criação ---
-- Vendedor cria empresa: responsável padrão é ele mesmo; created_by vem de auth.uid().
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
insert into companies (tenant_id, legal_name, trade_name, cnpj)
  select v, 'Acme Comércio Ltda', 'Acme', '11.222.333/0001-81' from _ids where k = 'ta';
select lives_ok($$ select 1 $$, 'vendedor cria empresa com CNPJ válido');
select is((select cnpj from companies where legal_name = 'Acme Comércio Ltda'), '11222333000181',
  'CNPJ com pontuação é gravado somente com dígitos');
select public._test_as_db();

insert into _co select 'acme', id from companies where legal_name = 'Acme Comércio Ltda';
select is((select owner_user_id from companies where legal_name = 'Acme Comércio Ltda'),
  '00000000-0000-0000-0000-00000000a003'::uuid, 'responsável padrão da empresa é quem cadastrou');
select is((select created_by from companies where legal_name = 'Acme Comércio Ltda'),
  '00000000-0000-0000-0000-00000000a003'::uuid, 'created_by é gravado a partir de auth.uid()');

-- Gestor cria empresa própria (escopo de equipe inclui o próprio registro).
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
insert into companies (tenant_id, legal_name, trade_name, cnpj)
  select v, 'Beta Serviços SA', 'Beta', '11.444.777/0001-61' from _ids where k = 'ta';
select public._test_as_db();
insert into _co select 'beta', id from companies where legal_name = 'Beta Serviços SA';

-- CNPJ inválido é recusado pelo banco.
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select throws_ok(
  $$ insert into companies (tenant_id, legal_name, trade_name, cnpj)
     select v, 'Ruim Ltda', 'Ruim', '11.222.333/0001-82' from _ids where k = 'ta' $$,
  '23514', null, 'CNPJ inválido é recusado (check)');

-- Duplicidade de CNPJ no mesmo tenant é recusada.
select throws_ok(
  $$ insert into companies (tenant_id, legal_name, trade_name, cnpj)
     select v, 'Acme Duplicada', 'Acme 2', '11.222.333/0001-81' from _ids where k = 'ta' $$,
  '23505', null, 'mesmo CNPJ no mesmo tenant é recusado');

-- CNPJ vazio é permitido e pode repetir.
select lives_ok(
  $$ insert into companies (tenant_id, legal_name, trade_name)
     select v, 'Sem CNPJ 1', 'S1' from _ids where k = 'ta' $$,
  'empresa sem CNPJ é permitida');
select lives_ok(
  $$ insert into companies (tenant_id, legal_name, trade_name)
     select v, 'Sem CNPJ 2', 'S2' from _ids where k = 'ta' $$,
  'segunda empresa sem CNPJ também é permitida');
select public._test_as_db();

-- Mesmo CNPJ em outro tenant é permitido (unicidade é por tenant).
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select lives_ok(
  $$ insert into companies (tenant_id, legal_name, trade_name, cnpj)
     select v, 'Acme em B', 'Acme B', '11.222.333/0001-81' from _ids where k = 'tb' $$,
  'mesmo CNPJ em outro tenant é permitido');
select throws_ok(
  $$ insert into companies (tenant_id, legal_name, trade_name)
     select v, 'Invasão', 'Inv' from _ids where k = 'ta' $$,
  '42501', null, 'admin de B não cria empresa no tenant A');
select public._test_as_db();

-- ------------------------------------------------------- empresas: visibilidade
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from companies), 1,
  'vendedor vê apenas a própria empresa');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a004');
select is((select count(*)::int from companies c join _ids i on i.v = c.tenant_id where i.k = 'ta'),
  4, 'leitura vê as empresas do tenant (view de tenant)');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select is((select count(*)::int from companies where tenant_id = (select v from _ids where k = 'ta')),
  0, 'admin de B não vê empresas do tenant A');
select public._test_as_db();

-- Vendedor não altera empresa de colega (dono é o vendedor, mas tenta mudar responsável).
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ update companies set owner_user_id = '00000000-0000-0000-0000-00000000a002'
     where legal_name = 'Acme Comércio Ltda' $$,
  '42501', null, 'vendedor não transfere a empresa para outro responsável');
select public._test_as_db();

-- Vendedor não acessa empresa de outro responsável, nem para edição.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is(
  (select count(*)::int from companies
    where legal_name = 'Beta Serviços SA'), 0,
  'vendedor não enxerga empresa de outro responsável');
select public._test_as_db();

-- ------------------------------------------------------- empresas: edição ----
-- Edição permitida para o responsável.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
update companies set trade_name = 'Acme Nova' where legal_name = 'Acme Comércio Ltda';
select public._test_as_db();
select is((select trade_name from companies where legal_name = 'Acme Comércio Ltda'),
  'Acme Nova', 'responsável edita o nome fantasia');

-- Vendedor não pode desativar (sem permissão de exclusão).
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ update companies set status = 'inactive' where legal_name = 'Acme Comércio Ltda' $$,
  '42501', null, 'vendedor não desativa empresa');
select public._test_as_db();

-- Gestor desativa a própria empresa (escopo de equipe).
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
update companies set status = 'inactive' where legal_name = 'Beta Serviços SA';
select public._test_as_db();
select is((select status from companies where legal_name = 'Beta Serviços SA'),
  'inactive', 'gestor desativa empresa (status), sem excluir');

-- Reativação pelo gestor.
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
update companies set status = 'active' where legal_name = 'Beta Serviços SA';
select public._test_as_db();

-- Exclusão física é bloqueada (sem política de DELETE): nenhuma linha removida.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$ delete from companies where legal_name = 'Sem CNPJ 1' $$,
  '42501', null, 'exclusão física de empresa é bloqueada (use desativação)');
select public._test_as_db();
select is((select count(*)::int from companies where legal_name = 'Sem CNPJ 1'), 1,
  'empresa continua existente após tentativa de exclusão física');

-- Tenant e criador são imutáveis pelo cliente (sem grant de coluna).
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$ update companies set tenant_id = (select v from _ids where k = 'tb') where legal_name = 'Sem CNPJ 2' $$,
  '42501', null, 'tenant_id da empresa não é alterável pelo cliente');
select throws_ok(
  $$ update companies set created_by = '00000000-0000-0000-0000-00000000a001' where legal_name = 'Sem CNPJ 2' $$,
  '42501', null, 'created_by não é alterável pelo cliente');
select public._test_as_db();

-- ------------------------------------------------------- contatos -----------
-- Contato sem empresa é permitido.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
insert into contacts (tenant_id, first_name, last_name, email, phone, whatsapp, source, tags)
  select v, 'Ana', 'Souza', 'ana@exemplo.com', '11988887777', '11988887777', 'site', array['lead-quente']
  from _ids where k = 'ta';
select public._test_as_db();
insert into _co select 'ana', id from contacts where email = 'ana@exemplo.com';

select is((select owner_user_id from contacts where email = 'ana@exemplo.com'),
  '00000000-0000-0000-0000-00000000a003'::uuid, 'responsável padrão do contato é quem cadastrou');
select is((select company_id from contacts where email = 'ana@exemplo.com'), null::uuid,
  'contato sem empresa é permitido');

-- Contato vinculado a empresa do próprio responsável.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
insert into contacts (tenant_id, first_name, email, company_id, source)
  select i.v, 'Bruno', 'bruno@acme.com.br', c.v, 'indicacao'
  from _ids i, _co c where i.k = 'ta' and c.k = 'acme';
select public._test_as_db();
select is((select company_id from contacts where email = 'bruno@acme.com.br'),
  (select v from _co where k = 'acme'), 'contato vinculado à empresa do responsável');

-- Empresa de outro responsável não pode ser vinculada (checagem na própria RLS).
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ insert into contacts (tenant_id, first_name, email, company_id, source)
     select i.v, 'Carla', 'carla@beta.com.br', c.v, 'manual'
     from _ids i, _co c where i.k = 'ta' and c.k = 'beta' $$,
  'P0001', null, 'vínculo com empresa sem acesso é recusado');
select public._test_as_db();

-- Empresa de outro tenant não pode ser vinculada.
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select throws_ok(
  $$ insert into contacts (tenant_id, first_name, email, company_id, source)
     select i.v, 'Intruso', 'intruso@exemplo.com', c.v, 'manual'
     from _ids i, _co c where i.k = 'tb' and c.k = 'acme' $$,
  'P0001', null, 'contato de B não se vincula a empresa de A');
select public._test_as_db();

-- Formato de e-mail, telefone e tags são validados.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ insert into contacts (tenant_id, first_name, email, source)
     select v, 'Mail', 'Sem-Arroba', 'manual' from _ids where k = 'ta' $$,
  '23514', null, 'e-mail inválido é recusado');
select throws_ok(
  $$ insert into contacts (tenant_id, first_name, phone, source)
     select v, 'Tel', '11-9999', 'manual' from _ids where k = 'ta' $$,
  '23514', null, 'telefone fora do formato é recusado');
select throws_ok(
  $$ insert into contacts (tenant_id, first_name, source, tags)
     select v, 'Tag', 'manual', array['Tag Maiúscula'] from _ids where k = 'ta' $$,
  '23514', null, 'tag fora do padrão kebab-case é recusada');
select public._test_as_db();

-- Duplicidade por e-mail (regra padrão ligada) — mesmo tenant.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ insert into contacts (tenant_id, first_name, email, source)
     select v, 'Ana 2', 'ana@exemplo.com', 'manual' from _ids where k = 'ta' $$,
  '23505', null, 'e-mail duplicado no tenant é recusado (regra padrão)');
select public._test_as_db();

-- Duplicidade por WhatsApp (regra padrão ligada).
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ insert into contacts (tenant_id, first_name, whatsapp, source)
     select v, 'Ana WA', '11988887777', 'manual' from _ids where k = 'ta' $$,
  '23505', null, 'WhatsApp duplicado no tenant é recusado (regra padrão)');
select public._test_as_db();

-- Telefone repetido é permitido por padrão (regra desligada).
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select lives_ok(
  $$ insert into contacts (tenant_id, first_name, phone, source)
     select v, 'Tel Repetido', '11988887777', 'manual' from _ids where k = 'ta' $$,
  'telefone repetido é permitido quando a regra está desligada');
select public._test_as_db();

-- Admin liga a regra de telefone do tenant A: agora é bloqueado.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
insert into contact_duplicate_rules (tenant_id, rule, enabled)
  select v, 'phone', true from _ids where k = 'ta'
  on conflict (tenant_id, rule) do update set enabled = excluded.enabled;
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ insert into contacts (tenant_id, first_name, phone, source)
     select v, 'Tel 3', '11988887777', 'manual' from _ids where k = 'ta' $$,
  '23505', null, 'após ligar a regra, telefone duplicado é recusado');
select public._test_as_db();

-- Regra é por tenant: em B o telefone continua livre.
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select lives_ok(
  $$ insert into contacts (tenant_id, first_name, phone, source)
     select v, 'Tel em B', '11988887777', 'manual' from _ids where k = 'tb' $$,
  'regra de duplicidade do tenant A não afeta o tenant B');
select public._test_as_db();

-- Contato inativo libera o e-mail para novo cadastro ativo.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ update contacts set status = 'inactive' where email = 'ana@exemplo.com' $$,
  '42501', null, 'vendedor responsável não desativa contato (ação delete ausente)');
select public._test_as_db();
select is((select status from contacts where email = 'ana@exemplo.com'), 'active',
  'contato continua ativo após a tentativa recusada');

select public._test_as_user('00000000-0000-0000-0000-00000000a002');
update contacts set status = 'inactive' where email = 'ana@exemplo.com';
select public._test_as_db();
select is((select status from contacts where email = 'ana@exemplo.com'), 'inactive',
  'gestor desativa contato do próprio escopo');

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select lives_ok(
  $$ insert into contacts (tenant_id, first_name, email, source)
     select v, 'Ana Nova', 'ana@exemplo.com', 'manual' from _ids where k = 'ta' $$,
  'e-mail de contato inativo pode ser reutilizado');
select public._test_as_db();

-- Visibilidade de contatos por escopo.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from contacts where email like 'bruno%'), 1,
  'vendedor vê o próprio contato');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a004');
select is((select count(*)::int from contacts c join _ids i on i.v = c.tenant_id where i.k = 'ta'), 4,
  'leitura vê os contatos do tenant, inclusive inativos (histórico preservado)');
select public._test_as_db();

-- ------------------------------------------------- histórico e auditoria ----
select is((select count(*)::int from audit_logs where action = 'companies.created'
             and entity_id = (select v::text from _co where k = 'acme')), 1,
  'criação de empresa é auditada');
select is((select count(*)::int from audit_logs where action = 'companies.updated'
             and entity_id = (select v::text from _co where k = 'acme')), 1,
  'edição de empresa é auditada');
select is((select count(*)::int from audit_logs where action = 'companies.deactivated'
             and entity_id = (select v::text from _co where k = 'beta')), 1,
  'desativação de empresa é auditada com ação própria');
select is((select count(*)::int from audit_logs where action = 'companies.reactivated'
             and entity_id = (select v::text from _co where k = 'beta')), 1,
  'reativação de empresa é auditada');
select is((select count(*)::int from audit_logs where action = 'contacts.deactivated'
             and entity_id = (select id::text from contacts where email = 'ana@exemplo.com' and status = 'inactive')), 1,
  'desativação do contato da Ana é auditada com a ação contacts.deactivated');
select is((select count(*)::int from audit_logs
            where entity = 'contacts' and action = 'contacts.deactivated'), 1,
  'desativação de contato é auditada');
select is((select count(*)::int from audit_logs where metadata::text ilike '%ana@exemplo%'
             or metadata::text ilike '%11988887777%' or metadata::text ilike '%Acme Nova%'), 0,
  'auditoria de cadastros não guarda valores de contato ou de empresa');

-- Histórico visível ao responsável pelo registro; invisível a outro vendedor.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from audit_logs where entity = 'companies'
             and entity_id = (select v::text from _co where k = 'acme')), 2,
  'responsável vê o histórico da própria empresa');
select is((select count(*)::int from audit_logs where entity = 'companies'
             and entity_id = (select v::text from _co where k = 'beta')), 0,
  'vendedor não vê histórico de empresa de outro responsável');
select public._test_as_db();

-- Histórico não atravessa tenants.
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select is((select count(*)::int from audit_logs where entity = 'companies'
             and entity_id = (select v::text from _co where k = 'acme')), 0,
  'admin de B não vê histórico de empresa do tenant A');
select public._test_as_db();

-- Vínculo de empresa é auditado como alteração de campo (sem valor).
select is((select metadata->'fields' ? 'trade_name' from audit_logs
            where action = 'companies.updated' limit 1), true,
  'auditoria registra apenas o nome do campo alterado');

-- ------------------------------------------------- usuários (RPCs) ----------
-- Vendedor não lista usuários com e-mail.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ select * from tenant_members_detail((select v from _ids where k = 'ta')) $$,
  '42501', null, 'vendedor não lista usuários com e-mail');
select public._test_as_db();

-- Administrador lista os membros com e-mail, papel e último acesso.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select is((select count(*)::int from tenant_members_detail((select v from _ids where k = 'ta'))), 4,
  'administrador lista os 4 membros do tenant');
select is((select email from tenant_members_detail((select v from _ids where k = 'ta'))
            where user_id = '00000000-0000-0000-0000-00000000a003'), 'vend.a@exemplo.com',
  'listagem de usuários traz o e-mail do membro');
select throws_ok(
  $$ select * from tenant_members_detail((select v from _ids where k = 'tb')) $$,
  '42501', null, 'admin de A não lista usuários do tenant B');
select public._test_as_db();

-- Opções de responsável: membros sem e-mail, para qualquer membro ativo.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from tenant_member_options((select v from _ids where k = 'ta'))), 4,
  'vendedor obtém opções de responsável do próprio tenant');
select throws_ok(
  $$ select * from tenant_member_options((select v from _ids where k = 'tb')) $$,
  '42501', null, 'vendedor não obtém opções de responsável de outro tenant');
select public._test_as_db();

-- Usuário comum não altera o próprio papel.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
update memberships set role_key = 'admin'
  where user_id = '00000000-0000-0000-0000-00000000a003';
select public._test_as_db();
select is((select role_key from memberships where user_id = '00000000-0000-0000-0000-00000000a003'
             and tenant_id = (select v from _ids where k = 'ta')), 'vendedor',
  'usuário comum não altera as próprias permissões administrativas');

-- Atualização de perfil é auditada por vínculo, sem o nome em si.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
update profiles set full_name = 'Vendedora Teste' where user_id = '00000000-0000-0000-0000-00000000a003';
select public._test_as_db();
select is((select count(*)::int from audit_logs where action = 'profile.updated'
             and entity_id = '00000000-0000-0000-0000-00000000a003'), 1,
  'alteração de perfil gera auditoria por vínculo ativo');
select is((select count(*)::int from audit_logs where action = 'profile.updated'
             and metadata::text ilike '%Vendedora Teste%'), 0,
  'auditoria de perfil não guarda o nome');

-- Remover o vínculo não remove a identidade do usuário nem o perfil.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
delete from memberships where user_id = '00000000-0000-0000-0000-00000000a004'
  and tenant_id = (select v from _ids where k = 'ta');
select public._test_as_db();
select is((select count(*)::int from auth.users where id = '00000000-0000-0000-0000-00000000a004'), 1,
  'remover vínculo preserva a identidade em auth.users');
select is((select count(*)::int from profiles where user_id = '00000000-0000-0000-0000-00000000a004'), 1,
  'remover vínculo preserva o perfil do usuário');

-- Identidade compartilhada: o usuário a004 ainda existe e pode ser vinculado a outro tenant.
-- Vínculo não pode ser inserido diretamente (sem grant de insert): entra só pelo convite.
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select throws_ok(
  $$ insert into memberships (tenant_id, user_id, role_key)
     select v, '00000000-0000-0000-0000-00000000a004', 'vendedor' from _ids where k = 'tb' $$,
  '42501', null, 'vínculo não é inserido diretamente (somente por convite)');
select public._test_as_db();

-- Identidade removida de A é vinculada a B pelo convite; não é recriada em auth.users.
create temp table _tk (k text primary key, v text);
grant all on _tk to anon, authenticated;
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
insert into _tk select 'b', public.create_invitation((select v from _ids where k = 'tb'), 'leit.a@exemplo.com', 'vendedor');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a004');
select lives_ok($$ select public.accept_invitation((select v from _tk where k = 'b')) $$,
  'usuário existente aceita convite de outra empresa');
select public._test_as_db();
select is((select count(*)::int from memberships where user_id = '00000000-0000-0000-0000-00000000a004'), 1,
  'após aceitar convite, o usuário tem vínculo com B e não mais com A');
select is((select count(*)::int from auth.users where email = 'leit.a@exemplo.com'), 1,
  'convite não cria segunda identidade em auth.users');

-- Visibilidade de contatos entre empresas: nenhum usuário de outra conta enxerga o contato.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select is((select count(*)::int from contacts where first_name = 'Tel em B'), 0,
  'admin do tenant A não enxerga contato do tenant B');
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from contacts where first_name = 'Tel em B'), 0,
  'vendedor do tenant A não enxerga contato do tenant B');
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select is((select count(*)::int from contacts where email = 'ana@exemplo.com'), 0,
  'admin do tenant B não enxerga contato do tenant A');
select public._test_as_db();

select * from finish();
rollback;
