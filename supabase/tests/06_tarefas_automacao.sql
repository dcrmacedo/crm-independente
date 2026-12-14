-- =============================================================================
-- pgTAP — Etapa 06 (tarefas e automações): tarefas, escopos por papel, validação de fluxos,
-- motor (gatilho → condições → ações), idempotência, profundidade, isolamento de falha,
-- simulação, duplicação, auditoria sem valores e execuções.
-- Dois tenants (A e B); papéis: admin, gestor (equipe), vendedor, suporte (equipe), leitura.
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
create temp table _txt (k text primary key, v text);
grant all on _ids, _txt to anon, authenticated;

select plan(108);

-- ---------------------------------------------------------------- fixtures ---
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000a001', 'admin.a@exemplo.com',   now()),
  ('00000000-0000-0000-0000-00000000a002', 'gestor.a@exemplo.com',  now()),
  ('00000000-0000-0000-0000-00000000a003', 'vend.a@exemplo.com',    now()),
  ('00000000-0000-0000-0000-00000000a004', 'leit.a@exemplo.com',    now()),
  ('00000000-0000-0000-0000-00000000a005', 'suporte.a@exemplo.com', now()),
  ('00000000-0000-0000-0000-00000000b001', 'admin.b@exemplo.com',   now());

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
insert into memberships (tenant_id, user_id, role_key) select v, '00000000-0000-0000-0000-00000000a005', 'suporte'  from _ids where k = 'ta';

insert into teams (id, tenant_id, name) select '00000000-0000-0000-0000-0000000000e1', v, 'Comercial' from _ids where k = 'ta';
insert into team_members (team_id, tenant_id, user_id) select '00000000-0000-0000-0000-0000000000e1', v, '00000000-0000-0000-0000-00000000a002' from _ids where k = 'ta';
insert into team_members (team_id, tenant_id, user_id) select '00000000-0000-0000-0000-0000000000e1', v, '00000000-0000-0000-0000-00000000a003' from _ids where k = 'ta';
insert into team_members (team_id, tenant_id, user_id) select '00000000-0000-0000-0000-0000000000e1', v, '00000000-0000-0000-0000-00000000a005' from _ids where k = 'ta';

insert into companies (tenant_id, legal_name, trade_name, owner_user_id)
  select v, 'Empresa do Gestor SA', 'Gestor Co', '00000000-0000-0000-0000-00000000a002' from _ids where k = 'ta';
insert into companies (tenant_id, legal_name, trade_name, owner_user_id)
  select v, 'Empresa Beta SA', 'Beta Co', '00000000-0000-0000-0000-00000000b001' from _ids where k = 'tb';

insert into _ids select 'comp_g', c.id from companies c where c.trade_name = 'Gestor Co';

-- Funil padrão criado pelo tenant: guarda funil e duas etapas da conta A.
insert into _ids select 'pipe_a', p.id from pipelines p where p.tenant_id = (select v from _ids where k = 'ta') and p.is_default;
insert into _ids select 'st1', s.id from pipeline_stages s
  where s.tenant_id = (select v from _ids where k = 'ta') and s.pipeline_id = (select v from _ids where k = 'pipe_a')
  order by s.position limit 1;
insert into _ids select 'st2', s.id from pipeline_stages s
  where s.tenant_id = (select v from _ids where k = 'ta') and s.pipeline_id = (select v from _ids where k = 'pipe_a')
  order by s.position offset 1 limit 1;
insert into _ids select 'pipe_b', p.id from pipelines p where p.tenant_id = (select v from _ids where k = 'tb') and p.is_default;
insert into _ids select 'st_b', s.id from pipeline_stages s
  where s.tenant_id = (select v from _ids where k = 'tb') and s.pipeline_id = (select v from _ids where k = 'pipe_b')
  order by s.position limit 1;

-- Oportunidades: criadas no contexto do responsável (o banco exige sessão de membro ativo).
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
insert into opportunities (tenant_id, title, pipeline_id, stage_id, value)
  select ta.v, 'Oportunidade do Gestor', (select v from _ids where k = 'pipe_a'), (select v from _ids where k = 'st1'), 5000
  from _ids ta where ta.k = 'ta';
