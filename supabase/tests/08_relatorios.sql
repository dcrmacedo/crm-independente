-- =============================================================================
-- pgTAP — Etapa 08 (relatórios e dashboard): funções de agregação (SECURITY INVOKER), permissões por
-- módulo e escopo (admin tenant, gestor team, vendedor own, suporte/marketing/leitura sem módulo),
-- isolamento entre tenants (A e B), validação de parâmetros, período, exportação auditada sem valores
-- e ausência de execução para anon. Dois tenants; sete usuários (admin, gestor, vendedor, leitura,
-- suporte, marketing em A; admin em B).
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

select plan(88);

-- ---------------------------------------------------------------- fixtures ---
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000a001', 'admin.a@exemplo.com',    now()),
  ('00000000-0000-0000-0000-00000000a002', 'gestor.a@exemplo.com',   now()),
  ('00000000-0000-0000-0000-00000000a003', 'vend.a@exemplo.com',     now()),
  ('00000000-0000-0000-0000-00000000a004', 'leit.a@exemplo.com',     now()),
  ('00000000-0000-0000-0000-00000000a005', 'suporte.a@exemplo.com',  now()),
  ('00000000-0000-0000-0000-00000000a006', 'mkt.a@exemplo.com',      now()),
  ('00000000-0000-0000-0000-00000000b001', 'admin.b@exemplo.com',    now());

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
insert into memberships (tenant_id, user_id, role_key) select v, '00000000-0000-0000-0000-00000000a006', 'marketing' from _ids where k = 'ta';

-- Equipe A: gestor a002 e vendedor a003 (escopo team do gestor cobre a003, não a001).
insert into teams (tenant_id, name) select v, 'Comercial A' from _ids where k = 'ta';
insert into team_members (team_id, tenant_id, user_id)
select t.id, t.tenant_id, u.id
from teams t
cross join (values ('00000000-0000-0000-0000-00000000a002'::uuid), ('00000000-0000-0000-0000-00000000a003'::uuid)) as u(id)
where t.tenant_id = (select v from _ids where k = 'ta') and t.name = 'Comercial A';

insert into _ids select 'pipe_a', id from pipelines where tenant_id = (select v from _ids where k = 'ta') and is_default;
insert into _ids select 'st1', id from pipeline_stages where tenant_id = (select v from _ids where k = 'ta') and position = 0;
insert into _ids select 'st2', id from pipeline_stages where tenant_id = (select v from _ids where k = 'ta') and position = 1;
insert into _ids select 'pipe_b', id from pipelines where tenant_id = (select v from _ids where k = 'tb') and is_default;
insert into _ids select 'st_b', id from pipeline_stages where tenant_id = (select v from _ids where k = 'tb') and position = 0;
insert into whatsapp_accounts (tenant_id, provider, label, phone_number_id)
select v, 'provedor_teste', 'Linha A', 'pnid-rel-a' from _ids where k = 'ta';
insert into _ids select 'acc_a', id from whatsapp_accounts where phone_number_id = 'pnid-rel-a';

-- Carga de fixtures com triggers de usuário desligados: o gatilho de oportunidades fixa won_at/lost_at em now(),
-- e o cenário precisa de datas históricas. As leituras dos testes continuam sob RLS, com triggers ativos.
set session_replication_role = replica;

-- Oportunidades de A (dados inseridos como superusuário; o RLS é exercitado nas leituras).
insert into opportunities (tenant_id, title, pipeline_id, stage_id, value, probability, outcome, owner_user_id, created_at, won_at, lost_at, lost_reason)
values
  ((select v from _ids where k='ta'), 'Aberta vendedora', (select v from _ids where k='pipe_a'), (select v from _ids where k='st1'),
    1000, 50, 'open', '00000000-0000-0000-0000-00000000a003', now() - interval '5 days', null, null, null),
  ((select v from _ids where k='ta'), 'Ganha vendedora', (select v from _ids where k='pipe_a'), (select v from _ids where k='st2'),
    2000, 100, 'won', '00000000-0000-0000-0000-00000000a003', now() - interval '10 days', now() - interval '2 days', null, null),
  ((select v from _ids where k='ta'), 'Perdida antiga', (select v from _ids where k='pipe_a'), (select v from _ids where k='st1'),
    500, 0, 'lost', '00000000-0000-0000-0000-00000000a003', now() - interval '70 days', null, now() - interval '60 days', 'preco'),
  ((select v from _ids where k='ta'), 'Aberta admin', (select v from _ids where k='pipe_a'), (select v from _ids where k='st1'),
    300, 10, 'open', '00000000-0000-0000-0000-00000000a001', now() - interval '1 day', null, null, null),
  ((select v from _ids where k='ta'), 'Ganha gestor', (select v from _ids where k='pipe_a'), (select v from _ids where k='st2'),
    700, 100, 'won', '00000000-0000-0000-0000-00000000a002', now() - interval '3 days', now() - interval '1 day', null, null);

