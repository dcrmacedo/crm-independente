-- =============================================================================
-- pgTAP — Etapa 05 (suporte e WhatsApp): chamados, comentários, histórico, auditoria,
-- conversas, consentimento, janela de 24 h, idempotência e ingestão de webhook.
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

select plan(112);

-- ---------------------------------------------------------------- fixtures ---
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-0000-0000-00000000a001', 'admin.a@exemplo.com',   now()),
  ('00000000-0000-0000-0000-00000000a002', 'gestor.a@exemplo.com',  now()),
  ('00000000-0000-0000-0000-00000000a003', 'vend.a@exemplo.com',    now()),
  ('00000000-0000-0000-0000-00000000a004', 'leit.a@exemplo.com',    now()),
  ('00000000-0000-0000-0000-00000000a005', 'suporte.a@exemplo.com', now()),
  ('00000000-0000-0000-0000-00000000b001', 'admin.b@exemplo.com',   now()),
  ('00000000-0000-0000-0000-00000000b003', 'suporte.b@exemplo.com', now());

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
insert into memberships (tenant_id, user_id, role_key) select v, '00000000-0000-0000-0000-00000000b003', 'suporte'  from _ids where k = 'tb';

insert into teams (id, tenant_id, name) select '00000000-0000-0000-0000-0000000000e1', v, 'Comercial' from _ids where k = 'ta';
insert into team_members (team_id, tenant_id, user_id) select '00000000-0000-0000-0000-0000000000e1', v, '00000000-0000-0000-0000-00000000a002' from _ids where k = 'ta';
insert into team_members (team_id, tenant_id, user_id) select '00000000-0000-0000-0000-0000000000e1', v, '00000000-0000-0000-0000-00000000a003' from _ids where k = 'ta';
insert into team_members (team_id, tenant_id, user_id) select '00000000-0000-0000-0000-0000000000e1', v, '00000000-0000-0000-0000-00000000a005' from _ids where k = 'ta';

insert into companies (tenant_id, legal_name, trade_name, owner_user_id)
  select v, 'Empresa do Gestor SA', 'Gestor Co', '00000000-0000-0000-0000-00000000a002' from _ids where k = 'ta';
insert into companies (tenant_id, legal_name, trade_name, owner_user_id)
  select v, 'Empresa Beta SA', 'Beta Co', '00000000-0000-0000-0000-00000000b001' from _ids where k = 'tb';
-- Contatos exigem membro ativo com sessão (regra da Etapa 3): inserção no contexto do responsável.
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
insert into contacts (tenant_id, first_name, email, whatsapp, source, owner_user_id)
  select v, 'Contato do Gestor', 'gestor.contato@exemplo.com', '11999990001', 'manual', '00000000-0000-0000-0000-00000000a002' from _ids where k = 'ta';
select public._test_as_db();
-- Contatos exigem membro ativo com sessão (regra da Etapa 3): inserção no contexto do responsável.
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
insert into contacts (tenant_id, first_name, whatsapp, source, owner_user_id)
  select v, 'Contato Sem WhatsApp', null, 'manual', '00000000-0000-0000-0000-00000000a002' from _ids where k = 'ta';
select public._test_as_db();
-- Contatos exigem membro ativo com sessão (regra da Etapa 3): inserção no contexto do responsável.
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
insert into contacts (tenant_id, first_name, whatsapp, source, owner_user_id)
  select v, 'Contato Beta', '11999990003', 'manual', '00000000-0000-0000-0000-00000000b001' from _ids where k = 'tb';
select public._test_as_db();

insert into _ids select 'co_gestor', id from companies where trade_name = 'Gestor Co';
insert into _ids select 'co_beta', id from companies where trade_name = 'Beta Co';
insert into _ids select 'ct_gestor', id from contacts where first_name = 'Contato do Gestor';
insert into _ids select 'ct_sem_wa', id from contacts where first_name = 'Contato Sem WhatsApp';
insert into _ids select 'ct_beta', id from contacts where first_name = 'Contato Beta';

-- Contas de WhatsApp (sem credenciais: só identificadores públicos).
insert into whatsapp_accounts (tenant_id, provider, label, phone_number_id)
  select v, 'provedor_teste', 'Atendimento A', 'pnid-a-001' from _ids where k = 'ta';
