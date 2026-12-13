-- =============================================================================
-- pgTAP — Etapa 04 (funil): funis, etapas, oportunidades, histórico, auditoria.
-- Dois tenants (A e B) e papéis: admin, gestor (equipe), vendedor, leitura (A); admin e vendedor (B).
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
create temp table _op (k text primary key, v uuid);
create temp table _st (k text primary key, v uuid);
grant all on _ids, _op, _st to anon, authenticated;

select plan(69);

-- ---------------------------------------------------------------- fixtures ---
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000a001', 'admin.a@exemplo.com',  now()),
  ('00000000-0000-0000-0000-00000000a002', 'gestor.a@exemplo.com', now()),
  ('00000000-0000-0000-0000-00000000a003', 'vend.a@exemplo.com',   now()),
  ('00000000-0000-0000-0000-00000000a004', 'leit.a@exemplo.com',   now()),
  ('00000000-0000-0000-0000-00000000b001', 'admin.b@exemplo.com',  now()),
  ('00000000-0000-0000-0000-00000000b002', 'vend.b@exemplo.com',   now()),
  ('00000000-0000-0000-0000-00000000c001', 'admin.c@exemplo.com',  now());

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
insert into memberships (tenant_id, user_id, role_key) select v, '00000000-0000-0000-0000-00000000b002', 'vendedor' from _ids where k = 'tb';

insert into teams (id, tenant_id, name) select '00000000-0000-0000-0000-0000000000e1', v, 'Comercial' from _ids where k = 'ta';
insert into team_members (team_id, tenant_id, user_id) select '00000000-0000-0000-0000-0000000000e1', v, '00000000-0000-0000-0000-00000000a002' from _ids where k = 'ta';
insert into team_members (team_id, tenant_id, user_id) select '00000000-0000-0000-0000-0000000000e1', v, '00000000-0000-0000-0000-00000000a003' from _ids where k = 'ta';

-- Clientes (empresas e contatos) de cada responsável, criados como superusuário.
insert into companies (tenant_id, legal_name, trade_name, owner_user_id)
  select v, 'Empresa do Gestor SA', 'Gestor Co', '00000000-0000-0000-0000-00000000a002' from _ids where k = 'ta';
insert into companies (tenant_id, legal_name, trade_name, owner_user_id)
  select v, 'Empresa da Vera Ltda', 'Vera Co', '00000000-0000-0000-0000-00000000a003' from _ids where k = 'ta';
insert into companies (tenant_id, legal_name, trade_name, owner_user_id)
  select v, 'Empresa Beta SA', 'Beta Co', '00000000-0000-0000-0000-00000000b001' from _ids where k = 'tb';
-- O contato é criado pelo próprio gestor: a checagem de duplicidade exige um membro ativo.
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
insert into contacts (tenant_id, first_name, email, source)
  select v, 'Contato do Gestor', 'gestor.contato@exemplo.com', 'manual' from _ids where k = 'ta';
select public._test_as_db();

-- IDs explícitos para os cenários de acesso cruzado (subconsultas sob RLS devolveriam NULL ou vazio).
insert into _op select 'co_gestor', id from companies where trade_name = 'Gestor Co';
insert into _op select 'co_vera', id from companies where trade_name = 'Vera Co';
insert into _op select 'co_beta', id from companies where trade_name = 'Beta Co';
insert into _op select 'ct_gestor', id from contacts where first_name = 'Contato do Gestor';
insert into _op select 'pipe_a', id from pipelines p where p.tenant_id = (select v from _ids where k = 'ta') and p.is_default;
insert into _op select 'pipe_b', id from pipelines p where p.tenant_id = (select v from _ids where k = 'tb') and p.is_default;

-- Etapas do funil padrão de A (criado pelo trigger do tenant).
insert into _st select 'qualif', s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id
  where p.tenant_id = (select v from _ids where k = 'ta') and p.is_default and s.name = 'Qualificação';
