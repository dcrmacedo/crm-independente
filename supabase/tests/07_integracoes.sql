-- =============================================================================
-- pgTAP — Etapa 07 (integrações): chaves de API (hash, escopo, revogação, expiração, limite de taxa),
-- API pública v1 (somente leitura, isolamento entre tenants, registro de uso), webhooks de saída
-- (assinatura de segredo, enfileiramento por evento, claim, retry com backoff, morte, desativação por falhas),
-- webhooks de entrada (idempotência, fonte desativada, tamanho), RLS, permissões e auditoria sem valores.
-- Dois tenants (A e B); papéis: admin (configura), gestor/vendedor/leitura (sem configuração).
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
  perform set_config('request.headers', '', false);
end $$;

-- Executa uma função pública como o papel anon, com (ou sem) o cabeçalho x-api-key.
create or replace function public._test_api_call(p_key text, p_sql text) returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  perform set_config('request.headers', case when p_key is null then '{}' else json_build_object('x-api-key', p_key)::text end, false);
  execute 'set role anon';
  execute p_sql into r;
  execute 'reset role';
  perform set_config('request.headers', '', false);
  return r;
end $$;

grant execute on function public._test_as_user(uuid), public._test_as_db(), public._test_api_call(text, text) to anon, authenticated;
create temp table _ids (k text primary key, v uuid);
create temp table _txt (k text primary key, v text);
grant all on _ids, _txt to anon, authenticated;

select plan(127);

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

insert into _ids select 'pipe_a', id from pipelines where tenant_id = (select v from _ids where k = 'ta') and is_default;
insert into _ids select 'st1', id from pipeline_stages where tenant_id = (select v from _ids where k = 'ta') and position = 0;
insert into _ids select 'st2', id from pipeline_stages where tenant_id = (select v from _ids where k = 'ta') and position = 1;
insert into _ids select 'pipe_b', id from pipelines where tenant_id = (select v from _ids where k = 'tb') and is_default;
insert into _ids select 'st_b', id from pipeline_stages where tenant_id = (select v from _ids where k = 'tb') and position = 0;

-- Registros de negócio, criados pelo admin de cada tenant (exercitam os gatilhos reais).
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
insert into companies (tenant_id, legal_name, trade_name)
values ((select v from _ids where k = 'ta'), 'Alfa Comercio Ltda', 'Alfa Comercio');
insert into _ids select 'comp_a', id from companies where trade_name = 'Alfa Comercio';
insert into contacts (tenant_id, first_name, last_name, email, company_id)
values ((select v from _ids where k = 'ta'), 'Carla', 'Souza', 'carla@alfa.exemplo.com', (select v from _ids where k = 'comp_a'));
insert into _ids select 'cont_a', id from contacts where first_name = 'Carla';
insert into opportunities (tenant_id, title, pipeline_id, stage_id, company_id, contact_id, value)
values ((select v from _ids where k = 'ta'), 'Negócio Alfa', (select v from _ids where k = 'pipe_a'),
        (select v from _ids where k = 'st1'), (select v from _ids where k = 'comp_a'), (select v from _ids where k = 'cont_a'), 1500);
insert into _ids select 'opp_a', id from opportunities where title = 'Negócio Alfa';
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000b001');
insert into companies (tenant_id, legal_name, trade_name)
values ((select v from _ids where k = 'tb'), 'Beta Servicos Ltda', 'Beta Servicos');
select public._test_as_db();

-- ---------------------------------------------------------------- esquema e constraints ---
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname in ('api_keys','api_usage_log','api_rate_windows','webhook_endpoints',
      'webhook_deliveries','inbound_sources','inbound_events') and c.relrowsecurity),
  7, 'RLS habilitado nas 7 tabelas novas');

select is(
  (select count(*)::int from information_schema.columns where table_schema = 'public' and column_name = 'tenant_id'
    and table_name in ('api_keys','api_usage_log','api_rate_windows','webhook_endpoints','webhook_deliveries',
      'inbound_sources','inbound_events')),
  7, 'tenant_id em todas as tabelas novas');

select throws_ok(
  $$insert into api_keys (tenant_id, name, key_prefix, key_hash, scopes) values
    ((select v from _ids where k = 'ta'), 'Chave ruim', 'crmk_bad0001', repeat('a', 64), array['admin:all'])$$,
  '23514', null, 'escopo fora da lista é recusado');

select throws_ok(
  $$insert into api_keys (tenant_id, name, key_prefix, key_hash, scopes, status) values
    ((select v from _ids where k = 'ta'), 'Revogada sem data', 'crmk_bad0002', repeat('b', 64), array['companies:read'], 'revoked')$$,
  '23514', null, 'chave revogada exige data de revogação');