insert into whatsapp_accounts (tenant_id, provider, label, phone_number_id)
  select v, 'provedor_teste', 'Atendimento B', 'pnid-b-001' from _ids where k = 'tb';
insert into _ids select 'acc_a', id from whatsapp_accounts where phone_number_id = 'pnid-a-001';
insert into _ids select 'acc_b', id from whatsapp_accounts where phone_number_id = 'pnid-b-001';

-- ============================================================ CHAMADOS ======
-- Suporte cria chamado na própria conta.
select public._test_as_user('00000000-0000-0000-0000-00000000a005');
select lives_ok($$
  insert into tickets (tenant_id, subject, description, category, priority, company_id, contact_id, owner_user_id)
  select v, 'Assunto secreto do chamado', 'Descrição interna do cliente', 'bug', 'alta',
         (select v from _ids where k = 'co_gestor'), (select v from _ids where k = 'ct_gestor'),
         '00000000-0000-0000-0000-00000000a005'
    from _ids where k = 'ta'
$$, 'suporte cria chamado na própria conta');
select public._test_as_db();

insert into _ids select 't1', id from tickets where subject = 'Assunto secreto do chamado';
select is((select number from tickets where id = (select v from _ids where k = 't1')), 1, 'primeiro chamado da conta recebe número 1');

select public._test_as_user('00000000-0000-0000-0000-00000000a005');
select lives_ok($$
  insert into tickets (tenant_id, subject, owner_user_id)
  select v, 'Segundo chamado da conta', '00000000-0000-0000-0000-00000000a005' from _ids where k = 'ta'
$$, 'segundo chamado é criado');
select public._test_as_db();
select is((select number from tickets where subject = 'Segundo chamado da conta'), 2, 'numeração é sequencial por conta');

select public._test_as_user('00000000-0000-0000-0000-00000000b003');
select lives_ok($$
  insert into tickets (tenant_id, subject, owner_user_id)
  select v, 'Chamado da conta B', '00000000-0000-0000-0000-00000000b003' from _ids where k = 'tb'
$$, 'suporte de B cria chamado na conta B');
select public._test_as_db();
select is((select number from tickets where subject = 'Chamado da conta B'), 1, 'numeração começa em 1 em cada conta');

select public._test_as_user('00000000-0000-0000-0000-00000000a005');
select throws_ok($$
  insert into tickets (tenant_id, subject, state, owner_user_id)
  select v, 'Já resolvido', 'resolvido', '00000000-0000-0000-0000-00000000a005' from _ids where k = 'ta'
$$, '42501', null, 'cliente não define a situação na criação');
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok($$
  insert into tickets (tenant_id, subject, owner_user_id)
  select v, 'Chamado de vendedor', '00000000-0000-0000-0000-00000000a003' from _ids where k = 'ta'
$$, '42501', null, 'vendedor não cria chamado (sem permissão de suporte)');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a004');
select throws_ok($$
  insert into tickets (tenant_id, subject, owner_user_id)
  select v, 'Chamado da leitura', '00000000-0000-0000-0000-00000000a004' from _ids where k = 'ta'
$$, '42501', null, 'leitura não cria chamado');
select public._test_as_db();

-- Visibilidade por papel.
select public._test_as_user('00000000-0000-0000-0000-00000000a004');
select ok((select count(*) from tickets) >= 2, 'leitura vê os chamados da conta');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from tickets), 0, 'vendedor não vê chamados (sem o módulo suporte)');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select ok((select count(*) from tickets where subject = 'Assunto secreto do chamado') = 1, 'gestor vê chamado do suporte da equipe');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select is((select count(*)::int from tickets where tenant_id = (select v from _ids where k = 'ta')), 0, 'admin de B não vê chamados de A');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000b003');
select is((select count(*)::int from tickets where subject = 'Assunto secreto do chamado'), 0, 'suporte de B não vê chamados de A');
select public._test_as_db();