insert into opportunities (tenant_id, title, pipeline_id, stage_id, value, probability, outcome, owner_user_id)
values ((select v from _ids where k='tb'), 'Oportunidade B', (select v from _ids where k='pipe_b'), (select v from _ids where k='st_b'),
    9999, 40, 'open', '00000000-0000-0000-0000-00000000b001');

-- Chamados de A: T1 vendedora aberto (SLA vencido), T2 admin resolvido, T3 vendedora fechado (antigo),
-- T4 suporte em andamento. Chamado de B pertence só ao tenant B.
insert into tickets (tenant_id, number, subject, state, priority, owner_user_id, sla_due_at, resolved_at, closed_at, created_at)
values
  ((select v from _ids where k='ta'), 1, 'Chamado aberto vendedora', 'aberto', 'alta', '00000000-0000-0000-0000-00000000a003',
    now() - interval '1 day', null, null, now() - interval '1 day'),
  ((select v from _ids where k='ta'), 2, 'Chamado resolvido admin', 'resolvido', 'media', '00000000-0000-0000-0000-00000000a001',
    null, now() - interval '1 day', null, now() - interval '3 days'),
  ((select v from _ids where k='ta'), 3, 'Chamado fechado antigo', 'fechado', 'baixa', '00000000-0000-0000-0000-00000000a003',
    null, now() - interval '40 days', now() - interval '40 days', now() - interval '40 days'),
  ((select v from _ids where k='ta'), 4, 'Chamado do suporte', 'em_andamento', 'media', '00000000-0000-0000-0000-00000000a005',
    null, null, null, now() - interval '1 day'),
  ((select v from _ids where k='tb'), 1, 'Chamado B', 'aberto', 'urgente', '00000000-0000-0000-0000-00000000b001',
    null, null, null, now() - interval '1 day');

-- Tarefas de A: K1 vendedora pendente vencida, K2 vendedora pendente futura, K3 admin concluída,
-- K4 admin cancelada antiga.
insert into tasks (tenant_id, title, state, priority, due_at, completed_at, owner_user_id, created_at)
values
  ((select v from _ids where k='ta'), 'Tarefa vencida vendedora', 'pendente', 'alta', now() - interval '2 days', null,
    '00000000-0000-0000-0000-00000000a003', now() - interval '3 days'),
  ((select v from _ids where k='ta'), 'Tarefa futura vendedora', 'pendente', 'media', now() + interval '2 days', null,
    '00000000-0000-0000-0000-00000000a003', now() - interval '1 day'),
  ((select v from _ids where k='ta'), 'Tarefa concluída admin', 'concluida', 'media', now() - interval '1 day', now() - interval '1 day',
    '00000000-0000-0000-0000-00000000a001', now() - interval '2 days'),
  ((select v from _ids where k='ta'), 'Tarefa cancelada antiga', 'cancelada', 'baixa', now() - interval '90 days', null,
    '00000000-0000-0000-0000-00000000a001', now() - interval '91 days');

-- Conversas de A: C1 vendedora aberta com não lidas; C2 admin fechada; C3 vendedora aberta antiga.
insert into whatsapp_conversations (tenant_id, account_id, phone, state, owner_user_id, unread, created_at)
values
  ((select v from _ids where k='ta'), (select v from _ids where k='acc_a'), '+5591999990001', 'open',
    '00000000-0000-0000-0000-00000000a003', true, now() - interval '2 days'),
  ((select v from _ids where k='ta'), (select v from _ids where k='acc_a'), '+5591999990002', 'closed',
    '00000000-0000-0000-0000-00000000a001', false, now() - interval '3 days'),
  ((select v from _ids where k='ta'), (select v from _ids where k='acc_a'), '+5591999990003', 'open',
    '00000000-0000-0000-0000-00000000a003', false, now() - interval '60 days');
insert into _ids select 'c1', id from whatsapp_conversations where phone = '+5591999990001';
insert into _ids select 'c3', id from whatsapp_conversations where phone = '+5591999990003';