select throws_ok(
  $$insert into api_keys (tenant_id, name, key_prefix, key_hash, scopes) values
    ((select v from _ids where k = 'ta'), 'Hash curto', 'crmk_bad0003', 'abc', array['companies:read'])$$,
  '23514', null, 'hash de chave precisa ter 64 hexadecimais');

select throws_ok(
  $$insert into webhook_endpoints (tenant_id, name, url, events, signing_secret) values
    ((select v from _ids where k = 'ta'), 'Sem TLS', 'http://hooks.exemplo.com/x', array['ticket.created'], 'whsec_' || repeat('0', 64))$$,
  '23514', null, 'URL de webhook precisa ser https');

select throws_ok(
  $$insert into webhook_endpoints (tenant_id, name, url, events, signing_secret) values
    ((select v from _ids where k = 'ta'), 'Local', 'https://localhost/x', array['ticket.created'], 'whsec_' || repeat('0', 64))$$,
  '23514', null, 'URL para localhost é recusada');

select throws_ok(
  $$insert into webhook_endpoints (tenant_id, name, url, events, signing_secret) values
    ((select v from _ids where k = 'ta'), 'Rede interna', 'https://10.0.0.5/x', array['ticket.created'], 'whsec_' || repeat('0', 64))$$,
  '23514', null, 'URL para rede privada é recusada');

select throws_ok(
  $$insert into webhook_endpoints (tenant_id, name, url, events, signing_secret) values
    ((select v from _ids where k = 'ta'), 'Evento inventado', 'https://hooks.exemplo.com/x', array['cliente.apagado'], 'whsec_' || repeat('0', 64))$$,
  '23514', null, 'evento fora da lista é recusado');

select throws_ok(
  $$insert into inbound_sources (tenant_id, name, source_key, secret) values
    ((select v from _ids where k = 'ta'), 'Chave ruim', 'Maiusculas', 'whsec_' || repeat('0', 64))$$,
  '23514', null, 'chave de fonte de entrada: minúsculas, dígitos e hífen');

-- ---------------------------------------------------------------- chaves de API (RPCs e permissões) ---
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select set_config('tst.key1', (select (create_api_key((select v from _ids where k = 'ta'), 'Integração ERP', array['companies:read'], 60, null)::jsonb ->> 'key')), false);
insert into _txt values ('key1', current_setting('tst.key1'));
select public._test_as_db();

select ok(current_setting('tst.key1') like 'crmk\_%' and length(current_setting('tst.key1')) = 53,
  'chave completa devolvida uma vez, formato crmk_ + 48 hexadecimais');

select is(
  (select key_prefix from api_keys where tenant_id = (select v from _ids where k = 'ta') and name = 'Integração ERP'),
  left(current_setting('tst.key1'), 12), 'prefixo armazenado é o início da chave');

select is(
  (select key_hash from api_keys where name = 'Integração ERP'),
  encode(digest(current_setting('tst.key1'), 'sha256'), 'hex'), 'armazenado somente o SHA-256 da chave');

select is(
  (select count(*)::int from api_keys k where k::text like '%' || current_setting('tst.key1') || '%'),
  0, 'a chave completa não aparece em nenhuma linha da tabela');

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$select key_hash from api_keys$$, '42501', null, 'cliente não lê o hash da chave (coluna sem permissão)');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select is(
  (select count(*)::int from api_keys where name = 'Integração ERP'), 1, 'admin lista a chave da própria conta');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select throws_ok(
  $$select create_api_key((select v from _ids where k = 'ta'), 'Gestor tenta', array['companies:read'], 60, null)$$,
  '42501', null, 'gestor não cria chave de API');
select is(
  (select count(*)::int from api_keys), 0, 'gestor não vê chaves de API');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a004');
select throws_ok(
  $$select create_api_key((select v from _ids where k = 'ta'), 'Leitura tenta', array['companies:read'], 60, null)$$,
  '42501', null, 'leitura não cria chave de API');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select throws_ok(
  $$select create_api_key((select v from _ids where k = 'ta'), 'Admin B tenta', array['companies:read'], 60, null)$$,
  '42501', null, 'admin de outro tenant não cria chave no tenant A');
select is(
  (select count(*)::int from api_keys), 0, 'admin de outro tenant não vê chaves do tenant A');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$select create_api_key((select v from _ids where k = 'ta'), 'Validade passada', array['companies:read'], 60, now() - interval '1 day')$$,
  '22023', null, 'validade no passado é recusada');