-- Situação e histórico.
select public._test_as_user('00000000-0000-0000-0000-00000000a005');
select lives_ok($$ update tickets set state = 'em_andamento' where subject = 'Assunto secreto do chamado' $$, 'suporte muda a situação para em andamento');
select lives_ok($$ update tickets set state = 'resolvido' where subject = 'Assunto secreto do chamado' $$, 'suporte resolve o chamado');
select public._test_as_db();
select ok((select resolved_at is not null from tickets where id = (select v from _ids where k = 't1')), 'resolver registra a data de resolução');
select public._test_as_user('00000000-0000-0000-0000-00000000a005');
select lives_ok($$ update tickets set state = 'fechado' where subject = 'Assunto secreto do chamado' $$, 'suporte fecha o chamado');
select public._test_as_db();
select ok((select closed_at is not null from tickets where id = (select v from _ids where k = 't1')), 'fechar registra a data de encerramento');
select public._test_as_user('00000000-0000-0000-0000-00000000a005');
select lives_ok($$ update tickets set state = 'aberto' where subject = 'Assunto secreto do chamado' $$, 'reabrir o chamado');
select public._test_as_db();
select ok((select resolved_at is null and closed_at is null from tickets where id = (select v from _ids where k = 't1')), 'reabrir limpa as datas de resolução e encerramento');
select is((select count(*)::int from ticket_history where ticket_id = (select v from _ids where k = 't1')), 5, 'cada mudança de situação gera histórico (criação + 4 mudanças)');
select ok((select changed_by from ticket_history where ticket_id = (select v from _ids where k = 't1') order by id desc limit 1) = '00000000-0000-0000-0000-00000000a005', 'histórico registra quem alterou');

select public._test_as_user('00000000-0000-0000-0000-00000000a004');
select lives_ok($$ update tickets set state = 'resolvido' where subject = 'Assunto secreto do chamado' $$, 'leitura tenta alterar: não lança erro, mas não altera');
select public._test_as_db();
select is((select state from tickets where id = (select v from _ids where k = 't1')), 'aberto', 'leitura não altera a situação do chamado');

-- Colunas protegidas e exclusão.
select public._test_as_user('00000000-0000-0000-0000-00000000a005');
select throws_ok($$ update tickets set number = 99 where subject = 'Assunto secreto do chamado' $$, '42501', null, 'número do chamado não é alterável');
select throws_ok($$ update tickets set tenant_id = (select v from _ids where k = 'tb') where subject = 'Assunto secreto do chamado' $$, '42501', null, 'tenant do chamado não é alterável');
select throws_ok($$ delete from tickets where subject = 'Assunto secreto do chamado' $$, '42501', null, 'exclusão física de chamado é bloqueada');
select throws_ok($$ update tickets set status = 'inactive' where subject = 'Assunto secreto do chamado' $$, '42501', null, 'suporte não desativa chamado (sem ação delete)');
select throws_ok($$ update tickets set company_id = (select v from _ids where k = 'co_beta') where subject = 'Assunto secreto do chamado' $$, 'P0001', null, 'empresa de outra conta não pode ser vinculada');
select public._test_as_db();

-- Gestor (equipe) desativa e reativa.
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select lives_ok($$ update tickets set status = 'inactive' where subject = 'Assunto secreto do chamado' $$, 'gestor desativa chamado da equipe');
select lives_ok($$ update tickets set status = 'active' where subject = 'Assunto secreto do chamado' $$, 'gestor reativa chamado da equipe');
select public._test_as_db();

-- Comentários: interno x público.
select public._test_as_user('00000000-0000-0000-0000-00000000a005');
select lives_ok($$
  insert into ticket_comments (tenant_id, ticket_id, body, internal)
  select v, (select v from _ids where k = 't1'), 'Nota interna: cliente pediu reembolso', true from _ids where k = 'ta'
$$, 'suporte adiciona comentário interno');
select lives_ok($$
  insert into ticket_comments (tenant_id, ticket_id, body, internal)
  select v, (select v from _ids where k = 't1'), 'Estamos analisando o caso', false from _ids where k = 'ta'
$$, 'suporte adiciona comentário público');
select public._test_as_db();
select ok((select author_id from ticket_comments where body like 'Nota interna%') = '00000000-0000-0000-0000-00000000a005', 'autor do comentário é quem está logado');