insert into _st select 'prop', s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id
  where p.tenant_id = (select v from _ids where k = 'ta') and p.is_default and s.name = 'Proposta';
insert into _st select 'neg', s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id
  where p.tenant_id = (select v from _ids where k = 'ta') and p.is_default and s.name = 'Negociação';
insert into _st select 'fech', s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id
  where p.tenant_id = (select v from _ids where k = 'ta') and p.is_default and s.name = 'Fechamento';
insert into _st select 'b_qualif', s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id
  where p.tenant_id = (select v from _ids where k = 'tb') and p.is_default and s.name = 'Qualificação';

-- ------------------------------------------------------- estrutura e padrão --
select is((select count(*)::int from pipelines where is_default and tenant_id in
           (select v from _ids)), 2, 'cada conta criada recebe um funil padrão');
select is((select count(*)::int from pipeline_stages s join pipelines p on p.id = s.pipeline_id
           where p.tenant_id = (select v from _ids where k = 'ta') and p.is_default), 4,
  'funil padrão nasce com quatro etapas');
select is((select array_agg(position order by position)::int[] from pipeline_stages s
           join pipelines p on p.id = s.pipeline_id where p.tenant_id = (select v from _ids where k = 'ta') and p.is_default),
  array[0,1,2,3], 'etapas iniciais têm posições 0 a 3');
select throws_ok(
  $$ insert into pipelines (tenant_id, name, is_default) select v, 'Segundo padrão', true from _ids where k = 'ta' $$,
  '23505', null, 'uma conta não tem dois funis padrão');
select throws_ok(
  $$ insert into pipelines (tenant_id, name) select v, 'funil PADRÃO' from _ids where k = 'ta' $$,
  '23505', null, 'nome de funil é único na conta (sem diferenciar maiúsculas)');
select throws_ok(
  $$ insert into pipeline_stages (tenant_id, pipeline_id, name, position, probability)
     select p.tenant_id, p.id, 'Ruim', 9, 150 from pipelines p
      where p.tenant_id = (select v from _ids where k = 'ta') and p.is_default $$,
  '23514', null, 'probabilidade da etapa limitada a 0-100');

-- Segundo funil de A, usado nos testes de configuração e de etapa de outro funil.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
insert into pipelines (tenant_id, name) select v, 'Parceiros' from _ids where k = 'ta';
select public._test_as_db();
insert into _op select 'parceiros', id from pipelines where name = 'Parceiros';
insert into pipeline_stages (tenant_id, pipeline_id, name, position, probability)
  select p.tenant_id, p.id, 'Inicial', 0, 5 from pipelines p where p.name = 'Parceiros';
insert into _st select 'parc_inicial', s.id from pipeline_stages s where s.name = 'Inicial';

-- ----------------------------------------------------- configuração (RBAC) ---
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ insert into pipelines (tenant_id, name) select v, 'Vendedora cria' from _ids where k = 'ta' $$,
  '42501', null, 'vendedor não cria funil');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select throws_ok(
  $$ insert into pipeline_stages (tenant_id, pipeline_id, name, position, probability)
     select p.tenant_id, p.id, 'Gestor cria', 9, 10 from pipelines p where p.name = 'Parceiros' $$,
  '42501', null, 'gestor não configura etapas (somente configuração da conta)');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select throws_ok(
  $$ insert into pipelines (tenant_id, name) select v, 'Invasão' from _ids where k = 'ta' $$,
  '42501', null, 'administrador de B não cria funil em A');
select public._test_as_db();

-- Reordenação: lista incompleta é recusada; vendedor não reordena.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$ select public.reorder_pipeline_stages((select v from _op where k = 'parceiros'), array[(select v from _st where k = 'parc_inicial')]::uuid[] || array[gen_random_uuid()]) $$,
  'P0001', null, 'reordenação com etapa estranha ao funil é recusada');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ select public.reorder_pipeline_stages((select id from pipelines where is_default and tenant_id = (select v from _ids where k = 'ta')),
       array[(select v from _st where k='qualif'),(select v from _st where k='prop'),(select v from _st where k='neg'),(select v from _st where k='fech')]::uuid[]) $$,
  '42501', null, 'vendedor não reordena etapas');
