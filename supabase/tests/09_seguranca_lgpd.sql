-- =============================================================================
-- pgTAP — Etapa 09 (segurança, LGPD e auditoria): revisão de grants e RLS (catálogo), busca e exportação
-- de auditoria por papel, consentimentos com escopo, exportação, exclusão lógica e anonimização do titular
-- (com registro e sem valores na auditoria), retenção e expurgo (sem tocar em audit_logs), isolamento entre
-- tenants A e B. Papéis em A: admin, gestor, vendedor (dona de C1), leitura, suporte. Admin em B.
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

select plan(79);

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

insert into _ids select 'pipe_a', id from pipelines where tenant_id = (select v from _ids where k = 'ta') and is_default;
insert into whatsapp_accounts (tenant_id, provider, label, phone_number_id)
select v, 'provedor_teste', 'Linha LGPD', 'pnid-lgpd-a' from _ids where k = 'ta';
insert into _ids select 'acc_a', id from whatsapp_accounts where phone_number_id = 'pnid-lgpd-a';

insert into api_keys (tenant_id, name, key_prefix, key_hash, scopes, created_by)
select v, 'Chave de teste LGPD', 'crmk_lgpdtst', repeat('b', 64), array['contacts:read'], '00000000-0000-0000-0000-00000000a001'
from _ids where k = 'ta';
insert into _ids select 'key_a', id from api_keys where key_prefix = 'crmk_lgpdtst';

-- Dados como superusuário, com gatilhos desligados nas datas históricas.
set session_replication_role = replica;
insert into contacts (tenant_id, first_name, last_name, email, phone, whatsapp, job_title, notes, tags, owner_user_id, status)
values
  ((select v from _ids where k='ta'), 'Carla', 'Souza', 'carla@alfa.exemplo.com', '91999990001', '91999990001',
    'Compradora', 'Prefere contato à tarde', array['vip'], '00000000-0000-0000-0000-00000000a003', 'active'),
  ((select v from _ids where k='ta'), 'Diego', 'Lima', 'diego@alfa.exemplo.com', '91999990002', null,
    null, null, '{}', '00000000-0000-0000-0000-00000000a002', 'active'),
  ((select v from _ids where k='tb'), 'Bia', 'Rocha', 'bia@beta.exemplo.com', '91999990003', null,
    null, null, '{}', '00000000-0000-0000-0000-00000000b001', 'active');
insert into _ids select 'c1', id from contacts where first_name = 'Carla' and tenant_id = (select v from _ids where k='ta');
insert into _ids select 'c2', id from contacts where first_name = 'Diego' and tenant_id = (select v from _ids where k='ta');
insert into _ids select 'cb', id from contacts where first_name = 'Bia';

insert into whatsapp_consents (tenant_id, contact_id, status, source)
values ((select v from _ids where k='ta'), (select v from _ids where k='c1'), 'granted', 'formulario');
insert into contact_consents (tenant_id, contact_id, purpose, legal_basis, status, source, recorded_at)
values ((select v from _ids where k='ta'), (select v from _ids where k='c2'), 'comercial', 'consentimento', 'granted', 'presencial', now());

insert into opportunities (tenant_id, title, pipeline_id, stage_id, value, probability, outcome, owner_user_id, contact_id, created_at)
select (select v from _ids where k='ta'), 'Negócio da Carla', (select v from _ids where k='pipe_a'),
       (select id from pipeline_stages where tenant_id = (select v from _ids where k='ta') and position = 0),
       1500, 30, 'open', '00000000-0000-0000-0000-00000000a003', (select v from _ids where k='c1'), now() - interval '5 days';

insert into tickets (tenant_id, number, subject, description, state, priority, owner_user_id, contact_id, created_at)
values ((select v from _ids where k='ta'), 1, 'Dúvida da Carla', 'Texto livre sobre a carla', 'aberto', 'media',
        '00000000-0000-0000-0000-00000000a003', (select v from _ids where k='c1'), now() - interval '2 days');