select throws_ok(
  $$select create_api_key((select v from _ids where k = 'ta'), 'Escopo inventado', array['admin:tudo'], 60, null)$$,
  '23514', null, 'escopo inventado é recusado na criação');
select throws_ok(
  $$insert into api_keys (tenant_id, name, key_prefix, key_hash, scopes) values ((select v from _ids where k = 'ta'), 'Direta', 'crmk_direta01', repeat('c', 64), array['companies:read'])$$,
  '42501', null, 'admin não insere chave direto na tabela (somente pela RPC)');
select public._test_as_db();

-- Chaves adicionais: limite baixo, expirável, revogável, escopos amplos, tenant B.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select set_config('tst.key2', (select create_api_key((select v from _ids where k = 'ta'), 'Limite baixo', array['companies:read','contacts:read'], 2, null)::jsonb ->> 'key'), false);
select set_config('tst.key3', (select create_api_key((select v from _ids where k = 'ta'), 'Expira', array['companies:read'], 60, now() + interval '1 day')::jsonb ->> 'key'), false);
select set_config('tst.key4', (select create_api_key((select v from _ids where k = 'ta'), 'Revogar', array['companies:read'], 60, null)::jsonb ->> 'key'), false);
select set_config('tst.key5', (select create_api_key((select v from _ids where k = 'ta'), 'Amplo', array['opportunities:read','tickets:read','contacts:read'], 60, null)::jsonb ->> 'key'), false);
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select set_config('tst.key6', (select create_api_key((select v from _ids where k = 'tb'), 'Tenant B', array['companies:read'], 60, null)::jsonb ->> 'key'), false);
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select lives_ok(
  $$select revoke_api_key((select v from _ids where k = 'ta'), (select id from api_keys where name = 'Revogar'))$$,
  'admin revoga chave');
select throws_ok(
  $$select revoke_api_key((select v from _ids where k = 'ta'), (select id from api_keys where name = 'Revogar'))$$,
  'P0002', null, 'revogar chave já revogada é recusado');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select throws_ok(
  $$select revoke_api_key((select v from _ids where k = 'ta'), (select id from api_keys where name = 'Expira'))$$,
  '42501', null, 'gestor não revoga chave');
select public._test_as_db();

-- Expira a chave "Expira" por superusuário (o cadastro só aceita validade futura).
update api_keys set expires_at = now() - interval '1 minute' where name = 'Expira';

-- ---------------------------------------------------------------- API pública v1 ---
select is(
  public._test_api_call(current_setting('tst.key1'), 'select public.api_v1_companies()')->'data'->0->>'trade_name',
  'Alfa Comercio', 'chave com escopo lê empresas da própria conta');
select is(
  jsonb_array_length(public._test_api_call(current_setting('tst.key1'), 'select public.api_v1_companies()')->'data'),
  1, 'lista de empresas tem só as empresas do tenant A');
select is(
  position('Beta Servicos' in public._test_api_call(current_setting('tst.key1'), 'select public.api_v1_companies()')::text),
  0, 'empresa do tenant B não aparece para chave do tenant A');
select ok(not (public._test_api_call(current_setting('tst.key1'), 'select public.api_v1_companies()') ? 'error'),
  'resposta de sucesso não traz campo de erro');
select is(
  public._test_api_call(current_setting('tst.key1'), $$select public.api_v1_companies(null, 1000, -5)$$)->>'limit',
  '100', 'limite é limitado a 100');
select is(
  public._test_api_call(current_setting('tst.key1'), $$select public.api_v1_companies(null, 1000, -5)$$)->>'offset',
  '0', 'deslocamento negativo vira zero');
select is(
  jsonb_array_length(public._test_api_call(current_setting('tst.key1'), format('select public.api_v1_companies(%L::uuid)', (select v from _ids where k = 'comp_a')))->'data'),
  1, 'consulta de empresa por id');
select is(
  (public._test_api_call(current_setting('tst.key1'), 'select public.api_v1_companies()')->'data'->0) ? 'notes',
  false, 'resposta de empresa não inclui observações internas');
select is(
  public._test_api_call(current_setting('tst.key1'), 'select public.api_v1_contacts()')->>'error',
  'forbidden_scope', 'chave sem escopo de contatos é recusada');
select is(
  public._test_api_call(null, 'select public.api_v1_companies()')->>'error',
  'unauthorized', 'chamada sem cabeçalho é recusada');
select is(
  public._test_api_call('crmk_00000000000000000000000000000000000000000000000000', 'select public.api_v1_companies()')->>'error',
  'unauthorized', 'chave inexistente é recusada');