insert into whatsapp_messages (tenant_id, conversation_id, account_id, direction, body, status, occurred_at)
values
  ((select v from _ids where k='ta'), (select v from _ids where k='c1'), (select v from _ids where k='acc_a'), 'in',  'Olá', 'received', now() - interval '1 day'),
  ((select v from _ids where k='ta'), (select v from _ids where k='c1'), (select v from _ids where k='acc_a'), 'in',  'Preço?', 'received', now() - interval '1 day'),
  ((select v from _ids where k='ta'), (select v from _ids where k='c1'), (select v from _ids where k='acc_a'), 'out', 'Segue', 'sent', now() - interval '1 day'),
  ((select v from _ids where k='ta'), (select v from _ids where k='c3'), (select v from _ids where k='acc_a'), 'in',  'Antiga', 'received', now() - interval '60 days');

set session_replication_role = origin;

-- ---------------------------------------------------------------- esquema, privilégios ---
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname like 'report\_%' or p.proname = 'register_report_export')),
  13, 'treze funções de relatório criadas');

select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'report\_%' and p.prosecdef),
  0, 'nenhuma função de leitura de relatório é SECURITY DEFINER (RLS vale para quem chama)');
select ok(
  (select p.prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'register_report_export'),
  'só a exportação é SECURITY DEFINER, para gravar auditoria com guarda interna');
select ok(not has_function_privilege('authenticated', 'public.record_audit(uuid,text,text,text,jsonb)', 'execute'),
  'authenticated continua sem acesso direto a record_audit');

select ok(has_function_privilege('authenticated', 'public.report_sales(uuid,date,date,uuid,uuid,text)', 'execute'),
  'authenticated executa report_sales');
select ok(not has_function_privilege('anon', 'public.report_sales(uuid,date,date,uuid,uuid,text)', 'execute'),
  'anon não executa report_sales');
select ok(not has_function_privilege('anon', 'public.report_dashboard(uuid,date,date,uuid)', 'execute'),
  'anon não executa report_dashboard');
select ok(not has_function_privilege('anon', 'public.register_report_export(uuid,text,integer)', 'execute'),
  'anon não registra exportação');
select ok(not has_function_privilege('anon', 'public.report_sales_core(uuid,date,date,uuid,uuid,text)', 'execute'),
  'anon não executa núcleo de vendas');

select is(
  (select count(*)::int from pg_indexes where schemaname = 'public'
    and indexname in ('tickets_tenant_created_idx','whatsapp_conversations_tenant_created_idx',
      'whatsapp_messages_tenant_occurred_idx','opportunities_tenant_won_lost_idx')),
  4, 'índices de suporte aos relatórios criados');

select is(
  (select count(*)::int from information_schema.columns where table_schema='public' and column_name='tenant_id'
    and table_name in ('opportunities','tickets','tasks','whatsapp_conversations','whatsapp_messages')),
  5, 'tabelas de negócio continuam com tenant_id');

-- ---------------------------------------------------------------- administrador A (empresa inteira) ---
select public._test_as_user('00000000-0000-0000-0000-00000000a001');

select is((select (public.report_sales((select v from _ids where k='ta'))->'summary'->>'total')::int), 5,
  'admin vê as 5 oportunidades da empresa');
select is((select (public.report_sales((select v from _ids where k='ta'))->'summary'->>'open_count')::int), 2,
  'admin: 2 oportunidades abertas');
select is((select (public.report_sales((select v from _ids where k='ta'))->'summary'->>'open_value')::numeric), 1300.00::numeric,
  'admin: valor aberto soma 1300');
select is((select (public.report_sales((select v from _ids where k='ta'))->'summary'->>'weighted_value')::numeric), 530.00::numeric,
  'admin: previsão ponderada 1000x50% + 300x10% = 530');
select is((select (public.report_sales((select v from _ids where k='ta'))->'summary'->>'won_value')::numeric), 2700.00::numeric,
  'admin: valor ganho soma 2700');
select is((select (public.report_sales((select v from _ids where k='ta'))->'summary'->>'lost_count')::int), 1,
  'admin: 1 perdida sem período');
select is((select (public.report_sales((select v from _ids where k='ta'))->'summary'->>'conversion_pct')::numeric), 66.7::numeric,
  'admin: conversão 2 de 3 fechadas = 66,7%');
select is((select jsonb_array_length(public.report_sales((select v from _ids where k='ta'))->'by_owner')), 3,
  'admin: responsáveis agrupados (a001, a002, a003)');