select public._test_as_db();
insert into _ids select 'opp_g', o.id from opportunities o where o.title = 'Oportunidade do Gestor';

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
insert into opportunities (tenant_id, title, pipeline_id, stage_id, value)
  select ta.v, 'Oportunidade da Vendedora', (select v from _ids where k = 'pipe_a'), (select v from _ids where k = 'st1'), 800
  from _ids ta where ta.k = 'ta';
select public._test_as_db();
insert into _ids select 'opp_v', o.id from opportunities o where o.title = 'Oportunidade da Vendedora';

-- Tarefas e chamados de partida (criados pelos responsáveis).
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
insert into tasks (tenant_id, title, task_type, priority, due_at)
  select ta.v, 'Ligar para o cliente do gestor', 'ligacao', 'alta', now() + interval '2 days'
  from _ids ta where ta.k = 'ta';
select public._test_as_db();
insert into _ids select 'task_g', t.id from tasks t where t.title = 'Ligar para o cliente do gestor';

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
insert into tasks (tenant_id, title, task_type, priority, due_at)
  select ta.v, 'Retorno da vendedora', 'retorno', 'media', now() + interval '1 day'
  from _ids ta where ta.k = 'ta';
select public._test_as_db();
insert into _ids select 'task_v', t.id from tasks t where t.title = 'Retorno da vendedora';

-- Fluxos (criados pelo administrador, que tem automation.configure).
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
insert into automation_flows (tenant_id, name, trigger_type, conditions, actions)
  select ta.v, 'Proposta ao avançar etapa', 'opportunity_stage_changed',
         jsonb_build_array(jsonb_build_object('field', 'stage_id', 'op', 'eq', 'value', (select v::text from _ids where k = 'st2'))),
         jsonb_build_array(jsonb_build_object('type', 'create_task', 'title', 'Preparar proposta', 'task_type', 'proposta', 'priority', 'alta', 'due_in_hours', 24))
  from _ids ta where ta.k = 'ta';
insert into _ids select 'flow1', f.id from automation_flows f where f.name = 'Proposta ao avançar etapa';
insert into automation_flows (tenant_id, name, trigger_type, conditions, actions)
  select ta.v, 'Chamado urgente vira tarefa', 'ticket_created',
         jsonb_build_array(jsonb_build_object('field', 'priority', 'op', 'eq', 'value', 'urgente')),
         jsonb_build_array(
           jsonb_build_object('type', 'create_task', 'title', 'Atender chamado urgente', 'priority', 'urgente', 'due_in_hours', 2),
           jsonb_build_object('type', 'set_ticket_priority', 'priority', 'alta'))
  from _ids ta where ta.k = 'ta';
insert into _ids select 'flow2', f.id from automation_flows f where f.name = 'Chamado urgente vira tarefa';
insert into automation_flows (tenant_id, name, trigger_type, conditions, actions)
  select ta.v, 'Ganho gera implantação', 'opportunity_won', '[]'::jsonb,
         jsonb_build_array(
           jsonb_build_object('type', 'create_task', 'title', 'Implantação do cliente', 'task_type', 'personalizada'),
           jsonb_build_object('type', 'set_owner', 'user_id', '00000000-0000-0000-0000-00000000a005'))
  from _ids ta where ta.k = 'ta';
insert into _ids select 'flow3', f.id from automation_flows f where f.name = 'Ganho gera implantação';
insert into automation_flows (tenant_id, name, trigger_type, conditions, actions)
  select ta.v, 'Acompanhar após conclusão', 'task_completed', '[]'::jsonb,
         jsonb_build_array(jsonb_build_object('type', 'create_task', 'title', 'Acompanhar após conclusão', 'due_in_hours', 48))
  from _ids ta where ta.k = 'ta';
insert into _ids select 'flow4', f.id from automation_flows f where f.name = 'Acompanhar após conclusão';
select public._test_as_db();

update automation_flows set flow_status = 'ativo' where id in (select v from _ids where k in ('flow1', 'flow2', 'flow4'));