select is(
  public._test_api_call(current_setting('tst.key4'), 'select public.api_v1_companies()')->>'error',
  'revoked', 'chave revogada é recusada');
select is(
  public._test_api_call(current_setting('tst.key3'), 'select public.api_v1_companies()')->>'error',
  'expired', 'chave expirada é recusada');
select is(
  jsonb_array_length(public._test_api_call(current_setting('tst.key5'), 'select public.api_v1_opportunities()')->'data'),
  1, 'chave com escopo de oportunidades lê oportunidades');
select ok(not ((public._test_api_call(current_setting('tst.key5'), 'select public.api_v1_opportunities()')->'data'->0) ? 'description'),
  'oportunidades não expõem campos fora da lista');
select is(
  jsonb_array_length(public._test_api_call(current_setting('tst.key5'), 'select public.api_v1_contacts()')->'data'),
  1, 'chave com escopo de contatos lê contatos do próprio tenant');
select is(
  public._test_api_call(current_setting('tst.key5'), 'select public.api_v1_tickets()')->'data',
  '[]'::jsonb, 'chave sem chamados criados retorna lista vazia');
select is(
  public._test_api_call(current_setting('tst.key6'), 'select public.api_v1_companies()')->'data'->0->>'trade_name',
  'Beta Servicos', 'chave do tenant B lê só o tenant B');
select is(
  jsonb_array_length(public._test_api_call(current_setting('tst.key6'), 'select public.api_v1_companies()')->'data'),
  1, 'chave do tenant B não vê empresas do tenant A');

-- Limite de taxa: chave2 tem 2 por minuto.
select is(public._test_api_call(current_setting('tst.key2'), 'select public.api_v1_companies()')->>'error', null, 'limite: 1ª chamada passa');
select is(public._test_api_call(current_setting('tst.key2'), 'select public.api_v1_companies()')->>'error', null, 'limite: 2ª chamada passa');
select is(public._test_api_call(current_setting('tst.key2'), 'select public.api_v1_companies()')->>'error', 'rate_limited', 'limite: 3ª chamada no minuto é barrada');

select is(
  (select count(*)::int from api_usage_log u join api_keys k on k.id = u.api_key_id where k.name = 'Limite baixo' and u.outcome = 'rate_limited'),
  1, 'uso registra o limite atingido');
select is(
  (select count(*)::int from api_usage_log u join api_keys k on k.id = u.api_key_id where k.name = 'Integração ERP' and u.outcome = 'forbidden_scope'),
  1, 'uso registra escopo negado');
select ok(
  (select last_used_at is not null from api_keys where name = 'Integração ERP'),
  'último uso da chave é atualizado');
select is(
  (select count(*)::int from api_usage_log where api_usage_log::text like '%' || current_setting('tst.key1') || '%'),
  0, 'registro de uso não guarda a chave');

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select is(
  (select count(*)::int from api_usage_log), (select count(*)::int from api_usage_log where tenant_id = (select v from _ids where k = 'ta')),
  'admin A lê somente o uso do próprio tenant');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select is((select count(*)::int from api_usage_log), (select count(*)::int from api_usage_log where tenant_id = (select v from _ids where k = 'tb')),
  'admin B lê apenas o uso do tenant B');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok($$select * from integrations_api_authorize('companies:read')$$, '42501', null,
  'cliente não chama a função de autenticação diretamente');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok($$select count(*) from api_rate_windows$$, '42501', null, 'cliente não lê janelas de limite de taxa');
select public._test_as_db();

-- ---------------------------------------------------------------- webhooks de saída: cadastro e gatilhos ---
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select set_config('tst.w1', (select (create_webhook_endpoint((select v from _ids where k = 'ta'), 'Painel externo', 'https://hooks.exemplo.com/crm', array['ticket.created','opportunity.stage_changed','opportunity.won'])::jsonb ->> 'id')), false);
select set_config('tst.w1s', (select (create_webhook_endpoint((select v from _ids where k = 'ta'), 'Segredo teste', 'https://hooks.exemplo.com/segredo', array['ticket.created'])::jsonb ->> 'signing_secret')), false);
select public._test_as_db();

select ok(current_setting('tst.w1s') ~ '^whsec_[0-9a-f]{64}$', 'segredo de assinatura devolvido uma vez, formato whsec_');
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok($$select signing_secret from webhook_endpoints$$, '42501', null, 'cliente não lê o segredo de assinatura');
select throws_ok($$select create_webhook_endpoint((select v from _ids where k = 'ta'), 'Sem TLS', 'http://x.exemplo.com', array['ticket.created'])$$,
  '23514', null, 'webhook sem https é recusado pela RPC');