select public._test_as_db();

-- Administrador reordena o funil padrão (inverte a ordem) e define o padrão.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select lives_ok(
  $$ select public.reorder_pipeline_stages(
       (select p.id from pipelines p where p.is_default and p.tenant_id = (select v from _ids where k = 'ta')),
       array[(select v from _st where k='fech'),(select v from _st where k='neg'),(select v from _st where k='prop'),(select v from _st where k='qualif')]::uuid[]) $$,
  'administrador reordena etapas do funil padrão');
select public._test_as_db();
select is((select position from pipeline_stages where id = (select v from _st where k = 'fech')), 0,
  'após reordenar, Fechamento passa a ser a primeira etapa');
select is((select position from pipeline_stages where id = (select v from _st where k = 'qualif')), 3,
  'após reordenar, Qualificação passa a ser a última etapa');

-- Voltar a ordem natural para os demais testes.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select public.reorder_pipeline_stages(
  (select p.id from pipelines p where p.is_default and p.tenant_id = (select v from _ids where k = 'ta')),
  array[(select v from _st where k='qualif'),(select v from _st where k='prop'),(select v from _st where k='neg'),(select v from _st where k='fech')]::uuid[]);
select public._test_as_db();

-- Padrão: trocar o funil padrão mantém um único padrão; funil padrão não pode ser desativado.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select public.set_default_pipeline((select v from _op where k = 'parceiros'));
select public._test_as_db();
select is((select count(*)::int from pipelines where is_default and tenant_id = (select v from _ids where k = 'ta')), 1,
  'definir novo padrão mantém um único funil padrão');
select is((select name from pipelines where is_default and tenant_id = (select v from _ids where k = 'ta')), 'Parceiros',
  'funil Parceiros passa a ser o padrão');

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$ update pipelines set status = 'inactive' where id = (select v from _op where k = 'parceiros') $$,
  'P0001', null, 'funil padrão não pode ser desativado');
select public._test_as_db();

-- Volta o padrão ao funil original para os cenários seguintes.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select public.set_default_pipeline((select p.id from pipelines p where p.tenant_id = (select v from _ids where k = 'ta') and p.name = 'Funil padrão'));
select public._test_as_db();

-- ------------------------------------------------------- oportunidades: criação
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
insert into opportunities (tenant_id, title, pipeline_id, stage_id, value, company_id)
  select i.v, 'Projeto Secreto Alpha', p.id, (select v from _st where k = 'qualif'), 1500.50,
         (select c.id from companies c where c.trade_name = 'Vera Co')
  from _ids i, pipelines p where i.k = 'ta' and p.is_default and p.tenant_id = i.v;
select public._test_as_db();
insert into _op select 'vera1', id from opportunities where title = 'Projeto Secreto Alpha';

select is((select owner_user_id from opportunities where title = 'Projeto Secreto Alpha'),
  '00000000-0000-0000-0000-00000000a003'::uuid, 'responsável padrão é quem cadastrou a oportunidade');
select is((select probability from opportunities where title = 'Projeto Secreto Alpha'), 10,
  'probabilidade padrão segue a etapa inicial');
select is((select count(*)::int from opportunity_stage_history where opportunity_id = (select v from _op where k='vera1')), 1,
  'criação registra o histórico da etapa inicial');

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ insert into opportunities (tenant_id, title, pipeline_id, stage_id, company_id)
     values ((select v from _ids where k = 'ta'), 'Sem acesso', (select v from _op where k = 'pipe_a'),
             (select v from _st where k = 'qualif'), (select v from _op where k = 'co_gestor')) $$,
  'P0001', null, 'vendedor não vincula empresa de outro responsável');