select public._test_as_user('00000000-0000-0000-0000-00000000a004');
select is((select count(*)::int from ticket_comments where internal), 0, 'leitura não vê comentário interno');
select is((select count(*)::int from ticket_comments where not internal), 1, 'leitura vê comentário público');
select throws_ok($$
  insert into ticket_comments (tenant_id, ticket_id, body, internal)
  select v, (select v from _ids where k = 't1'), 'Tentativa da leitura', false from _ids where k = 'ta'
$$, '42501', null, 'leitura não comenta');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from ticket_comments), 0, 'vendedor não lê comentários de chamados');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a005');
select throws_ok($$ update ticket_comments set body = 'Alterado' $$, '42501', null, 'comentário não pode ser alterado');
select throws_ok($$ delete from ticket_comments $$, '42501', null, 'comentário não pode ser apagado');
select public._test_as_db();

-- Isolamento de comentários e histórico entre contas.
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select is((select count(*)::int from ticket_comments), 0, 'admin de B não lê comentários de A');
select is((select count(*)::int from ticket_history where tenant_id = (select v from _ids where k = 'ta')), 0, 'admin de B não lê histórico de A');
select is((select count(*)::int from ticket_history where tenant_id = (select v from _ids where k = 'tb')), 1, 'admin de B lê o histórico da própria conta');
select public._test_as_db();

-- Auditoria: somente nomes de campos e tipos; nenhum assunto, descrição ou comentário.
select ok(exists (select 1 from audit_logs where entity = 'tickets' and action = 'ticket.created'), 'criação de chamado é auditada');
select ok(exists (select 1 from audit_logs where entity = 'tickets' and action = 'ticket.state_changed'), 'mudança de situação é auditada');
select ok(exists (select 1 from audit_logs where entity = 'tickets' and action = 'ticket.comment_added'), 'comentário é auditado pelo tipo');
select is((select count(*)::int from audit_logs where entity = 'tickets'
             and (metadata::text like '%Assunto secreto%' or metadata::text like '%Descrição interna%'
                  or metadata::text like '%reembolso%' or metadata::text like '%analisando%')),
          0, 'auditoria de chamados não guarda assunto, descrição nem texto de comentário');

-- Auditoria visível a quem enxerga o chamado (permissiva); não a quem não enxerga.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from audit_logs where entity = 'tickets'), 0, 'vendedor não lê a trilha de chamados');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select ok((select count(*) from audit_logs where entity = 'tickets') >= 1, 'gestor da equipe lê a trilha do chamado');
select public._test_as_db();

-- Contador de numeração: fechado para o cliente; função só para conta própria.
select public._test_as_user('00000000-0000-0000-0000-00000000a005');
select throws_ok($$ select count(*) from ticket_counters $$, '42501', null, 'cliente não lê o contador de numeração');
select throws_ok($$ select public.next_ticket_number((select v from _ids where k = 'tb')) $$, '42501', null, 'numeração de outra conta é recusada');
select public._test_as_db();

-- ============================================================ WHATSAPP ======
-- Contas: configuração restrita a integrações.
select public._test_as_user('00000000-0000-0000-0000-00000000a001');
select lives_ok($$
  insert into whatsapp_accounts (tenant_id, provider, label, phone_number_id)
  select v, 'provedor_teste', 'Conta extra', 'pnid-a-002' from _ids where k = 'ta'
$$, 'admin configura nova conta');
select is((select count(*)::int from whatsapp_accounts where tenant_id = (select v from _ids where k = 'ta')), 2, 'admin vê as contas da própria conta');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from whatsapp_accounts), 0, 'vendedor não vê contas de WhatsApp');
select throws_ok($$
  insert into whatsapp_accounts (tenant_id, provider, label, phone_number_id)
  select v, 'provedor_teste', 'Invasão', 'pnid-x-999' from _ids where k = 'ta'
$$, '42501', null, 'vendedor não cria conta de WhatsApp');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select is((select count(*)::int from whatsapp_accounts where phone_number_id = 'pnid-a-001'), 0, 'admin de B não vê conta de A');
select public._test_as_db();
select throws_ok($$ insert into whatsapp_accounts (tenant_id, provider, label, phone_number_id) values ((select v from _ids where k = 'ta'), 'Provedor-Com-Maiusculas', 'Inválida', 'pnid-z') $$, '23514', null, 'provedor com letras maiúsculas é recusado');