select throws_ok($$select create_webhook_endpoint((select v from _ids where k = 'ta'), 'Localhost', 'https://127.0.0.1/x', array['ticket.created'])$$,
  '23514', null, 'webhook para endereço local é recusado pela RPC');
select throws_ok($$select create_webhook_endpoint((select v from _ids where k = 'ta'), 'Sem evento', 'https://hooks.exemplo.com/y', array[]::text[])$$,
  '23514', null, 'webhook sem evento é recusado');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select throws_ok($$select create_webhook_endpoint((select v from _ids where k = 'ta'), 'Gestor', 'https://hooks.exemplo.com/g', array['ticket.created'])$$,
  '42501', null, 'gestor não cria webhook');
select is((select count(*)::int from webhook_endpoints), 0, 'gestor não vê webhooks');
select public._test_as_db();

-- Eventos do tenant A (criados pelo admin, disparam os gatilhos reais).
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
insert into tickets (tenant_id, subject, description, category, priority, company_id, contact_id)
values ((select v from _ids where k = 'ta'), 'Assunto secreto do chamado', 'Descrição privada', 'bug', 'alta',
        (select v from _ids where k = 'comp_a'), (select v from _ids where k = 'cont_a'));
insert into _ids select 'tk_a', id from tickets where subject = 'Assunto secreto do chamado';
select public._test_as_db();

select is(
  (select count(*)::int from webhook_deliveries d where d.endpoint_id = current_setting('tst.w1')::uuid and d.event_type = 'ticket.created' and d.status = 'pending'),
  1, 'chamado criado enfileira entrega para o webhook inscrito');
select ok(
  (select payload::text not like '%Assunto secreto%' and payload::text not like '%Descrição privada%'
     from webhook_deliveries where endpoint_id = current_setting('tst.w1')::uuid and event_type = 'ticket.created'),
  'payload não leva assunto nem descrição do chamado');
select is(
  (select (payload -> 'data' ->> 'number')::int from webhook_deliveries where endpoint_id = current_setting('tst.w1')::uuid and event_type = 'ticket.created'),
  1, 'payload leva o número do chamado');
select is(
  (select count(*)::int from webhook_deliveries where endpoint_id = (select id from webhook_endpoints where name = 'Segredo teste') and event_type <> 'ticket.created'),
  0, 'webhook inscrito só em chamados não recebe outros eventos');

-- Gatilhos de oportunidade: mudança de etapa e vitória.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
update opportunities set stage_id = (select v from _ids where k = 'st2') where id = (select v from _ids where k = 'opp_a');
update opportunities set outcome = 'won' where id = (select v from _ids where k = 'opp_a');
select public._test_as_db();

select is(
  (select count(*)::int from webhook_deliveries where endpoint_id = current_setting('tst.w1')::uuid and event_type = 'opportunity.stage_changed'),
  1, 'mudança de etapa enfileira opportunity.stage_changed');
select is(
  (select count(*)::int from webhook_deliveries where endpoint_id = current_setting('tst.w1')::uuid and event_type = 'opportunity.won'),
  1, 'oportunidade ganha enfileira opportunity.won');
select is(
  (select count(*)::int from webhook_deliveries where endpoint_id = current_setting('tst.w1')::uuid and event_type = 'ticket.state_changed'),
  0, 'mudança de situação não enfileira evento não inscrito');

-- Chave de evento: o mesmo evento não gera duas entregas para o mesmo webhook.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok(
  $$select webhook_enqueue_event((select v from _ids where k = 'ta'), 'ticket.created', (select v from _ids where k = 'tk_a'), 'created', '{}'::jsonb)$$,
  '42501', null, 'cliente não chama a função interna de enfileiramento');
select public._test_as_db();
-- Mesmo evento reenfileirado pelos gatilhos (superusuário, mesma chave): nenhuma entrega nova.
select lives_ok(
  $$select webhook_enqueue_event((select v from _ids where k = 'ta'), 'ticket.created', (select v from _ids where k = 'tk_a'), 'created', '{}'::jsonb)$$,
  'reenfileirar o mesmo evento não gera erro');
select is(
  (select count(*)::int from webhook_deliveries where endpoint_id = current_setting('tst.w1')::uuid and event_type = 'ticket.created'),
  1, 'idempotência: mesmo evento não gera entrega duplicada');