-- ============================================================ esquema e grants ==
select ok((select relrowsecurity from pg_class where oid = 'public.tasks'::regclass), 'tasks tem RLS habilitada');
select ok((select relrowsecurity from pg_class where oid = 'public.automation_flows'::regclass), 'automation_flows tem RLS habilitada');
select ok((select relrowsecurity from pg_class where oid = 'public.automation_executions'::regclass), 'automation_executions tem RLS habilitada');
select ok(not has_table_privilege('authenticated', 'public.tasks', 'DELETE'), 'cliente não tem DELETE físico em tarefas');
select ok(not has_table_privilege('authenticated', 'public.automation_flows', 'DELETE'), 'cliente não tem DELETE físico em fluxos');
select throws_ok(
  $$insert into tasks (tenant_id, title, due_at, reminder_at)
    select id, 'Lembrete invertido', now(), now() + interval '1 day' from tenants where slug = 'empresa-a'$$,
  '23514', null, 'lembrete posterior ao prazo é recusado pelo banco');
select throws_ok(
  $$insert into tasks (tenant_id, title, state)
    select id, 'Concluída sem data', 'concluida' from tenants where slug = 'empresa-a'$$,
  'P0001', null, 'tarefa nova não nasce concluída');
select throws_ok(
  $$insert into tasks (tenant_id, title, task_type)
    select id, 'Tipo inválido', 'almoco' from tenants where slug = 'empresa-a'$$,
  '23514', null, 'tipo de tarefa fora da lista é recusado');
select throws_ok(
  $$insert into tasks (tenant_id, title, company_id)
    select t.id, 'Empresa de outra conta', c.id from tenants t, companies c where t.slug = 'empresa-a' and c.trade_name = 'Beta Co'$$,
  'P0001', null, 'tarefa não aponta para empresa de outra conta');

-- ============================================================ tarefas: escopos ==
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from tasks where title = 'Retorno da vendedora'), 1, 'vendedor vê a própria tarefa');
select is((select count(*)::int from tasks where title = 'Ligar para o cliente do gestor'), 0, 'vendedor não vê tarefa do gestor (escopo próprio)');
select throws_ok(
  $$insert into tasks (tenant_id, title, owner_user_id) select v, 'Tarefa para o gestor', '00000000-0000-0000-0000-00000000a002' from _ids where k = 'ta'$$,
  '42501', null, 'vendedor não cria tarefa para outro responsável');
select lives_ok(
  $$insert into tasks (tenant_id, title) select v, 'Tarefa própria da vendedora' from _ids where k = 'ta'$$,
  'vendedor cria tarefa própria (responsável padrão é ele)');
select throws_ok(
  $$update tasks set owner_user_id = '00000000-0000-0000-0000-00000000a002' where id = (select v from _ids where k = 'task_v')$$,
  '42501', null, 'vendedor não transfere tarefa para outro responsável');
select lives_ok(
  $$update tasks set state = 'concluida' where id = (select v from _ids where k = 'task_v')$$,
  'vendedor conclui a própria tarefa');
select ok((select completed_at is not null from tasks where id = (select v from _ids where k = 'task_v')), 'conclusão grava completed_at');
select lives_ok(
  $$update tasks set state = 'pendente' where id = (select v from _ids where k = 'task_v')$$,
  'vendedor reabre a tarefa');
select ok((select completed_at is null from tasks where id = (select v from _ids where k = 'task_v')), 'reabrir limpa completed_at');
select throws_ok(
  $$update tasks set status = 'inactive' where id = (select v from _ids where k = 'task_v')$$,
  '42501', null, 'vendedor não desativa tarefa (sem permissão delete)');
select throws_ok(
  $$delete from tasks where id = (select v from _ids where k = 'task_v')$$,
  '42501', null, 'DELETE físico de tarefa é recusado ao cliente');
select throws_ok(
  $$insert into tasks (tenant_id, title, origin) select v, 'Origem forjada', 'automacao' from _ids where k = 'ta'$$,
  '42501', null, 'cliente não grava origem automática (coluna não concedida)');
select throws_ok(
  $$update tasks set origin = 'automacao' where id = (select v from _ids where k = 'task_v')$$,
  '42501', null, 'origem não pode ser alterada pelo cliente');
select throws_ok(
  $$insert into tasks (tenant_id, title, opportunity_id) select v, 'Vincula oportunidade do gestor', (select v from _ids where k = 'opp_g') from _ids where k = 'ta'$$,
  'P0001', null, 'vendedor não vincula oportunidade que não vê');