select throws_ok(
  $$ insert into opportunities (tenant_id, title, pipeline_id, stage_id, contact_id)
     values ((select v from _ids where k = 'ta'), 'Contato alheio', (select v from _op where k = 'pipe_a'),
             (select v from _st where k = 'qualif'), (select v from _op where k = 'ct_gestor')) $$,
  'P0001', null, 'vendedor não vincula contato de outro responsável');
select throws_ok(
  $$ insert into opportunities (tenant_id, title, pipeline_id, stage_id)
     select i.v, 'Etapa de outro funil', p.id, (select v from _st where k='parc_inicial')
     from _ids i, pipelines p where i.k = 'ta' and p.is_default and p.tenant_id = i.v $$,
  '23503', null, 'etapa de outro funil é recusada pela chave composta');
select throws_ok(
  $$ insert into opportunities (tenant_id, title, pipeline_id, stage_id, value)
     select i.v, 'Valor negativo', p.id, (select v from _st where k='qualif'), -1
     from _ids i, pipelines p where i.k = 'ta' and p.is_default and p.tenant_id = i.v $$,
  '23514', null, 'valor negativo é recusado');
select throws_ok(
  $$ insert into opportunities (tenant_id, title, pipeline_id, stage_id, outcome)
     values ((select v from _ids where k = 'ta'), 'Já ganha', (select v from _op where k = 'pipe_a'),
             (select v from _st where k = 'qualif'), 'won') $$,
  '42501', null, 'cliente não informa o resultado na criação (coluna fora do grant)');
select public._test_as_db();

-- ------------------------------------------------------ etapas e probabilidade
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
update opportunities set stage_id = (select v from _st where k = 'prop') where id = (select v from _op where k = 'vera1');
select public._test_as_db();
select is((select probability from opportunities where id = (select v from _op where k='vera1')), 40,
  'mudar de etapa atualiza a probabilidade para a da nova etapa');
select is((select count(*)::int from opportunity_stage_history where opportunity_id = (select v from _op where k='vera1')
            and from_stage_id = (select v from _st where k='qualif') and to_stage_id = (select v from _st where k='prop')), 1,
  'mudança de etapa gera histórico com origem e destino');

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
update opportunities set stage_id = (select v from _st where k = 'neg'), probability = 55
  where id = (select v from _op where k = 'vera1');
select public._test_as_db();
select is((select probability from opportunities where id = (select v from _op where k='vera1')), 55,
  'probabilidade informada manualmente é preservada ao mudar de etapa');

-- Etapa inativa não recebe oportunidades.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
update pipeline_stages set status = 'inactive' where id = (select v from _st where k = 'fech');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ update opportunities set stage_id = (select v from _st where k='fech') where id = (select v from _op where k='vera1') $$,
  'P0001', null, 'não é possível mover para etapa inativa');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
update pipeline_stages set status = 'active' where id = (select v from _st where k = 'fech');
select public._test_as_db();

-- Movimento de outro funil é recusado (chave composta).
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ update opportunities set stage_id = (select v from _st where k='parc_inicial') where id = (select v from _op where k='vera1') $$,
  '23503', null, 'mover oportunidade para etapa de outro funil é recusado');
select throws_ok(
  $$ update opportunities set pipeline_id = (select v from _op where k='parceiros') where id = (select v from _op where k='vera1') $$,
  '42501', null, 'cliente não troca o funil de uma oportunidade');
select public._test_as_db();

-- ------------------------------------------------------ resultado: ganho/perdido
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
update opportunities set outcome = 'won' where id = (select v from _op where k = 'vera1');
select public._test_as_db();
select is((select probability from opportunities where id = (select v from _op where k='vera1')), 100,
  'ganho define probabilidade 100');
select isnt((select won_at from opportunities where id = (select v from _op where k='vera1')), null,
  'ganho registra a data de ganho');
select is((select count(*)::int from opportunity_stage_history where opportunity_id = (select v from _op where k='vera1')
            and to_outcome = 'won'), 1, 'ganho entra no histórico');

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
update opportunities set outcome = 'open' where id = (select v from _op where k = 'vera1');
select public._test_as_db();
select is((select won_at from opportunities where id = (select v from _op where k='vera1')), null,
  'reabrir limpa a data de ganho');