-- Tarefa concluída: webhook inscrito recebe; webhook de outro evento não recebe.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select set_config('tst.w4', (select (create_webhook_endpoint((select v from _ids where k = 'ta'), 'Tarefas externas', 'https://hooks.exemplo.com/tarefas', array['task.completed'])::jsonb ->> 'id')), false);
insert into tasks (tenant_id, title, task_type, priority, owner_user_id)
values ((select v from _ids where k = 'ta'), 'Tarefa de teste', 'retorno', 'media', '00000000-0000-0000-0000-00000000a001');
update tasks set state = 'concluida' where title = 'Tarefa de teste';
select public._test_as_db();
select is(
  (select count(*)::int from webhook_deliveries where endpoint_id = current_setting('tst.w4')::uuid and event_type = 'task.completed'), 1,
  'tarefa concluída enfileira para webhook inscrito em task.completed');
select is(
  (select count(*)::int from webhook_deliveries where endpoint_id = current_setting('tst.w1')::uuid and event_type = 'task.completed'), 0,
  'tarefa concluída não enfileira para webhook que não se inscreveu');

select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select is((select count(*)::int from webhook_deliveries), 0, 'admin B não vê entregas do tenant A');
select is((select count(*)::int from webhook_endpoints), 0, 'admin B não vê webhooks do tenant A');
select throws_ok(
  format($$select requeue_webhook_delivery((select v from _ids where k = 'tb'), %L::uuid)$$, 'ffffffff-ffff-ffff-ffff-ffffffffffff'),
  'P0002', null, 'admin B não reenvia entrega inexistente no seu tenant');
select public._test_as_db();

-- Fila (service_role): claim, sucesso, falha, backoff, morte, desativação e reativação.
set role service_role;
create temp table _claim as select * from claim_webhook_deliveries(100);
select is(
  (select count(*)::int from claim_webhook_deliveries(100) where endpoint_id = current_setting('tst.w1')::uuid),
  0, 'entrega reservada não é reservada de novo enquanto o bloqueio vale');
reset role;
select ok((select count(*) from _claim) >= 2, 'despachante recebe entregas pendentes');
select ok(
  (select bool_and(signing_secret ~ '^whsec_[0-9a-f]{64}$' and url like 'https://%') from _claim),
  'cada entrega reservada traz URL https e segredo de assinatura');

select is(
  (select status from webhook_deliveries where endpoint_id = current_setting('tst.w1')::uuid and event_type = 'ticket.created'),
  'pending', 'entrega continua pendente após o claim (bloqueio, não conclusão)');

select set_config('tst.d1', (select id::text from webhook_deliveries where endpoint_id = current_setting('tst.w1')::uuid and event_type = 'ticket.created'), false);
update webhook_deliveries set locked_until = null where id = current_setting('tst.d1')::uuid;

set role service_role;
select is(
  complete_webhook_delivery(current_setting('tst.d1')::uuid, true, 200, null), 'succeeded',
  'resposta 2xx conclui a entrega');
reset role;
select ok(
  (select delivered_at is not null and attempts = 1 and last_status_code = 200 from webhook_deliveries where id = current_setting('tst.d1')::uuid),
  'entrega concluída registra tentativa, código e horário');

-- Falhas no segundo evento (opportunity.stage_changed) até morrer, com agendamento crescente.
select set_config('tst.d2', (select id::text from webhook_deliveries where endpoint_id = current_setting('tst.w1')::uuid and event_type = 'opportunity.stage_changed'), false);
set role service_role;
select is(complete_webhook_delivery(current_setting('tst.d2')::uuid, false, 500, 'http_500'), 'pending',
  'primeira falha volta para pendente');
reset role;
select ok(
  (select next_attempt_at > now() + interval '50 seconds' and next_attempt_at < now() + interval '70 seconds'
     from webhook_deliveries where id = current_setting('tst.d2')::uuid),
  'após a 1ª falha, nova tentativa em cerca de 1 minuto');
update webhook_deliveries set next_attempt_at = now() where id = current_setting('tst.d2')::uuid;

set role service_role;
select is(complete_webhook_delivery(current_setting('tst.d2')::uuid, false, 503, 'http_503'), 'pending', 'segunda falha: pendente');
reset role;
update webhook_deliveries set next_attempt_at = now() where id = current_setting('tst.d2')::uuid;
set role service_role;
select is(complete_webhook_delivery(current_setting('tst.d2')::uuid, false, 503, 'http_503'), 'pending', 'terceira falha: pendente');
select is(complete_webhook_delivery(current_setting('tst.d2')::uuid, false, 503, 'http_503'), 'pending', 'quarta falha: pendente');
select is(complete_webhook_delivery(current_setting('tst.d2')::uuid, false, 503, 'http_503'), 'pending', 'quinta falha: pendente');
select is(complete_webhook_delivery(current_setting('tst.d2')::uuid, false, 503, 'http_503'), 'dead', 'sexta falha (6 tentativas): entrega morta');
reset role;