select is((select jsonb_array_length(public.report_sales((select v from _ids where k='ta'))->'by_stage')), 2,
  'admin: duas etapas com movimento');

select is((select (public.report_sales((select v from _ids where k='ta'), current_date - 30, current_date)->'summary'->>'total')::int), 4,
  'período de 30 dias exclui a perdida de 60 dias atrás');
select is((select (public.report_sales((select v from _ids where k='ta'), current_date - 30, current_date)->'summary'->>'conversion_pct')::numeric), 100.0::numeric,
  'período de 30 dias: conversão 2 de 2 fechadas = 100%');
select is((select (public.report_sales((select v from _ids where k='ta'), null, null, null, null, 'aberta')->'summary'->>'total')::int), 2,
  'situação aberta retorna só abertas');
select is((select (public.report_sales((select v from _ids where k='ta'), null, null, null, (select v from _ids where k='st2'))->'summary'->>'total')::int), 2,
  'filtro por etapa retorna só a etapa 2');
select is((select (public.report_sales((select v from _ids where k='ta'), null, null, (select v from _ids where k='ta')::uuid))->'summary'->>'total')::int, 0,
  'responsável inexistente nesta conta não traz dados');

select throws_ok(
  $$select public.report_sales((select v from _ids where k='ta'), null, null, null, null, 'inventada')$$,
  '22023', null, 'situação inválida é recusada');
select throws_ok(
  $$select public.report_sales((select v from _ids where k='ta'), current_date, current_date - 1)$$,
  '22023', null, 'período com data inicial posterior é recusado');

select is((select (public.report_tickets((select v from _ids where k='ta'))->'summary'->>'total')::int), 4,
  'admin vê os 4 chamados da empresa');
select is((select (public.report_tickets((select v from _ids where k='ta'))->'summary'->>'open_count')::int), 2,
  'admin: 2 chamados abertos (aberto e em andamento)');
select is((select (public.report_tickets((select v from _ids where k='ta'))->'summary'->>'sla_overdue_count')::int), 1,
  'admin: 1 chamado aberto com SLA vencido');
select is((select (public.report_tickets((select v from _ids where k='ta'), current_date - 30, current_date)->'summary'->>'total')::int), 3,
  'período de 30 dias exclui o chamado fechado de 40 dias');
select is((select (public.report_tickets((select v from _ids where k='ta'), null, null, null, 'abertas')->'summary'->>'total')::int), 2,
  'situação abertas retorna 2 chamados');
select throws_ok(
  $$select public.report_tickets((select v from _ids where k='ta'), null, null, null, 'xyz')$$,
  '22023', null, 'situação de chamado inválida é recusada');

select is((select (public.report_tasks((select v from _ids where k='ta'))->'summary'->>'total')::int), 4,
  'admin vê as 4 tarefas da empresa');
select is((select (public.report_tasks((select v from _ids where k='ta'))->'summary'->>'overdue_count')::int), 1,
  'admin: 1 tarefa pendente vencida');
select is((select (public.report_tasks((select v from _ids where k='ta'))->'summary'->>'completion_pct')::numeric), 50.0::numeric,
  'admin: conclusão 1 de 2 fechadas = 50%');
select is((select (public.report_tasks((select v from _ids where k='ta'), current_date - 30, current_date)->'summary'->>'total')::int), 2,
  'período por prazo até hoje exclui a cancelada de 90 dias e a futura');
select is((select (public.report_tasks((select v from _ids where k='ta'), null, null, null, 'pendente')->'summary'->>'total')::int), 2,
  'situação pendente retorna 2 tarefas');

select is((select (public.report_conversations((select v from _ids where k='ta'))->'summary'->>'total')::int), 3,
  'admin vê as 3 conversas da empresa');
select is((select (public.report_conversations((select v from _ids where k='ta'))->'summary'->>'unread_count')::int), 1,
  'admin: 1 conversa aberta com não lidas');
select is((select (public.report_conversations((select v from _ids where k='ta'))->'summary'->>'inbound_messages')::int), 3,
  'admin: 3 mensagens recebidas no total');
select is((select (public.report_conversations((select v from _ids where k='ta'), current_date - 30, current_date)->'summary'->>'inbound_messages')::int), 2,
  'período de 30 dias conta só as 2 mensagens recentes');

select is((select (public.report_dashboard((select v from _ids where k='ta'))->'sales'->>'total')::int), 5,
  'dashboard do admin traz vendas');