-- Consentimento e abertura de conversa.
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select throws_ok($$ select public.start_whatsapp_conversation((select v from _ids where k = 'acc_a'), (select v from _ids where k = 'ct_gestor')) $$, 'P0001', null, 'vendedor não abre conversa com contato de outro responsável');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select lives_ok($$ select public.record_whatsapp_consent((select v from _ids where k = 'ct_gestor'), 'granted', 'formulario') $$, 'gestor registra consentimento do contato');
select lives_ok($$ select public.record_whatsapp_consent((select v from _ids where k = 'ct_gestor'), 'granted', 'formulario') $$, 'registrar consentimento de novo não duplica');
select public._test_as_db();
select is((select count(*)::int from whatsapp_consents where contact_id = (select v from _ids where k = 'ct_gestor')), 1, 'consentimento tem uma única linha por contato');
select is((select count(*)::int from audit_logs where action = 'whatsapp.consent_recorded'), 2, 'cada registro de consentimento é auditado (duas chamadas nesta etapa)');
select is((select count(*)::int from audit_logs where action = 'whatsapp.consent_recorded' and metadata::text like '%11999990001%'), 0, 'auditoria do consentimento não guarda o número');

select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select lives_ok($$ select public.start_whatsapp_conversation((select v from _ids where k = 'acc_a'), (select v from _ids where k = 'ct_gestor')) $$, 'gestor abre conversa com o contato');
select public._test_as_db();
insert into _ids select 'conv', id from whatsapp_conversations where phone = '+5511999990001';
select is((select phone from whatsapp_conversations where id = (select v from _ids where k = 'conv')), '+5511999990001', 'número é normalizado para E.164 (Brasil)');

select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select is(public.start_whatsapp_conversation((select v from _ids where k = 'acc_a'), (select v from _ids where k = 'ct_gestor')), (select v from _ids where k = 'conv'), 'abrir conversa de novo devolve a conversa aberta (sem duplicar)');
select throws_ok($$ select public.start_whatsapp_conversation((select v from _ids where k = 'acc_a'), (select v from _ids where k = 'ct_sem_wa')) $$, 'P0001', null, 'contato sem WhatsApp válido não abre conversa');
select public._test_as_db();

-- Envio: regras de consentimento, janela e idempotência.
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select public._test_as_db();

-- Ingestão de webhook (service_role): evento de entrada cria mensagem e abre a janela de 24 h.
select is(public.ingest_whatsapp_event('provedor_teste', 'evt-0001', 'pnid-a-001', 'inbound_message', '+5511999990001', 'msg-in-0001', 'Oi, preciso de ajuda', now(), null),
          'processed', 'evento de entrada é processado');
select is(public.ingest_whatsapp_event('provedor_teste', 'evt-0001', 'pnid-a-001', 'inbound_message', '+5511999990001', 'msg-in-0001', 'Oi, preciso de ajuda', now(), null),
          'duplicate', 'mesmo evento recebido de novo é ignorado (idempotência do evento)');
select is(public.ingest_whatsapp_event('provedor_teste', 'evt-0002', 'pnid-a-001', 'inbound_message', '+5511999990001', 'msg-in-0001', 'Oi, preciso de ajuda', now(), null),
          'duplicate', 'mesma mensagem com outro ID de evento não gera segunda mensagem');
select is((select count(*)::int from whatsapp_messages where external_id = 'msg-in-0001'), 1, 'mensagem de entrada aparece uma única vez');
select is(public.ingest_whatsapp_event('provedor_teste', 'evt-0003', 'pnid-desconhecido', 'inbound_message', '+5511999990001', 'msg-in-0002', 'x', now(), null),
          'ignored', 'evento de conta desconhecida é ignorado');
select is(public.ingest_whatsapp_event('provedor_teste', 'evt-0004', 'pnid-a-001', 'inbound_message', 'telefone-invalido', 'msg-in-0003', 'x', now(), null),
          'rejected', 'telefone fora do E.164 é recusado');