select lives_ok(
  $$insert into tasks (tenant_id, title, opportunity_id) select v, 'Vincula a própria oportunidade', (select v from _ids where k = 'opp_v') from _ids where k = 'ta'$$,
  'vendedor vincula a própria oportunidade');
select throws_ok(
  $$insert into tasks (tenant_id, title, company_id) select v, 'Vincula empresa do gestor', (select v from _ids where k = 'comp_g') from _ids where k = 'ta'$$,
  'P0001', null, 'vendedor não vincula empresa que não vê');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select ok((select count(*)::int from tasks where title = 'Retorno da vendedora') = 1, 'gestor vê tarefa da equipe');
select lives_ok(
  $$update tasks set status = 'inactive' where id = (select v from _ids where k = 'task_v')$$,
  'gestor desativa tarefa da equipe');
select lives_ok(
  $$update tasks set status = 'active' where id = (select v from _ids where k = 'task_v')$$,
  'gestor reativa tarefa da equipe');
select lives_ok(
  $$update tasks set state = 'cancelada' where id = (select v from _ids where k = 'task_g')$$,
  'gestor cancela a própria tarefa');
select ok((select completed_at is null from tasks where id = (select v from _ids where k = 'task_g')), 'cancelada não tem completed_at');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a004');
select ok((select count(*)::int from tasks where tenant_id = (select v from _ids where k = 'ta')) >= 3, 'leitura vê tarefas da conta (escopo tenant)');
select throws_ok(
  $$insert into tasks (tenant_id, title) select v, 'Leitura cria' from _ids where k = 'ta'$$,
  '42501', null, 'leitura não cria tarefa');
select lives_ok(
  $$update tasks set title = 'Leitura edita' where id = (select v from _ids where k = 'task_g')$$,
  'update de leitura não lança erro (RLS filtra a linha)');
select is((select title from tasks where id = (select v from _ids where k = 'task_g')), 'Ligar para o cliente do gestor',
  'leitura não altera o título da tarefa');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a005');
select is((select count(*)::int from tasks where title = 'Ligar para o cliente do gestor'), 0, 'suporte (escopo próprio) não vê tarefa do gestor');
select lives_ok(
  $$insert into tasks (tenant_id, title) select v, 'Retorno do suporte' from _ids where k = 'ta'$$,
  'suporte cria a própria tarefa');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select is((select count(*)::int from tasks where tenant_id = (select v from _ids where k = 'ta')), 0, 'administrador de outra conta não lê tarefas da conta A');
select public._test_as_db();

-- ============================================================= auditoria ==
select ok(exists (select 1 from audit_logs where action = 'task.created' and entity = 'tasks'
                   and entity_id = (select v::text from _ids where k = 'task_g')), 'criação de tarefa é auditada');
select ok(exists (select 1 from audit_logs where action = 'task.completed' and entity = 'tasks'
                   and entity_id = (select v::text from _ids where k = 'task_v')), 'conclusão de tarefa é auditada');
select ok(not exists (select 1 from audit_logs where entity = 'tasks' and metadata::text like '%Retorno da vendedora%'),
  'auditoria de tarefa não grava o título');
select ok(not exists (select 1 from audit_logs where entity = 'tasks' and metadata::text like '%Ligar para o cliente%'),
  'auditoria de tarefa não grava título em atualizações');
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select ok(exists (select 1 from audit_logs where entity = 'tasks' and entity_id = (select v::text from _ids where k = 'task_v')),
  'vendedor vê a auditoria da própria tarefa');
select ok(not exists (select 1 from audit_logs where entity = 'tasks' and entity_id = (select v::text from _ids where k = 'task_g')),
  'vendedor não vê a auditoria de tarefa do gestor');
select public._test_as_db();

-- ============================================================ fluxos: validação ==
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select throws_ok(
  $$insert into automation_flows (tenant_id, name, trigger_type, actions)
    select v, 'Gestor cria fluxo', 'task_completed', '[{"type":"create_task","title":"x teste"}]' from _ids where k = 'ta'$$,
  '42501', null, 'gestor não cria fluxo (sem automation.configure)');
select is((select count(*)::int from automation_flows where tenant_id = (select v from _ids where k = 'ta')), 4,
  'gestor vê os fluxos da conta (escopo tenant, leitura)');