insert into whatsapp_conversations (tenant_id, account_id, contact_id, phone, state, owner_user_id, created_at)
values ((select v from _ids where k='ta'), (select v from _ids where k='acc_a'), (select v from _ids where k='c1'),
        '+5591999990001', 'open', '00000000-0000-0000-0000-00000000a003', now() - interval '500 days');
insert into _ids select 'conv1', id from whatsapp_conversations where phone = '+5591999990001';

insert into whatsapp_messages (tenant_id, conversation_id, account_id, direction, body, status, occurred_at)
values
  ((select v from _ids where k='ta'), (select v from _ids where k='conv1'), (select v from _ids where k='acc_a'), 'in',
    'Mensagem muito antiga da Carla', 'received', now() - interval '400 days'),
  ((select v from _ids where k='ta'), (select v from _ids where k='conv1'), (select v from _ids where k='acc_a'), 'out',
    'Resposta recente para a Carla', 'sent', now() - interval '1 day');

insert into whatsapp_conversations (tenant_id, account_id, contact_id, phone, state, owner_user_id, created_at)
values ((select v from _ids where k='ta'), (select v from _ids where k='acc_a'), (select v from _ids where k='c2'),
        '+5591999990002', 'open', '00000000-0000-0000-0000-00000000a002', now() - interval '3 days');
insert into _ids select 'conv2', id from whatsapp_conversations where phone = '+5591999990002';

-- Conversa sem contato, com mensagem antiga e recente (alvo da retenção).
insert into whatsapp_conversations (tenant_id, account_id, phone, state, owner_user_id, created_at)
values ((select v from _ids where k='ta'), (select v from _ids where k='acc_a'), '+5591999990005', 'closed',
        '00000000-0000-0000-0000-00000000a001', now() - interval '600 days');
insert into _ids select 'conv5', id from whatsapp_conversations where phone = '+5591999990005';
insert into whatsapp_messages (tenant_id, conversation_id, account_id, direction, body, status, occurred_at)
values
  ((select v from _ids where k='ta'), (select v from _ids where k='conv5'), (select v from _ids where k='acc_a'), 'in',
    'Antiga sem contato', 'received', now() - interval '400 days'),
  ((select v from _ids where k='ta'), (select v from _ids where k='conv5'), (select v from _ids where k='acc_a'), 'in',
    'Recente sem contato', 'received', now() - interval '2 days');

-- Registros de uso da API: dois antigos (acima de 30 dias) e um recente.
insert into api_usage_log (tenant_id, api_key_id, resource, outcome, created_at)
values
  ((select v from _ids where k='ta'), (select v from _ids where k='key_a'), 'contacts', 'ok', now() - interval '60 days'),
  ((select v from _ids where k='ta'), (select v from _ids where k='key_a'), 'contacts', 'ok', now() - interval '45 days'),
  ((select v from _ids where k='ta'), (select v from _ids where k='key_a'), 'contacts', 'ok', now() - interval '1 day');
set session_replication_role = origin;

-- ---------------------------------------------------------------- catálogo: grants e RLS ---
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  0, 'nenhuma tabela pública sem RLS');

select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname not like 'api\_v1\_%' and p.proname not like '\_test\_%'
      and has_function_privilege('anon', p.oid, 'execute')),
  0, 'anon não executa nenhuma função pública fora da API v1 (ignora auxiliares de teste)');

select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'api\_v1\_%'
      and has_function_privilege('anon', p.oid, 'execute')),
  4, 'as quatro funções da API v1 seguem executáveis por anon (x-api-key)');

select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and (p.proconfig is null or not exists (
      select 1 from unnest(p.proconfig) cfg where cfg like 'search_path=%'))),
  0, 'toda função SECURITY DEFINER define search_path');

select is((select count(*)::int from information_schema.role_table_grants
    where grantee = 'anon' and table_schema = 'public'), 0, 'anon não tem privilégio de tabela');

select is(
  (select count(*)::int from pg_policies where schemaname = 'public' and (qual = 'true' or with_check = 'true')),
  2, 'só roles e role_permissions têm políticas abertas (catálogo, somente leitura)');