select is((select count(*)::int from whatsapp_conversations where phone = '+5511999990001' and state = 'open'), 1, 'entrada usa a conversa aberta existente (uma só)');
select is((select count(*)::int from whatsapp_webhook_events where external_event_id = 'evt-0001' and outcome = 'processed'), 1, 'evento registra o resultado');
select ok(not exists (select 1 from information_schema.columns where table_name = 'whatsapp_webhook_events' and column_name in ('body', 'payload', 'raw')), 'tabela de eventos não tem colunas de conteúdo ou payload');

select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select ok((select unread and last_inbound_at is not null from whatsapp_conversations where id = (select v from _ids where k = 'conv')), 'entrada marca a conversa como não lida e abre a janela');
select lives_ok($$ select public.record_whatsapp_consent((select v from _ids where k = 'ct_gestor'), 'revoked', 'outro') $$, 'gestor revoga o consentimento');
select throws_ok($$ select public.queue_whatsapp_message((select v from _ids where k = 'conv'), 'Olá! Vamos ajudar.', 'chave-envio-0005') $$,
                 'P0001', 'Sem consentimento (opt-in) registrado para este contato', 'contato revogado não recebe envio');
select lives_ok($$ select public.record_whatsapp_consent((select v from _ids where k = 'ct_gestor'), 'granted', 'formulario') $$, 'gestor concede consentimento de novo');
select lives_ok($$ select public.queue_whatsapp_message((select v from _ids where k = 'conv'), 'Olá! Vamos ajudar.', 'chave-envio-0001') $$, 'resposta dentro da janela é enfileirada');
select is(public.queue_whatsapp_message((select v from _ids where k = 'conv'), 'Olá! Vamos ajudar.', 'chave-envio-0001'),
          (select id from whatsapp_messages where client_key = 'chave-envio-0001'), 'repetir a mesma chave de envio devolve a mesma mensagem');
select public._test_as_db();
select is((select count(*)::int from whatsapp_messages where client_key = 'chave-envio-0001'), 1, 'chave de envio não gera mensagem duplicada');
select is((select status from whatsapp_messages where client_key = 'chave-envio-0001'), 'queued', 'mensagem de saída nasce na fila');
select is((select count(*)::int from audit_logs where action = 'whatsapp.message_queued' and metadata::text like '%Olá%'), 0, 'auditoria do envio não guarda o texto');
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select throws_ok($$ select public.queue_whatsapp_message((select v from _ids where k = 'conv'), repeat('x', 4097), 'chave-envio-0002') $$, '23514', null, 'mensagem acima de 4096 caracteres é recusada');
select public._test_as_db();

-- Fora da janela: sem mensagem recebida há mais de 24 h.
select public._test_as_db();
update whatsapp_conversations set last_inbound_at = now() - interval '25 hours' where id = (select v from _ids where k = 'conv');
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select throws_ok($$ select public.queue_whatsapp_message((select v from _ids where k = 'conv'), 'Fora da janela', 'chave-envio-0003') $$,
                 'P0001', 'Fora da janela de 24 horas: somente modelo aprovado (não disponível nesta etapa)', 'envio fora da janela de 24 horas é recusado');
select public._test_as_db();
update whatsapp_conversations set last_inbound_at = now() where id = (select v from _ids where k = 'conv');

-- Mensagens: sem escrita direta; leitura só para quem vê a conversa.
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select throws_ok($$ insert into whatsapp_messages (tenant_id, conversation_id, account_id, direction, body, status)
                    select v, (select v from _ids where k = 'conv'), (select v from _ids where k = 'acc_a'), 'out', 'Direto', 'queued' from _ids where k = 'ta' $$,
                 '42501', null, 'mensagem não pode ser inserida diretamente');