select lives_ok(
  $$update automation_flows set flow_status = 'pausado' where id = (select v from _ids where k = 'flow1')$$,
  'update de gestor em fluxo não lança erro (RLS filtra a linha)');
select public._test_as_db();
select is((select flow_status from automation_flows where id = (select v from _ids where k = 'flow1')), 'ativo',
  'gestor não altera o status do fluxo');

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from automation_flows), 0, 'vendedor não vê fluxos de automação');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select is((select count(*)::int from automation_flows where tenant_id = (select v from _ids where k = 'ta')), 0,
  'administrador de outra conta não vê fluxos da conta A');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$insert into automation_flows (tenant_id, name, trigger_type, conditions, actions)
    select v, 'Campo inválido', 'ticket_created', '[{"field":"stage_id","op":"eq","value":"x"}]',
           '[{"type":"create_task","title":"Tarefa válida"}]' from _ids where k = 'ta'$$,
  'P0001', null, 'condição com campo fora do gatilho é recusada');
select throws_ok(
  $$insert into automation_flows (tenant_id, name, trigger_type, conditions, actions)
    select v, 'Operador inválido', 'ticket_created', '[{"field":"priority","op":"like","value":"x"}]',
           '[{"type":"create_task","title":"Tarefa válida"}]' from _ids where k = 'ta'$$,
  'P0001', null, 'operador desconhecido é recusado');
select throws_ok(
  $$insert into automation_flows (tenant_id, name, trigger_type, conditions, actions)
    select v, 'Condição sem campo', 'ticket_created', '[{"op":"eq","value":"x"}]',
           '[{"type":"create_task","title":"Tarefa válida"}]' from _ids where k = 'ta'$$,
  'P0001', null, 'condição sem campo é recusada');
select throws_ok(
  $$insert into automation_flows (tenant_id, name, trigger_type, conditions, actions)
    select v, 'Comparação em texto', 'ticket_created', '[{"field":"priority","op":"gt","value":"5"}]',
           '[{"type":"create_task","title":"Tarefa válida"}]' from _ids where k = 'ta'$$,
  'P0001', null, 'comparação numérica só vale para campos numéricos');
select throws_ok(
  $$insert into automation_flows (tenant_id, name, trigger_type, actions)
    select v, 'Responsável em tarefa', 'task_completed', '[{"type":"set_owner","user_id":"00000000-0000-0000-0000-00000000a002"}]' from _ids where k = 'ta'$$,
  'P0001', null, 'ação de responsável não se aplica a gatilho de tarefa');
select throws_ok(
  $$insert into automation_flows (tenant_id, name, trigger_type, actions)
    select v, 'Prazo absurdo', 'task_completed', '[{"type":"create_task","title":"Tarefa válida","due_in_hours":9000}]' from _ids where k = 'ta'$$,
  'P0001', null, 'prazo acima de 8760 horas é recusado');
select throws_ok(
  $$insert into automation_flows (tenant_id, name, trigger_type, actions)
    select v, 'Tipo de ação livre', 'task_completed', '[{"type":"enviar_email","title":"x"}]' from _ids where k = 'ta'$$,
  'P0001', null, 'tipo de ação fora da lista é recusado');
select throws_ok(
  $$insert into automation_flows (tenant_id, name, trigger_type, actions)
    select v, 'Sem ações', 'task_completed', '[]' from _ids where k = 'ta'$$,
  '23514', null, 'fluxo sem ações é recusado pelo banco');
select throws_ok(
  $$insert into automation_flows (tenant_id, name, trigger_type, actions)
    select v, 'Responsável externo', 'opportunity_won', '[{"type":"set_owner","user_id":"00000000-0000-0000-0000-00000000b001"}]' from _ids where k = 'ta'$$,
  'P0001', null, 'responsável de outra conta é recusado');
select throws_ok(
  $$insert into automation_flows (tenant_id, name, trigger_type, actions, flow_status)
    select v, 'Nasce ativo', 'task_completed', '[{"type":"create_task","title":"Tarefa válida"}]', 'ativo' from _ids where k = 'ta'$$,
  '42501', null, 'cliente não cria fluxo já ativo (coluna não concedida)');