select is((select (public.report_dashboard((select v from _ids where k='ta'))->'tickets'->>'total')::int), 4,
  'dashboard do admin traz chamados');
select is((select (public.report_dashboard((select v from _ids where k='ta'))->'tasks'->>'overdue_count')::int), 1,
  'dashboard do admin traz tarefas vencidas');
select is((select (public.report_dashboard((select v from _ids where k='ta'))->'conversations'->>'total')::int), 3,
  'dashboard do admin traz conversas');

select lives_ok(
  $$select public.register_report_export((select v from _ids where k='ta'), 'vendas', 5)$$,
  'admin registra exportação de vendas');
select throws_ok(
  $$select public.register_report_export((select v from _ids where k='ta'), 'relatorio_inexistente', 1)$$,
  '22023', null, 'exportação de relatório desconhecido é recusada');
select throws_ok(
  $$select public.register_report_export((select v from _ids where k='ta'), 'vendas', -1)$$,
  '22023', null, 'quantidade de linhas negativa é recusada');

-- ---------------------------------------------------------------- gestor A (equipe Comercial A) ---
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select is((select (public.report_sales((select v from _ids where k='ta'))->'summary'->>'total')::int), 4,
  'gestor vê as oportunidades da equipe e as próprias (4), não a da admin');
select is((select (public.report_sales((select v from _ids where k='ta'))->'summary'->>'open_value')::numeric), 1000.00::numeric,
  'gestor: valor aberto só da equipe (1000)');
select is((select (public.report_tickets((select v from _ids where k='ta'))->'summary'->>'total')::int), 2,
  'gestor vê só chamados da equipe (2), não o da admin nem o do suporte');
select is((select (public.report_tasks((select v from _ids where k='ta'))->'summary'->>'total')::int), 2,
  'gestor vê só tarefas da equipe (2)');
select is((select (public.report_conversations((select v from _ids where k='ta'))->'summary'->>'total')::int), 2,
  'gestor vê só conversas da equipe (2)');
select lives_ok(
  $$select public.register_report_export((select v from _ids where k='ta'), 'suporte', 2)$$,
  'gestor exporta relatório de suporte');

-- ---------------------------------------------------------------- vendedor A (somente próprios) ---
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select (public.report_dashboard((select v from _ids where k='ta'))->'sales'->>'total')::int), 3,
  'vendedor vê só as próprias oportunidades (3), pelo painel');
select is((select (public.report_dashboard((select v from _ids where k='ta'))->'sales'->>'open_value')::numeric), 1000.00::numeric,
  'vendedor: valor aberto só do próprio (1000), pelo painel');
select throws_ok(
  $$select public.report_sales((select v from _ids where k='ta'))$$,
  '42501', null, 'vendedor sem módulo reports não acessa relatório de vendas');
select throws_ok(
  $$select public.report_tickets((select v from _ids where k='ta'))$$,
  '42501', null, 'vendedor sem módulo reports não acessa relatório de suporte');
select throws_ok(
  $$select public.register_report_export((select v from _ids where k='ta'), 'vendas', 1)$$,
  '42501', null, 'vendedor não registra exportação');
select is((select (public.report_dashboard((select v from _ids where k='ta'))->'sales'->>'total')::int), 3,
  'dashboard do vendedor mostra só as próprias vendas');
select is((select (public.report_dashboard((select v from _ids where k='ta'))->'tickets'->>'total')::int), 0,
  'dashboard do vendedor não mostra chamados (sem módulo suporte)');
select is((select (public.report_dashboard((select v from _ids where k='ta'))->'tasks'->>'overdue_count')::int), 1,
  'dashboard do vendedor mostra a própria tarefa vencida');
select is((select (public.report_dashboard((select v from _ids where k='ta'))->'conversations'->>'total')::int), 2,
  'dashboard do vendedor mostra só as próprias conversas (caixa de entrada própria)');

-- ---------------------------------------------------------------- leitura A (empresa inteira, só leitura) ---
select public._test_as_user('00000000-0000-0000-0000-00000000a004');
select is((select (public.report_sales((select v from _ids where k='ta'))->'summary'->>'total')::int), 5,
  'leitura vê vendas da empresa inteira (5)');
select is((select (public.report_tasks((select v from _ids where k='ta'))->'summary'->>'total')::int), 4,
  'leitura vê todas as tarefas da empresa (escopo tenant)');
select throws_ok(
  $$select public.register_report_export((select v from _ids where k='ta'), 'vendas', 5)$$,
  '42501', null, 'leitura não exporta relatórios');