select is((select probability from opportunities where id = (select v from _op where k='vera1')), 70,
  'reabrir restaura a probabilidade da etapa atual');

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ update opportunities set outcome = 'lost' where id = (select v from _op where k = 'vera1') $$,
  '23514', null, 'perda exige motivo');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
update opportunities set outcome = 'lost', lost_reason = 'preco', lost_note = 'Cliente achou caro'
  where id = (select v from _op where k = 'vera1');
select public._test_as_db();
select is((select lost_reason from opportunities where id = (select v from _op where k='vera1')), 'preco',
  'perda registra o motivo');
select is((select probability from opportunities where id = (select v from _op where k='vera1')), 0,
  'perda define probabilidade 0');

-- Cliente não grava datas de fechamento diretamente.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ update opportunities set won_at = now() where id = (select v from _op where k = 'vera1') $$,
  '42501', null, 'cliente não altera a data de ganho diretamente');
select public._test_as_db();

-- ------------------------------------------------------------ escopo e acesso
-- Gestor cria oportunidade própria; vendedor não a enxerga (own), gestor vê a da equipe.
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
insert into opportunities (tenant_id, title, pipeline_id, stage_id, company_id)
  select i.v, 'Oportunidade do Gestor', p.id, (select v from _st where k='qualif'),
         (select c.id from companies c where c.trade_name = 'Gestor Co')
  from _ids i, pipelines p where i.k = 'ta' and p.is_default and p.tenant_id = i.v;
select public._test_as_db();
insert into _op select 'gestor1', id from opportunities where title = 'Oportunidade do Gestor';

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from opportunities where title = 'Oportunidade do Gestor'), 0,
  'vendedor não vê oportunidade de outro responsável (escopo próprio)');
select is((select count(*)::int from opportunities), 1, 'vendedor vê somente a própria oportunidade');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select is((select count(*)::int from opportunities), 2, 'gestor vê as oportunidades da equipe');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a004');
select is((select count(*)::int from opportunities), 2, 'leitura vê todas as oportunidades da conta');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
update opportunities set value = 99999 where id = (select v from _op where k = 'gestor1');
select public._test_as_db();
select is((select value from opportunities where id = (select v from _op where k='gestor1')), 0.00::numeric,
  'vendedor não altera oportunidade de outro responsável (linha não atualizada)');

-- Vendedor não vincula oportunidade a responsável de outro escopo (RLS do novo responsável).
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ update opportunities set owner_user_id = '00000000-0000-0000-0000-00000000a002' where id = (select v from _op where k = 'vera1') $$,
  '42501', null, 'vendedor não transfere oportunidade para responsável fora do seu escopo');
select public._test_as_db();

-- Isolamento entre tenants.
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select is((select count(*)::int from opportunities where tenant_id = (select v from _ids where k = 'ta')), 0,
  'administrador de B não vê oportunidades de A');
select is((select count(*)::int from pipelines where tenant_id = (select v from _ids where k = 'ta')), 0,
  'administrador de B não vê funis de A');
select throws_ok(
  $$ insert into opportunities (tenant_id, title, pipeline_id, stage_id)
     values ((select v from _ids where k = 'ta'), 'Invasão B->A', (select v from _op where k = 'pipe_a'),
             (select v from _st where k = 'qualif')) $$,
  '42501', null, 'administrador de B não cria oportunidade em A');
select throws_ok(
  $$ insert into opportunities (tenant_id, title, pipeline_id, stage_id, company_id)
     values ((select v from _ids where k = 'tb'), 'Empresa de A', (select v from _op where k = 'pipe_b'),
             (select v from _st where k = 'b_qualif'), (select v from _op where k = 'co_vera')) $$,
  'P0001', null, 'oportunidade de B não vincula empresa de A');
select public._test_as_db();