select lives_ok(
  $$update automation_flows set name = 'Proposta ao avançar etapa (revisada)' where id = (select v from _ids where k = 'flow1')$$,
  'administrador renomeia fluxo');
select is((select version from automation_flows where id = (select v from _ids where k = 'flow1')), 1, 'renomear não muda a versão');
insert into automation_flows (tenant_id, name, trigger_type, actions)
  select ta.v, 'Fluxo de versão', 'ticket_created', '[{"type":"create_task","title":"Versão um"}]' from _ids ta where ta.k = 'ta';
insert into _ids select 'flow_ver', f.id from automation_flows f where f.name = 'Fluxo de versão';
select lives_ok(
  $$update automation_flows set actions = '[{"type":"create_task","title":"Versão dois"}]' where id = (select v from _ids where k = 'flow_ver')$$,
  'administrador altera as ações do fluxo');
select is((select version from automation_flows where id = (select v from _ids where k = 'flow_ver')), 2, 'alterar ações sobe a versão');
select public._test_as_db();

-- Rascunho não executa.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
insert into automation_flows (tenant_id, name, trigger_type, actions)
  select v, 'Rascunho de ganho', 'opportunity_won', '[{"type":"create_task","title":"Rascunho não roda"}]' from _ids where k = 'ta';
select public._test_as_db();
insert into _ids select 'flow_draft', f.id from automation_flows f where f.name = 'Rascunho de ganho';
select is((select flow_status from automation_flows where id = (select v from _ids where k = 'flow_draft')), 'rascunho', 'fluxo novo começa em rascunho');

-- ============================================================= motor ==
-- Etapa avança para st2: fluxo 1 cria tarefa de proposta, com responsável e origem corretos.
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select lives_ok(
  $$update opportunities set stage_id = (select v from _ids where k = 'st2') where id = (select v from _ids where k = 'opp_g')$$,
  'gestor avança a oportunidade para a etapa 2');
select public._test_as_db();
insert into _ids select 'task_auto', t.id from tasks t where t.title = 'Preparar proposta' and t.origin = 'automacao';
select ok((select v from _ids where k = 'task_auto') is not null, 'avançar etapa cria tarefa automática');
select is((select owner_user_id from tasks where id = (select v from _ids where k = 'task_auto')),
  '00000000-0000-0000-0000-00000000a002'::uuid, 'tarefa automática fica com o responsável do registro');
select is((select priority from tasks where id = (select v from _ids where k = 'task_auto')), 'alta', 'tarefa automática usa a prioridade da ação');
select ok((select due_at > now() + interval '23 hours' and due_at < now() + interval '25 hours' from tasks where id = (select v from _ids where k = 'task_auto')), 'prazo da ação é aplicado');
select ok(exists (select 1 from automation_executions e where e.flow_id = (select v from _ids where k = 'flow1')
                    and e.record_id = (select v from _ids where k = 'opp_g') and e.status = 'succeeded'),
  'execução registrada como sucesso');
select is((select flow_version from automation_executions where flow_id = (select v from _ids where k = 'flow1')), 1,
  'execução guarda a versão usada');
select is((select count(*)::int from automation_executions where flow_id = (select v from _ids where k = 'flow1')), 1,
  'uma execução por evento');

-- Idempotência: repetir o mesmo evento não cria nova execução nem nova tarefa.
insert into _txt select 'ek', e.event_key from automation_executions e where e.flow_id = (select v from _ids where k = 'flow1');
select public.run_automations(
  (select v from _ids where k = 'ta'), 'opportunity_stage_changed', 'opportunities', (select v from _ids where k = 'opp_g'),
  jsonb_build_object('id', (select v from _ids where k = 'opp_g'), 'stage_id', (select v from _ids where k = 'st2')),
  (select v from _txt where k = 'ek'));
select is((select count(*)::int from automation_executions where flow_id = (select v from _ids where k = 'flow1')), 1,
  'evento repetido não gera nova execução (idempotência)');
select is((select count(*)::int from tasks where title = 'Preparar proposta'), 1, 'evento repetido não gera nova tarefa');

-- Condição não atendida: volta para st1 e não dispara.
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select lives_ok(
  $$update opportunities set stage_id = (select v from _ids where k = 'st1') where id = (select v from _ids where k = 'opp_g')$$,
  'gestor volta a oportunidade para a etapa 1');