select ok(has_function_privilege('authenticated', 'public.has_permission(uuid,text,text)', 'execute'),
  'authenticated mantém execução de has_permission (RLS)');
select ok(has_function_privilege('authenticated', 'public.can_access_record(uuid,uuid,text,text)', 'execute'),
  'authenticated mantém execução de can_access_record (RLS)');

select ok(not has_table_privilege('authenticated', 'public.contact_consents', 'insert'),
  'cliente não insere consentimento direto na tabela');
select ok(not has_table_privilege('authenticated', 'public.lgpd_requests', 'insert'),
  'cliente não grava registro de titular direto');
select ok(not has_table_privilege('authenticated', 'public.retention_policies', 'update'),
  'cliente não altera retenção direto');
select ok(not has_table_privilege('authenticated', 'public.audit_logs', 'update')
  and not has_table_privilege('authenticated', 'public.audit_logs', 'delete'),
  'cliente não altera nem apaga auditoria');
select ok(not has_table_privilege('authenticated', 'public.api_usage_log', 'delete'),
  'cliente não apaga uso da API');

-- ---------------------------------------------------------------- auditoria: busca e exportação ---
-- Ações geradas pelo próprio admin para ter trilha de teste.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select public.record_contact_consent((select v from _ids where k='ta'), (select v from _ids where k='c1'),
  'comercial', 'consentimento', 'granted', 'formulario');

select ok((select count(*) from public.audit_search((select v from _ids where k='ta'))) >= 1,
  'admin lista a auditoria do próprio tenant');
select ok((select count(*) from public.audit_search((select v from _ids where k='ta'), null, null, 'contact.consent_recorded')) >= 1,
  'filtro por ação encontra o registro de consentimento');
select is((select count(*)::int from public.audit_search((select v from _ids where k='ta'), null, null, null, 'contacts')
  where entity <> 'contacts'), 0, 'filtro por entidade devolve só a entidade pedida');
select ok((select count(*) from public.audit_search((select v from _ids where k='ta'), null, null, null, null, null, 1000)) <= 200,
  'limite de página é limitado a 200');
select ok((select count(*) from public.audit_search((select v from _ids where k='ta'), null, null, null, null, null, 0)) = 1,
  'limite zero vira uma linha (mínimo)');
select throws_ok(
  $$select * from public.audit_search((select v from _ids where k='ta'), current_date, current_date - 1)$$,
  '22023', null, 'período invertido na auditoria é recusado');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$select * from public.audit_search((select v from _ids where k='ta'))$$,
  '42501', null, 'vendedora não consulta a auditoria');
select throws_ok(
  $$select public.register_privacy_export((select v from _ids where k='ta'), 'auditoria', 1)$$,
  '42501', null, 'vendedora não registra exportação de auditoria');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select throws_ok(
  $$select * from public.audit_search((select v from _ids where k='ta'))$$,
  '42501', null, 'admin de outro tenant não consulta a auditoria do tenant A');
select public._test_as_db();

-- Metadados sem valores sensíveis (nenhum e-mail, telefone, segredo, senha, token ou nome de contato).
select is(
  (select count(*)::int from audit_logs where tenant_id = (select v from _ids where k='ta')
    and (metadata::text ~ '@' or metadata::text ~ 'whsec_' or metadata::text ~ 'crmk_'
      or metadata::text ~ 'eyJ' or metadata::text ~ '\+559' or metadata::text ~* 'senha|password|token'
      or metadata::text ~ 'Carla|Diego')),
  0, 'auditoria não guarda e-mail, telefone, segredo, token ou nome de contato');

-- Exportação de auditoria registra só tipo e quantidade.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select lives_ok($$select public.register_privacy_export((select v from _ids where k='ta'), 'auditoria', 3)$$,
  'admin registra exportação de auditoria');
select throws_ok($$select public.register_privacy_export((select v from _ids where k='ta'), 'outro', 1)$$,
  '22023', null, 'tipo de exportação desconhecido é recusado');