select ok(
  (select status = 'dead' and attempts = 6 and last_error_code = 'http_503' from webhook_deliveries where id = current_setting('tst.d2')::uuid),
  'entrega morta guarda contagem e último erro');
select is(
  (select consecutive_failures from webhook_endpoints where id = current_setting('tst.w1')::uuid), 6,
  'seis falhas consecutivas após o sucesso ficam contadas no webhook');

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select lives_ok(format($$select requeue_webhook_delivery((select v from _ids where k = 'ta'), %L::uuid)$$, current_setting('tst.d2')),
  'admin reenvia entrega morta');
select public._test_as_db();
select ok(
  (select status = 'pending' and attempts = 0 from webhook_deliveries where id = current_setting('tst.d2')::uuid),
  'entrega reenviada volta a pendente com contagem zerada');

-- Desativação manual: entregas pendentes são canceladas e nada novo é enfileirado.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select lives_ok(format($$select set_webhook_endpoint_status((select v from _ids where k = 'ta'), %L::uuid, 'disabled')$$, current_setting('tst.w1')),
  'admin desativa webhook');
insert into tickets (tenant_id, subject, category, priority, company_id)
values ((select v from _ids where k = 'ta'), 'Chamado após desativar', 'duvida', 'media', (select v from _ids where k = 'comp_a'));
select public._test_as_db();
select is(
  (select count(*)::int from webhook_deliveries where endpoint_id = current_setting('tst.w1')::uuid and status = 'pending'),
  0, 'desativar cancela entregas pendentes');
select is(
  (select count(*)::int from webhook_deliveries where endpoint_id = current_setting('tst.w1')::uuid and event_type = 'ticket.created'),
  1, 'chamado novo não enfileira para webhook desativado');
select is(
  (select disabled_reason from webhook_endpoints where id = current_setting('tst.w1')::uuid), 'manual',
  'motivo de desativação manual');

-- Desativação por falhas consecutivas (10): webhook W3 com 10 entregas, todas falhando.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select set_config('tst.w3', (select (create_webhook_endpoint((select v from _ids where k = 'ta'), 'Falhando', 'https://hooks.exemplo.com/falha', array['ticket.created'])::jsonb ->> 'id')), false);
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
insert into tickets (tenant_id, subject, category, priority, company_id)
select (select v from _ids where k = 'ta'), 'Lote ' || g, 'duvida', 'media', (select v from _ids where k = 'comp_a')
  from generate_series(1, 10) g;
select public._test_as_db();
set role service_role;
select set_config('tst.fail_done', (select count(*)::text from (
  select complete_webhook_delivery(c.delivery_id, false, 500, 'http_500') s
    from claim_webhook_deliveries(100) c where c.endpoint_id = current_setting('tst.w3')::uuid) x), false);
reset role;
select is(current_setting('tst.fail_done')::int, 10, 'dez entregas falhas do mesmo webhook foram registradas');
select is(
  (select status from webhook_endpoints where id = current_setting('tst.w3')::uuid), 'disabled',
  'após 10 falhas consecutivas o webhook é desativado');
select is(
  (select disabled_reason from webhook_endpoints where id = current_setting('tst.w3')::uuid), 'failures',
  'motivo da desativação automática é falhas');

-- Reativação zera contador e volta a receber eventos.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select lives_ok(format($$select set_webhook_endpoint_status((select v from _ids where k = 'ta'), %L::uuid, 'active')$$, current_setting('tst.w3')),
  'admin reativa webhook');
select public._test_as_db();
select ok(
  (select status = 'active' and consecutive_failures = 0 and disabled_reason is null from webhook_endpoints where id = current_setting('tst.w3')::uuid),
  'reativação zera contador e motivo');

-- Rotação de segredo e edição: auditoria só com nomes de campos.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select set_config('tst.rot', (select (rotate_webhook_secret((select v from _ids where k = 'ta'), current_setting('tst.w3')::uuid)::jsonb ->> 'signing_secret')), false);
select lives_ok(format($$select update_webhook_endpoint((select v from _ids where k = 'ta'), %L::uuid, 'Falhando renomeado', 'https://hooks.exemplo.com/falha2', array['ticket.created'])$$, current_setting('tst.w3')),
  'admin edita webhook');
select public._test_as_db();
select ok(current_setting('tst.rot') <> '' and current_setting('tst.rot') ~ '^whsec_[0-9a-f]{64}$', 'rotação devolve novo segredo');