select public._test_as_db();
select is((select count(*)::int from automation_executions where flow_id = (select v from _ids where k = 'flow1')), 1,
  'etapa que não atende à condição não dispara o fluxo');

-- Chamado urgente: cria tarefa e ajusta a prioridade do chamado.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
insert into tickets (tenant_id, subject, priority, company_id)
  select ta.v, 'Sistema parado para toda a equipe', 'urgente', (select v from _ids where k = 'comp_g')
  from _ids ta where ta.k = 'ta';
select public._test_as_db();
insert into _ids select 'tk_urg', t.id from tickets t where t.subject = 'Sistema parado para toda a equipe';
select ok(exists (select 1 from tasks where title = 'Atender chamado urgente' and origin = 'automacao'), 'chamado urgente cria tarefa automática');
select is((select priority from tickets where id = (select v from _ids where k = 'tk_urg')), 'alta', 'ação ajusta a prioridade do chamado');
select is((select priority from tasks where title = 'Atender chamado urgente'), 'urgente', 'tarefa do chamado usa prioridade urgente');
select ok(exists (select 1 from tasks where title = 'Atender chamado urgente' and ticket_id = (select v from _ids where k = 'tk_urg')),
  'tarefa automática fica vinculada ao chamado');

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
insert into tickets (tenant_id, subject, priority, company_id)
  select ta.v, 'Dúvida simples sobre relatório', 'baixa', (select v from _ids where k = 'comp_g')
  from _ids ta where ta.k = 'ta';
select public._test_as_db();
select is((select count(*)::int from tasks where title = 'Atender chamado urgente'), 1, 'chamado de prioridade baixa não dispara o fluxo');

-- Tarefa concluída dispara o fluxo 4 (sem loop: a tarefa criada fica pendente).
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select lives_ok(
  $$update tasks set state = 'concluida' where id = (select v from _ids where k = 'task_v')$$,
  'vendedor conclui tarefa e dispara o fluxo de conclusão');
select public._test_as_db();
select is((select count(*)::int from tasks where title = 'Acompanhar após conclusão'), 1, 'conclusão cria uma tarefa de acompanhamento, sem repetir');

-- Ganho: fluxo 3 com set_owner e create_task (ativado aqui; rascunho não executa).
update automation_flows set flow_status = 'ativo' where id = (select v from _ids where k = 'flow3');
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select lives_ok(
  $$update opportunities set outcome = 'won' where id = (select v from _ids where k = 'opp_g')$$,
  'gestor marca a oportunidade como ganha');
select public._test_as_db();
select ok(exists (select 1 from tasks where title = 'Implantação do cliente' and origin = 'automacao'), 'ganho cria tarefa de implantação');
select is((select owner_user_id from opportunities where id = (select v from _ids where k = 'opp_g')),
  '00000000-0000-0000-0000-00000000a005'::uuid, 'ganho transfere a oportunidade para o suporte');
select ok(exists (select 1 from automation_executions e join automation_flows f on f.id = e.flow_id
                  where f.name = 'Ganho gera implantação' and e.status = 'succeeded'),
  'ganho registra execução bem-sucedida');

-- Profundidade máxima: no nível 3 o motor registra o pulo e não executa ações.
select set_config('crm.automation_depth', '3', false);
select public.run_automations(
  (select v from _ids where k = 'ta'), 'task_completed', 'tasks', (select v from _ids where k = 'task_g'),
  jsonb_build_object('id', (select v from _ids where k = 'task_g'), 'priority', 'alta', 'owner_user_id', '00000000-0000-0000-0000-00000000a002'),
  'depth-test-' || gen_random_uuid()::text);
select set_config('crm.automation_depth', '0', false);
select ok(exists (select 1 from automation_executions where error_code = 'profundidade_maxima' and status = 'skipped'),
  'profundidade máxima é registrada como pulada');

-- Falha de ação não desfaz a alteração: create_task roda; set_owner falha (ação não se aplica a tarefas).
update automation_flows set flow_status = 'ativo' where id = (select v from _ids where k = 'flow3');
select public.run_automations(
  (select v from _ids where k = 'ta'), 'opportunity_won', 'tasks', (select v from _ids where k = 'task_g'),
  jsonb_build_object('id', (select v from _ids where k = 'task_g'), 'owner_user_id', '00000000-0000-0000-0000-00000000a002'),
  'failure-test-' || gen_random_uuid()::text);