-- ------------------------------------------------------ desativação e exclusão
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$ update opportunities set status = 'inactive' where id = (select v from _op where k = 'vera1') $$,
  '42501', null, 'vendedor não desativa oportunidade');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a002');
update opportunities set status = 'inactive' where id = (select v from _op where k = 'gestor1');
select public._test_as_db();
select is((select status from opportunities where id = (select v from _op where k='gestor1')), 'inactive',
  'gestor desativa oportunidade da equipe (exclusão lógica)');

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$ delete from opportunities where id = (select v from _op where k = 'vera1') $$,
  '42501', null, 'exclusão física de oportunidade é bloqueada');
select public._test_as_db();
select is((select count(*)::int from opportunities where id = (select v from _op where k='vera1')), 1,
  'oportunidade continua existente após tentativa de exclusão');

-- ------------------------------------------------------------ histórico
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$ update opportunity_stage_history set to_outcome = 'lost' where opportunity_id = (select v from _op where k='vera1') $$,
  '42501', null, 'histórico de etapa não é alterado');
select throws_ok(
  $$ delete from opportunity_stage_history where opportunity_id = (select v from _op where k='vera1') $$,
  '42501', null, 'histórico de etapa não é excluído');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select isnt((select count(*)::int from opportunity_stage_history where opportunity_id = (select v from _op where k='vera1')), 0,
  'responsável vê o histórico da própria oportunidade');
select is((select count(*)::int from opportunity_stage_history where opportunity_id = (select v from _op where k='gestor1')), 0,
  'vendedor não vê histórico de oportunidade de outro responsável');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select is((select count(*)::int from opportunity_stage_history where tenant_id = (select v from _ids where k='ta')), 0,
  'histórico não atravessa tenants');
select public._test_as_db();

-- ------------------------------------------------------------ auditoria
select is((select count(*)::int from audit_logs where action = 'opportunities.created' and entity_id = (select v::text from _op where k='vera1')), 1,
  'criação de oportunidade é auditada');
select is((select count(*)::int from audit_logs where action = 'opportunities.won' and entity_id = (select v::text from _op where k='vera1')), 1,
  'ganho é auditado com ação própria');
select is((select count(*)::int from audit_logs where action = 'opportunities.lost' and entity_id = (select v::text from _op where k='vera1')), 1,
  'perda é auditada com ação própria');
select is((select count(*)::int from audit_logs where action = 'opportunities.deactivated' and entity_id = (select v::text from _op where k='gestor1')), 1,
  'desativação é auditada');
select is((select count(*)::int from audit_logs where action = 'opportunities.stage_changed' and entity_id = (select v::text from _op where k='vera1')), 2,
  'mudanças de etapa são auditadas');
select is((select count(*)::int from audit_logs where entity_id in (select v::text from _op where k in ('vera1','gestor1'))
           and (metadata::text ilike '%Secreto%' or metadata::text ilike '%Cliente achou caro%' or metadata::text ilike '%1500%' or metadata::text ilike '%99999%')), 0,
  'auditoria de oportunidades não guarda título, observações ou valores');

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select isnt((select count(*)::int from audit_logs where entity = 'opportunities'
             and entity_id = (select v::text from _op where k='vera1')), 0,
  'responsável vê a trilha da própria oportunidade');
select is((select count(*)::int from audit_logs where entity = 'opportunities'
             and entity_id = (select v::text from _op where k='gestor1')), 0,
  'vendedor não vê a trilha de oportunidade de outro responsável');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from audit_logs where action = 'pipelines.created'), 0,
  'vendedor não lê trilha de configuração de funis');
select public._test_as_db();

-- -------------------------------------------------- funil de conta nova
select public._test_as_user('00000000-0000-0000-0000-00000000c001');
select public.create_tenant('Empresa C', 'empresa-c');
select public._test_as_db();
select is((select count(*)::int from pipelines p join tenants t on t.id = p.tenant_id
           where t.slug = 'empresa-c' and p.is_default), 1, 'conta nova recebe o funil padrão automaticamente');

select * from finish();
rollback;