select is(
  (select count(*)::int from audit_logs where action = 'webhook_endpoint.updated' and metadata::text like '%https://%'),
  0, 'auditoria de edição não guarda a URL');
select is(
  (select count(*)::int from audit_logs where action in ('webhook_endpoint.created','webhook_endpoint.secret_rotated','api_key.created','inbound_source.created')
     and (metadata::text like '%whsec_%' or metadata::text like '%crmk_%')),
  0, 'auditoria não guarda segredos nem chaves');
select ok(
  (select (metadata -> 'fields') ? 'name' from audit_logs where action = 'webhook_endpoint.updated' order by created_at desc limit 1),
  'auditoria de edição registra apenas os nomes dos campos alterados');

-- ---------------------------------------------------------------- webhooks de entrada ---
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select set_config('tst.src', (select (create_inbound_source((select v from _ids where k = 'ta'), 'Fonte externa', 'fonte-externa')::jsonb ->> 'secret')), false);
select public._test_as_db();
select ok(current_setting('tst.src') ~ '^whsec_[0-9a-f]{64}$', 'segredo da fonte de entrada devolvido uma vez');

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok($$select secret from inbound_sources$$, '42501', null, 'cliente não lê o segredo da fonte de entrada');
select public._test_as_db();

select set_config('tst.ta', (select v::text from _ids where k = 'ta'), false);
select set_config('tst.tb', (select v::text from _ids where k = 'tb'), false);
set role service_role;
select is(ingest_inbound_event(current_setting('tst.ta')::uuid, 'fonte-externa', 'evt-1', '{"a":1}'::jsonb),
  'accepted', 'evento de entrada aceito');
select is(ingest_inbound_event(current_setting('tst.ta')::uuid, 'fonte-externa', 'evt-1', '{"a":1}'::jsonb),
  'duplicate', 'mesmo ID externo é tratado como duplicado (idempotência)');
select is(ingest_inbound_event(current_setting('tst.ta')::uuid, 'fonte-que-nao-existe', 'evt-2', '{}'::jsonb),
  'not_found', 'fonte inexistente é recusada');
select is(ingest_inbound_event(current_setting('tst.tb')::uuid, 'fonte-externa', 'evt-3', '{}'::jsonb),
  'not_found', 'mesma chave em outro tenant não é encontrada');
select throws_ok(
  format($$select ingest_inbound_event(%L::uuid, 'fonte-externa', 'evt-grande', jsonb_build_object('blob', repeat('x', 70000)))$$, current_setting('tst.ta')::uuid),
  '23514', null, 'payload acima de 64 KB é recusado');
select is(get_inbound_source_secret(current_setting('tst.ta')::uuid, 'fonte-externa'), current_setting('tst.src'),
  'despachante lê o segredo de fonte ativa');
reset role;

select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select lives_ok(format($$select set_inbound_source_status((select v from _ids where k = 'ta'), (select id from inbound_sources where source_key = 'fonte-externa'), 'disabled')$$),
  'admin desativa fonte de entrada');
select public._test_as_db();
set role service_role;
select is(ingest_inbound_event(current_setting('tst.ta')::uuid, 'fonte-externa', 'evt-4', '{}'::jsonb),
  'disabled', 'fonte desativada recusa evento');
select is(get_inbound_source_secret(current_setting('tst.ta')::uuid, 'fonte-externa'), null::text,
  'fonte desativada não entrega segredo ao despachante');
reset role;

select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select throws_ok(format($$select set_inbound_source_status(%L::uuid, (select id from inbound_sources where source_key = 'fonte-externa'), 'active')$$, (select v from _ids where k = 'tb')),
  'P0002', null, 'admin de outro tenant não altera fonte alheia');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from inbound_events), 0, 'vendedor não lê eventos de entrada');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select is((select count(*)::int from inbound_events), 1, 'admin lê eventos de entrada do próprio tenant');
select public._test_as_db();

-- Despachante e ingestão só para service_role.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select throws_ok($$select * from claim_webhook_deliveries(10)$$, '42501', null, 'cliente não reserva entregas');
select throws_ok($$select ingest_inbound_event((select v from _ids where k = 'ta'), 'fonte-externa', 'x', '{}'::jsonb)$$, '42501', null,
  'cliente não grava evento de entrada');
select public._test_as_db();

select is(
  (select count(*)::int from audit_logs where action = 'webhook_endpoint.disabled_by_failures'), 1,
  'desativação automática fica registrada na auditoria');

select * from finish();
rollback;