select throws_ok($$ update whatsapp_messages set body = 'Alterada' $$, '42501', null, 'mensagem não pode ser alterada');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a003');
select is((select count(*)::int from whatsapp_messages), 0, 'vendedor não lê mensagens de conversa de outro responsável');
select is((select count(*)::int from whatsapp_conversations), 0, 'vendedor não vê conversas de outro responsável');
select public._test_as_db();
select public._test_as_user('00000000-0000-0000-0000-00000000a004');
select ok((select count(*) from whatsapp_messages) >= 1, 'leitura vê mensagens da conta');
select lives_ok($$ update whatsapp_conversations set unread = false $$, 'leitura não altera conversas (sem erro, sem efeito)');
select public._test_as_db();
select ok((select unread from whatsapp_conversations where id = (select v from _ids where k = 'conv')), 'leitura não marcou a conversa como lida');
select public._test_as_user('00000000-0000-0000-0000-00000000b001');
select is((select count(*)::int from whatsapp_messages), 0, 'admin de B não lê mensagens de A');
select is((select count(*)::int from whatsapp_conversations), 0, 'admin de B não lê conversas de A');
select public._test_as_db();

-- Encerrar, reabrir e unicidade de conversa aberta.
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select lives_ok($$ update whatsapp_conversations set state = 'closed' where id = (select v from _ids where k = 'conv') $$, 'gestor encerra a conversa');
select throws_ok($$ select public.queue_whatsapp_message((select v from _ids where k = 'conv'), 'Conversa fechada', 'chave-envio-0004') $$, 'P0001', null, 'conversa encerrada não recebe envio');
select lives_ok($$ select public.start_whatsapp_conversation((select v from _ids where k = 'acc_a'), (select v from _ids where k = 'ct_gestor')) $$, 'nova conversa com o mesmo contato após encerrar');
select throws_ok($$ update whatsapp_conversations set state = 'open' where id = (select v from _ids where k = 'conv') $$, 'P0001', null, 'não reabre se já existe conversa aberta com o número');
select public._test_as_db();

select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select lives_ok($$ update whatsapp_conversations set tags = array['lead-quente', 'suporte'] where id = (select v from _ids where k = 'conv') $$, 'gestor adiciona tags à conversa');
select throws_ok($$ update whatsapp_conversations set tags = array['Tag Invalida'] where id = (select v from _ids where k = 'conv') $$, '23514', null, 'tag inválida é recusada');
select throws_ok($$ update whatsapp_conversations set phone = '+5500000000000' where id = (select v from _ids where k = 'conv') $$, '42501', null, 'número da conversa não é alterável');
select public._test_as_db();

-- Auditoria de conversas: nomes de campos, nunca o conteúdo das mensagens.
select ok(exists (select 1 from audit_logs where action = 'whatsapp.conversation_closed'), 'encerramento de conversa é auditado');
select ok(exists (select 1 from audit_logs where action = 'whatsapp.conversation_started'), 'abertura de conversa é auditada');
select is((select count(*)::int from audit_logs where entity = 'whatsapp_conversations' and metadata::text like '%Olá%'), 0, 'auditoria de conversas não guarda o texto das mensagens');

-- Ingestão: somente service_role. Usuários e anônimos não executam; a função não é lida como tabela.
select ok(not exists (select 1 from information_schema.routine_privileges
                      where routine_name = 'ingest_whatsapp_event' and grantee in ('PUBLIC', 'anon', 'authenticated')),
          'ingestão não é executável por anon, authenticated nem PUBLIC');
select ok(exists (select 1 from information_schema.routine_privileges
                  where routine_name = 'ingest_whatsapp_event' and grantee = 'service_role'),
          'ingestão é executável pelo service_role');
select public._test_as_user('00000000-0000-0000-0000-00000000a002');
select throws_ok($$ select public.ingest_whatsapp_event('provedor_teste', 'evt-falso', 'pnid-a-001', 'inbound_message', '+5511999990001', 'msg-falsa', 'x', now(), null) $$, '42501', null, 'usuário autenticado não chama a ingestão');
select throws_ok($$ select count(*) from whatsapp_webhook_events $$, '42501', null, 'usuário não lê os eventos de webhook');
select public._test_as_db();

-- Status de entrega: avança em ordem e não volta.
select is(public.ingest_whatsapp_event('provedor_teste', 'evt-st-1', 'pnid-a-001', 'status_update', null, 'msg-out-inexistente', null, now(), 'delivered'),
          'ignored', 'status de mensagem desconhecida é ignorado');

select finish();
rollback;