select ok(exists (select 1 from automation_executions where status = 'failed' and error_code = 'P0001'),
  'ação que falha gera execução com status failed e código');
select ok(exists (select 1 from tasks where title = 'Implantação do cliente' and origin = 'automacao' and created_at > now() - interval '1 minute'),
  'ação anterior à falha continua gravada');

-- ============================================================= simulação ==
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select is((select (public.simulate_automation_flow((select v from _ids where k = 'flow1'),
                   jsonb_build_object('stage_id', (select v::text from _ids where k = 'st2')))->>'matched')::boolean),
  true, 'simulação diz que a condição é atendida');
select is((select jsonb_array_length(public.simulate_automation_flow((select v from _ids where k = 'flow1'),
                   jsonb_build_object('stage_id', (select v::text from _ids where k = 'st2')))->'planned_actions')),
  1, 'simulação lista as ações que seriam executadas');
select is((select (public.simulate_automation_flow((select v from _ids where k = 'flow1'),
                   jsonb_build_object('stage_id', (select v::text from _ids where k = 'st1')))->>'matched')::boolean),
  false, 'simulação diz que a condição não é atendida');
select is((select count(*)::int from tasks where title = 'Preparar proposta'), 1, 'simulação não grava nada');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$select public.simulate_automation_flow((select v from _ids where k = 'flow1'), '{}'::jsonb)$$,
  'P0001', null, 'vendedor não simula fluxo (sem automation.view)');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select throws_ok(
  $$select public.simulate_automation_flow((select v from _ids where k = 'flow1'), '{}'::jsonb)$$,
  'P0001', null, 'administrador de outra conta não simula fluxo da conta A');
select public._test_as_db();

-- Duplicação.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select lives_ok(
  $$select public.duplicate_automation_flow((select v from _ids where k = 'flow2'))$$,
  'administrador duplica um fluxo');
select is((select count(*)::int from automation_flows where name like 'Chamado urgente vira tarefa (cópia %' and flow_status = 'rascunho'),
  1, 'cópia nasce em rascunho com nome próprio');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select throws_ok(
  $$select public.duplicate_automation_flow((select v from _ids where k = 'flow2'))$$,
  '42501', null, 'gestor não duplica fluxo');
select public._test_as_db();

-- Execuções: visibilidade e escrita.
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select ok((select count(*)::int from automation_executions where tenant_id = (select v from _ids where k = 'ta')) >= 1,
  'gestor vê execuções da conta (escopo tenant)');
select throws_ok(
  $$insert into automation_executions (tenant_id, flow_id, flow_version, trigger_type, event_key, record_table, record_id, status)
    select v, (select v from _ids where k = 'flow1'), 1, 'opportunity_won', 'forjado', 'tasks', gen_random_uuid(), 'succeeded' from _ids where k = 'ta'$$,
  '42501', null, 'cliente não grava execução forjada');
select throws_ok(
  $$update automation_executions set status = 'skipped'$$,
  '42501', null, 'cliente não altera execuções');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from automation_executions), 0, 'vendedor não vê execuções de automação');
select public._test_as_db();

-- Auditoria de fluxo: nomes e ações, sem valores de condição.
select ok(exists (select 1 from audit_logs where action = 'automation.flow_created'), 'criação de fluxo é auditada');
select ok(exists (select 1 from audit_logs where action = 'automation.flow_status_changed'), 'mudança de status do fluxo é auditada');
select ok(exists (select 1 from audit_logs where action = 'automation.flow_updated' and metadata::text like '%actions%'),
  'edição de fluxo registra só o nome do campo');
select ok(not exists (select 1 from audit_logs where entity = 'automation_flows' and metadata::text like '%Preparar proposta%'),
  'auditoria de fluxo não grava títulos de ação');
select ok(not exists (select 1 from audit_logs where entity = 'automation_flows' and metadata::text like '%' || (select v::text from _ids where k = 'st2') || '%'),
  'auditoria de fluxo não grava valores de condição');

select * from finish();
rollback;