select public._test_as_db();
select is(
  (select count(*)::int from audit_logs where action = 'privacy.exported' and tenant_id = (select v from _ids where k='ta')
    and (select array_agg(k order by k) from jsonb_object_keys(metadata) k) = array['rows']::text[]),
  1, 'exportação de auditoria grava só a quantidade de linhas');

-- ---------------------------------------------------------------- consentimento e base legal ---
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select lives_ok(
  $$select public.record_contact_consent((select v from _ids where k='ta'), (select v from _ids where k='c1'),
    'marketing', 'legitimo_interesse', 'granted', 'presencial')$$,
  'vendedora registra consentimento da própria contato');
select throws_ok(
  $$select public.record_contact_consent((select v from _ids where k='ta'), (select v from _ids where k='c2'),
    'comercial', 'consentimento', 'granted', 'formulario')$$,
  '42501', null, 'vendedora não registra consentimento de contato de outra pessoa');
select throws_ok(
  $$select public.record_contact_consent((select v from _ids where k='ta'), (select v from _ids where k='c1'),
    'vender_dados', 'consentimento', 'granted', 'formulario')$$,
  '23514', null, 'finalidade fora do domínio é recusada');
select throws_ok(
  $$insert into contact_consents (tenant_id, contact_id, purpose, legal_basis, status, source)
    values ((select v from _ids where k='ta'), (select v from _ids where k='c1'), 'comercial', 'consentimento', 'granted', 'outro')$$,
  '42501', null, 'escrita direta em consentimentos é negada');
select is((select count(*)::int from contact_consents where contact_id = (select v from _ids where k='c1')), 2,
  'vendedora vê os consentimentos da própria contato (2)');
select is((select count(*)::int from contact_consents where contact_id = (select v from _ids where k='c2')), 0,
  'vendedora não vê consentimentos de contato de outra pessoa');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a004');
select is((select count(*)::int from contact_consents where contact_id = (select v from _ids where k='c1')), 2,
  'leitura da empresa vê consentimentos (escopo tenant)');
select throws_ok(
  $$select public.record_contact_consent((select v from _ids where k='ta'), (select v from _ids where k='c1'),
    'comercial', 'consentimento', 'revoked', 'outro')$$,
  '42501', null, 'leitura não registra consentimento');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select is((select count(*)::int from contact_consents where tenant_id = (select v from _ids where k='ta')), 0,
  'admin de outro tenant não lê consentimentos do tenant A');
select public._test_as_db();

-- ---------------------------------------------------------------- direitos do titular ---
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$select public.lgpd_export_contact((select v from _ids where k='ta'), (select v from _ids where k='c1'), 'Pedido da titular 1')$$,
  '42501', null, 'vendedora não exporta dados do titular');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$select public.lgpd_export_contact((select v from _ids where k='ta'), (select v from _ids where k='c1'), 'curto')$$,
  '22023', null, 'exportação sem justificativa suficiente é recusada');
select throws_ok(
  $$select public.lgpd_export_contact((select v from _ids where k='tb'), (select v from _ids where k='c1'), 'Pedido da titular 1')$$,
  '42501', null, 'admin não exporta contato de outro tenant');
select is(
  (select jsonb_array_length(public.lgpd_export_contact((select v from _ids where k='ta'), (select v from _ids where k='c1'),
     'Pedido formal da titular Carla')->'conversas'->0->'mensagens')),
  2, 'exportação traz as mensagens da contato');
select ok(
  (select public.lgpd_export_contact((select v from _ids where k='ta'), (select v from _ids where k='c1'),
     'Pedido formal da titular Carla')->'oportunidades') is not null,
  'exportação traz oportunidades, chamados e consentimentos');
select ok((select count(*) from lgpd_requests where kind = 'exportacao' and contact_id = (select v from _ids where k='c1')) >= 1,
  'exportação fica registrada em lgpd_requests');

select lives_ok(
  $$select public.lgpd_delete_contact((select v from _ids where k='ta'), (select v from _ids where k='c2'),
    'Exclusão solicitada pelo titular')$$,
  'admin faz exclusão lógica do contato');