select is((select (public.report_dashboard((select v from _ids where k='ta'))->'tickets'->>'total')::int), 4,
  'leitura vê todos os chamados da empresa (escopo tenant)');
select is((select (public.report_dashboard((select v from _ids where k='ta'))->'conversations'->>'total')::int), 3,
  'leitura vê todas as conversas da empresa (caixa de entrada tenant)');

-- ---------------------------------------------------------------- suporte A (sem módulo de vendas/relatórios) ---
select public._test_as_user('00000000-0000-0000-0000-00000000a005');
select throws_ok(
  $$select public.report_tickets((select v from _ids where k='ta'))$$,
  '42501', null, 'suporte não acessa a tela de relatórios (sem módulo reports)');
select throws_ok(
  $$select public.report_sales((select v from _ids where k='ta'))$$,
  '42501', null, 'suporte não acessa relatório de vendas');
select is((select (public.report_dashboard((select v from _ids where k='ta'))->'sales'->>'total')::int), 0,
  'dashboard do suporte não mostra vendas (sem módulo pipeline)');
select is((select (public.report_dashboard((select v from _ids where k='ta'))->'tickets'->>'total')::int), 1,
  'dashboard do suporte mostra só o próprio chamado');

-- ---------------------------------------------------------------- marketing A (dashboard e relatórios, sem vendas) ---
select public._test_as_user('00000000-0000-0000-0000-00000000a006');
select is((select (public.report_sales((select v from _ids where k='ta'))->'summary'->>'total')::int), 0,
  'marketing vê relatório de vendas vazio (sem módulo pipeline)');
select lives_ok(
  $$select public.register_report_export((select v from _ids where k='ta'), 'conversas', 0)$$,
  'marketing exporta relatório permitido pela matriz');

-- ---------------------------------------------------------------- administrador B (isolamento) ---
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select is((select (public.report_sales((select v from _ids where k='tb'))->'summary'->>'total')::int), 1,
  'admin B vê só a oportunidade do próprio tenant');
select is((select (public.report_sales((select v from _ids where k='tb'))->'summary'->>'open_value')::numeric), 9999.00::numeric,
  'admin B: valor aberto do tenant B (9999), sem dados do tenant A');
select is((select (public.report_tickets((select v from _ids where k='tb'))->'summary'->>'total')::int), 1,
  'admin B vê só o chamado do próprio tenant');
select throws_ok(
  $$select public.report_sales((select v from _ids where k='ta'))$$,
  '42501', null, 'admin B não lê vendas do tenant A');
select throws_ok(
  $$select public.report_tickets((select v from _ids where k='ta'))$$,
  '42501', null, 'admin B não lê chamados do tenant A');
select throws_ok(
  $$select public.report_dashboard((select v from _ids where k='ta'))$$,
  '42501', null, 'admin B não lê o dashboard do tenant A');
select throws_ok(
  $$select public.register_report_export((select v from _ids where k='ta'), 'vendas', 1)$$,
  '42501', null, 'admin B não registra exportação no tenant A');
select is((select (public.report_conversations((select v from _ids where k='tb'))->'summary'->>'total')::int), 0,
  'admin B não vê conversas do tenant A');

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$select public.report_sales((select v from _ids where k='tb'))$$,
  '42501', null, 'admin A não lê vendas do tenant B');

-- ---------------------------------------------------------------- auditoria da exportação ---
select public._test_as_db();
select is(
  (select count(*)::int from audit_logs where action = 'report.exported' and tenant_id = (select v from _ids where k='ta')),
  3, 'exportações autorizadas geraram 3 registros de auditoria (admin, gestor, marketing)');
select is(
  (select count(*)::int from audit_logs where action = 'report.exported' and (metadata::text like '%Ganha%' or metadata::text like '%Aberta%')),
  0, 'auditoria de exportação não guarda títulos de negócio');
select is(
  (select count(*)::int from audit_logs where action = 'report.exported' and (select array_agg(k order by k) from jsonb_object_keys(metadata) k) <> array['rows']::text[]),
  0, 'auditoria de exportação guarda só a quantidade de linhas');

-- ---------------------------------------------------------------- RLS continua valendo nas tabelas ---
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from opportunities where tenant_id = (select v from _ids where k='ta')), 3,
  'vendedor lê só as próprias oportunidades pela tabela (RLS inalterada)');
select public._test_as_db();

select finish();
rollback;