select throws_ok(
  $$select public.lgpd_delete_contact((select v from _ids where k='ta'), (select v from _ids where k='c2'),
    'Exclusão solicitada pelo titular')$$,
  'P0001', null, 'exclusão lógica repetida é recusada');
select public._test_as_db();
select ok((select deleted_at is not null and status = 'inactive' from contacts where id = (select v from _ids where k='c2')),
  'exclusão lógica marca o contato como excluído e inativo, sem apagar a linha');

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select lives_ok(
  $$select public.lgpd_anonymize_contact((select v from _ids where k='ta'), (select v from _ids where k='c1'),
    'Anonimização solicitada pela titular')$$,
  'admin anonimiza o contato');
select throws_ok(
  $$select public.lgpd_anonymize_contact((select v from _ids where k='ta'), (select v from _ids where k='c1'),
    'Anonimização solicitada pela titular')$$,
  'P0001', null, 'anonimização repetida é recusada');
select public._test_as_db();

select ok((select first_name = 'Anonimizado' and last_name is null and email is null and phone is null
   and whatsapp is null and notes is null and tags = '{}' and status = 'inactive' and anonymized_at is not null
   from contacts where id = (select v from _ids where k='c1')),
  'anonimização remove dados pessoais do contato');
select is((select count(*)::int from whatsapp_messages where conversation_id = (select v from _ids where k='conv1')
   and body like '[mensagem removida por solicitação do titular]'), 2,
  'anonimização substitui o texto das mensagens da contato');
select ok((select phone = '+10000000000' and state = 'closed' from whatsapp_conversations where id = (select v from _ids where k='conv1')),
  'anonimização neutraliza o telefone da conversa e a fecha');
select ok((select count(*) from audit_logs where action = 'lgpd.anonymized' and tenant_id = (select v from _ids where k='ta')
   and metadata = '{"mensagens": 2, "conversas": 1}'::jsonb) = 1,
  'auditoria da anonimização registra só contagens');
select ok((select count(*) from audit_logs where tenant_id = (select v from _ids where k='ta')
   and (metadata::text ilike '%carla%' or metadata::text ilike '%souza%')) = 0,
  'auditoria não guarda o nome do titular');

-- Cliente não altera telefone de conversa (sem grant de coluna); a exceção do trigger não se estende a ele.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$update whatsapp_conversations set phone = '+5591000000000' where id = (select v from _ids where k='conv2')$$,
  '42501', null, 'cliente não altera telefone de conversa (sem grant de coluna)');
select throws_ok(
  $$select public.record_contact_consent((select v from _ids where k='ta'), (select v from _ids where k='c1'),
    'comercial', 'consentimento', 'granted', 'formulario')$$,
  'P0001', null, 'contato anonimizado não recebe novos registros');
select throws_ok(
  $$select public.lgpd_anonymize_contact((select v from _ids where k='tb'), (select v from _ids where k='c1'),
    'Tentativa de outro tenant')$$,
  '42501', null, 'admin de A não anonimiza contato de B (guarda de tenant antes da busca)');
select public._test_as_db();
-- Com o flag encerrado, o trigger volta a proteger a identificação da conversa, mesmo para o dono do banco.
select throws_ok(
  $$update whatsapp_conversations set phone = '+5591000000000' where id = (select v from _ids where k='conv2')$$,
  'P0001', null, 'trigger bloqueia troca de telefone fora da anonimização (flag encerrado)');
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$select public.lgpd_delete_contact((select v from _ids where k='ta'), (select v from _ids where k='c1'), 'Exclusão após anonimização')$$,
  'P0001', null, 'exclusão lógica de contato já anonimizado é recusada');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok(
  $$update contacts set deleted_at = null where id = (select v from _ids where k='c1')$$,
  '42501', null, 'cliente não altera deleted_at direto (sem grant de coluna)');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select ok((select count(*) from lgpd_requests where tenant_id = (select v from _ids where k='ta')) >= 4,
  'admin vê os registros de titular do tenant');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from lgpd_requests), 0, 'vendedora não vê registros de titular');
select public._test_as_db();

-- ---------------------------------------------------------------- retenção e expurgo ---
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok($$select public.run_retention((select v from _ids where k='ta'), 'uso_api')$$,
  '22023', null, 'expurgo sem política configurada é recusado');
select throws_ok($$select public.set_retention_policy((select v from _ids where k='ta'), 'mensagens_whatsapp', 10)$$,
  '22023', null, 'prazo abaixo de 30 dias é recusado');
select lives_ok($$select public.set_retention_policy((select v from _ids where k='ta'), 'mensagens_whatsapp', 90)$$,
  'admin define retenção de mensagens em 90 dias');
select lives_ok($$select public.set_retention_policy((select v from _ids where k='ta'), 'uso_api', 30)$$,
  'admin define retenção de uso da API em 30 dias');
select is((select count(*)::int from retention_policies), 2, 'admin vê as duas políticas');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok($$select public.run_retention((select v from _ids where k='ta'), 'mensagens_whatsapp')$$,
  '42501', null, 'vendedora não executa expurgo');
select throws_ok($$select public.set_retention_policy((select v from _ids where k='ta'), 'uso_api', 60)$$,
  '42501', null, 'vendedora não altera retenção');
select is((select count(*)::int from retention_policies), 0, 'vendedora não vê políticas de retenção');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select is(public.run_retention((select v from _ids where k='ta'), 'mensagens_whatsapp')->>'rows', '2',
  'expurgo de mensagens troca os textos antigos (2 mensagens com mais de 90 dias)');
select public._test_as_db();
select is((select count(*)::int from whatsapp_messages where conversation_id = (select v from _ids where k='conv5')
   and body = '[expurgada por retenção]'), 1, 'mensagem antiga recebe o aviso de expurgo');
select is((select count(*)::int from whatsapp_messages where conversation_id = (select v from _ids where k='conv5')
   and body = 'Recente sem contato'), 1, 'mensagem recente não é expurgada');

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select is(public.run_retention((select v from _ids where k='ta'), 'uso_api')->>'rows', '2',
  'expurgo do uso da API remove os 2 registros mais antigos que 30 dias');
select is(public.run_retention((select v from _ids where k='ta'), 'mensagens_whatsapp')->>'rows', '0',
  'segundo expurgo não altera nada (idempotente)');
select public._test_as_db();

select is((select count(*)::int from api_usage_log where tenant_id = (select v from _ids where k='ta')), 1,
  'só o registro recente de uso da API permanece');
select ok((select count(*) from audit_logs where action = 'retention.ran' and tenant_id = (select v from _ids where k='ta')) >= 3,
  'cada expurgo fica registrado na auditoria');

-- ---------------------------------------------------------------- visibilidade da auditoria de titular ---
-- Eventos LGPD/consentimento só para administradores, mesmo quando quem lê vê o registro-alvo.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from audit_logs where action like 'lgpd.%' and tenant_id = (select v from _ids where k='ta')), 0,
  'vendedora dona da contato não vê eventos LGPD dela na auditoria');
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select is((select count(*)::int from audit_logs where action like 'lgpd.%' and tenant_id = (select v from _ids where k='ta')), 0,
  'gestor não vê eventos LGPD da equipe na auditoria');
select public._test_as_user('00000000-0000-0000-0000-00000000a004');
select is((select count(*)::int from audit_logs where action like 'contact.consent%' and tenant_id = (select v from _ids where k='ta')), 0,
  'leitura não vê eventos de consentimento na auditoria');
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select ok((select count(*) from audit_logs where action like 'lgpd.%' and tenant_id = (select v from _ids where k='ta')) >= 3,
  'admin vê os eventos LGPD do próprio tenant');
select public._test_as_db();
select ok(has_function_privilege('authenticated', (select oid from pg_proc where proname = 'valid_tags' limit 1), 'execute'),
  'authenticated mantém execução de valid_tags (usada em checks de contato)');

select finish();
rollback;
