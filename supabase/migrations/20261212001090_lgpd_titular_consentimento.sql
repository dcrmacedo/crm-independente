-- =============================================================================
-- Etapa 09 — LGPD (migration 1090): consentimentos e base legal por contato, direitos do titular
-- (exportação, exclusão lógica e anonimização) com registro, sem DELETE físico.
--
-- Regras:
--   * Todas as escritas são feitas por funções. Clientes só leem (RLS) e não têm DML direto.
--   * Operações do titular exigem administration.admin (encarregado/administrador da conta).
--   * record_contact_consent exige contacts.edit no escopo do contato.
--   * Nada de valores sensíveis na auditoria: só ação, entidade, identificador e contagens.
--   * Anonimização: remove dados pessoais do contato e das conversas/mensagens. Não apaga
--     histórico comercial (oportunidades, chamados), que é retido por obrigação/contrato; o texto
--     livre desses registros fica para revisão do encarregado (ver README).
-- =============================================================================

-- ---------------------------------------------------------------- colunas de controle em contacts ---
-- Sem grant de escrita para clientes: são preenchidas só pelas funções abaixo.
alter table public.contacts
  add column if not exists deleted_at timestamptz,
  add column if not exists anonymized_at timestamptz;

alter table public.contacts
  drop constraint if exists contacts_anonymized_inactive_key;
alter table public.contacts
  add constraint contacts_anonymized_inactive_key
  check (anonymized_at is null or (status = 'inactive' and deleted_at is not null));

-- ---------------------------------------------------------------- consentimento e base legal ---
create table if not exists public.contact_consents (
  tenant_id     uuid not null references public.tenants (id),
  contact_id    uuid not null,
  purpose       text not null check (purpose in ('comercial', 'marketing', 'atendimento')),
  legal_basis   text not null check (legal_basis in ('consentimento', 'execucao_contrato', 'legitimo_interesse', 'obrigacao_legal')),
  status        text not null check (status in ('granted', 'revoked')),
  source        text not null check (source in ('formulario', 'presencial', 'importacao', 'outro')),
  recorded_by   uuid references auth.users (id) on delete set null,
  recorded_at   timestamptz not null default now(),
  primary key (tenant_id, contact_id, purpose),
  foreign key (tenant_id, contact_id) references public.contacts (tenant_id, id)
);

create index if not exists contact_consents_tenant_idx on public.contact_consents (tenant_id, contact_id);

-- ---------------------------------------------------------------- registro de direitos do titular ---
-- Cada operação do titular deixa um registro sem dados pessoais (só o identificador do contato e a justificativa).
create table if not exists public.lgpd_requests (
  id            bigint generated always as identity primary key,
  tenant_id     uuid not null references public.tenants (id),
  contact_id    uuid not null,
  kind          text not null check (kind in ('exportacao', 'exclusao_logica', 'anonimizacao')),
  reason        text not null check (char_length(trim(reason)) between 10 and 500),
  counts        jsonb not null default '{}'::jsonb check (jsonb_typeof(counts) = 'object'),
  requested_by  uuid,
  created_at    timestamptz not null default now(),
  foreign key (tenant_id, contact_id) references public.contacts (tenant_id, id)
);

create index if not exists lgpd_requests_tenant_idx on public.lgpd_requests (tenant_id, created_at desc);

-- ---------------------------------------------------------------- RLS ---
alter table public.contact_consents enable row level security;
alter table public.lgpd_requests enable row level security;

-- Acesso ao contato (própria carteira, equipe ou empresa), a partir do dono do contato.
-- SECURITY DEFINER só para ler o dono do contato; a decisão de escopo usa can_access_record.
create or replace function public.contact_access(p_tenant uuid, p_contact uuid, p_action text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.contacts c
    where c.id = p_contact and c.tenant_id = p_tenant
      and public.can_access_record(c.tenant_id, c.owner_user_id, 'contacts', p_action)
  );
$$;

drop policy if exists contact_consents_select on public.contact_consents;
create policy contact_consents_select on public.contact_consents for select to authenticated
  using (public.is_active_member(tenant_id) and public.contact_access(tenant_id, contact_id, 'view'));

drop policy if exists lgpd_requests_select on public.lgpd_requests;
create policy lgpd_requests_select on public.lgpd_requests for select to authenticated
  using (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'administration', 'admin'));

revoke all on public.contact_consents from anon, authenticated;
revoke all on public.lgpd_requests from anon, authenticated;
grant select on public.contact_consents to authenticated;
grant select on public.lgpd_requests to authenticated;

-- ---------------------------------------------------------------- exceção controlada no gatilho de conversas ---
-- A anonimização troca o telefone da conversa por um valor neutro. O gatilho só aceita isso quando a
-- variável de transação crm.lgpd_anonymizing estiver ligada, o que só a função de anonimização faz.
create or replace function public.whatsapp_conversations_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('crm.lgpd_anonymizing', true), '') = 'on' then
    return new;
  end if;
  if new.tenant_id <> old.tenant_id or new.account_id <> old.account_id or new.phone <> old.phone
     or new.contact_id is distinct from old.contact_id or new.company_id is distinct from old.company_id then
    raise exception 'Campos de identificação da conversa não podem ser alterados' using errcode = 'P0001';
  end if;
  if new.ticket_id is distinct from old.ticket_id and new.ticket_id is not null
     and not exists (select 1 from public.tickets t where t.id = new.ticket_id and t.tenant_id = new.tenant_id) then
    raise exception 'Chamado vinculado não encontrado ou sem acesso' using errcode = 'P0001';
  end if;
  if new.state = 'open' and old.state <> 'open' and exists (
       select 1 from public.whatsapp_conversations c
        where c.tenant_id = new.tenant_id and c.account_id = new.account_id
          and c.phone = new.phone and c.state = 'open' and c.id <> new.id) then
    raise exception 'Já existe conversa aberta com este número nesta conta' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------- funções internas ---
-- Guarda do titular: administrador, contato da conta, justificativa obrigatória e contato ainda não anonimizado.
create or replace function public.lgpd_guard(p_tenant uuid, p_contact uuid, p_reason text, p_need_active boolean)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_tenant is null or not public.has_permission(p_tenant, 'administration', 'admin') then
    raise exception 'Sem permissão para tratar direitos do titular' using errcode = '42501';
  end if;
  if char_length(trim(coalesce(p_reason, ''))) < 10 then
    raise exception 'Informe a justificativa (mínimo de 10 caracteres)' using errcode = '22023';
  end if;
  if not exists (select 1 from public.contacts c where c.id = p_contact and c.tenant_id = p_tenant) then
    raise exception 'Contato não encontrado nesta conta' using errcode = 'P0002';
  end if;
  if p_need_active and exists (select 1 from public.contacts c where c.id = p_contact and c.anonymized_at is not null) then
    raise exception 'Contato já anonimizado' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function public.lgpd_guard(uuid, uuid, text, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------- funções públicas do módulo ---
-- Registrar consentimento (contacts.edit no escopo do contato). Só valores de domínio, sem texto livre.
create or replace function public.record_contact_consent(
  p_tenant uuid, p_contact uuid, p_purpose text, p_legal_basis text, p_status text, p_source text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_tenant is null or not public.is_active_member(p_tenant) then
    raise exception 'Sem acesso à conta' using errcode = '42501';
  end if;
  if not public.contact_access(p_tenant, p_contact, 'edit') then
    raise exception 'Sem permissão para registrar consentimento deste contato' using errcode = '42501';
  end if;
  if exists (select 1 from public.contacts c where c.id = p_contact and c.anonymized_at is not null) then
    raise exception 'Contato anonimizado não recebe novos registros' using errcode = 'P0001';
  end if;
  insert into public.contact_consents (tenant_id, contact_id, purpose, legal_basis, status, source, recorded_by, recorded_at)
  values (p_tenant, p_contact, p_purpose, p_legal_basis, p_status, p_source, auth.uid(), now())
  on conflict (tenant_id, contact_id, purpose) do update
    set legal_basis = excluded.legal_basis, status = excluded.status, source = excluded.source,
        recorded_by = excluded.recorded_by, recorded_at = excluded.recorded_at;
  perform public.record_audit(p_tenant, 'contact.consent_recorded', 'contacts', p_contact::text,
    jsonb_build_object('purpose', p_purpose, 'status', p_status, 'legal_basis', p_legal_basis));
end;
$$;

-- Exportação dos dados do titular (portabilidade). Devolve JSON ao administrador e registra a operação.
create or replace function public.lgpd_export_contact(p_tenant uuid, p_contact uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
  v_counts jsonb;
begin
  perform public.lgpd_guard(p_tenant, p_contact, p_reason, false);

  v := jsonb_build_object(
    'contato', (select to_jsonb(c) from (
        select id, first_name, last_name, email, phone, whatsapp, job_title, company_id, department,
               source, notes, tags, status, created_at, updated_at, deleted_at, anonymized_at
        from public.contacts where id = p_contact and tenant_id = p_tenant) c),
    'consentimentos', coalesce((select jsonb_agg(jsonb_build_object(
        'finalidade', k.purpose, 'base_legal', k.legal_basis, 'status', k.status,
        'origem', k.source, 'registrado_em', k.recorded_at) order by k.purpose)
        from public.contact_consents k where k.tenant_id = p_tenant and k.contact_id = p_contact), '[]'::jsonb),
    'consentimento_whatsapp', coalesce((select jsonb_agg(jsonb_build_object(
        'status', w.status, 'origem', w.source, 'registrado_em', w.recorded_at))
        from public.whatsapp_consents w where w.tenant_id = p_tenant and w.contact_id = p_contact), '[]'::jsonb),
    'oportunidades', coalesce((select jsonb_agg(jsonb_build_object(
        'titulo', o.title, 'valor', o.value, 'resultado', o.outcome, 'criada_em', o.created_at))
        from public.opportunities o where o.tenant_id = p_tenant and o.contact_id = p_contact), '[]'::jsonb),
    'chamados', coalesce((select jsonb_agg(jsonb_build_object(
        'numero', t.number, 'assunto', t.subject, 'descricao', t.description, 'situacao', t.state,
        'criado_em', t.created_at))
        from public.tickets t where t.tenant_id = p_tenant and t.contact_id = p_contact), '[]'::jsonb),
    'tarefas', coalesce((select jsonb_agg(jsonb_build_object(
        'titulo', k.title, 'descricao', k.description, 'situacao', k.state, 'prazo', k.due_at))
        from public.tasks k where k.tenant_id = p_tenant and k.contact_id = p_contact), '[]'::jsonb),
    'conversas', coalesce((select jsonb_agg(jsonb_build_object(
        'telefone', c.phone, 'situacao', c.state, 'criada_em', c.created_at,
        'mensagens', coalesce((select jsonb_agg(jsonb_build_object(
            'direcao', m.direction, 'texto', m.body, 'ocorrida_em', m.occurred_at)
            order by m.occurred_at) from public.whatsapp_messages m
            where m.tenant_id = p_tenant and m.conversation_id = c.id), '[]'::jsonb)))
        from public.whatsapp_conversations c where c.tenant_id = p_tenant and c.contact_id = p_contact), '[]'::jsonb),
    'historico_auditoria', coalesce((select jsonb_agg(jsonb_build_object(
        'acao', a.action, 'registrado_em', a.created_at) order by a.created_at)
        from public.audit_logs a where a.tenant_id = p_tenant and a.entity = 'contacts' and a.entity_id = p_contact::text), '[]'::jsonb)
  );

  v_counts := jsonb_build_object(
    'consentimentos', jsonb_array_length(v -> 'consentimentos'),
    'oportunidades', jsonb_array_length(v -> 'oportunidades'),
    'chamados', jsonb_array_length(v -> 'chamados'),
    'tarefas', jsonb_array_length(v -> 'tarefas'),
    'conversas', jsonb_array_length(v -> 'conversas'),
    'auditoria', jsonb_array_length(v -> 'historico_auditoria'));

  insert into public.lgpd_requests (tenant_id, contact_id, kind, reason, counts, requested_by)
  values (p_tenant, p_contact, 'exportacao', trim(p_reason), v_counts, auth.uid());
  perform public.record_audit(p_tenant, 'lgpd.exported', 'contacts', p_contact::text, v_counts);
  return v;
end;
$$;

-- Exclusão lógica: marca o contato como excluído e inativo. Não apaga nenhuma linha.
create or replace function public.lgpd_delete_contact(p_tenant uuid, p_contact uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.lgpd_guard(p_tenant, p_contact, p_reason, true);
  if exists (select 1 from public.contacts c where c.id = p_contact and c.deleted_at is not null) then
    raise exception 'Contato já excluído logicamente' using errcode = 'P0001';
  end if;
  update public.contacts
     set deleted_at = now(), status = 'inactive'
   where id = p_contact and tenant_id = p_tenant;
  insert into public.lgpd_requests (tenant_id, contact_id, kind, reason, counts, requested_by)
  values (p_tenant, p_contact, 'exclusao_logica', trim(p_reason), '{}'::jsonb, auth.uid());
  perform public.record_audit(p_tenant, 'lgpd.deleted', 'contacts', p_contact::text, '{}'::jsonb);
end;
$$;

-- Anonimização irreversível dos dados pessoais do contato, das conversas e das mensagens.
create or replace function public.lgpd_anonymize_contact(p_tenant uuid, p_contact uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_messages integer;
  v_conversations integer;
  v_counts jsonb;
begin
  perform public.lgpd_guard(p_tenant, p_contact, p_reason, true);

  -- Exceção controlada para a troca do telefone das conversas (apenas nesta transação).
  perform set_config('crm.lgpd_anonymizing', 'on', true);

  update public.whatsapp_messages m
     set body = '[mensagem removida por solicitação do titular]'
    from public.whatsapp_conversations c
   where c.id = m.conversation_id and c.tenant_id = m.tenant_id
     and c.tenant_id = p_tenant and c.contact_id = p_contact;
  get diagnostics v_messages = row_count;

  update public.whatsapp_conversations
     set phone = '+10000000000', state = 'closed'
   where tenant_id = p_tenant and contact_id = p_contact;
  get diagnostics v_conversations = row_count;

  -- Encerra a exceção já na própria função: sem isso ela valeria até o fim da transação.
  perform set_config('crm.lgpd_anonymizing', 'off', true);

  update public.contacts
     set first_name = 'Anonimizado', last_name = null, email = null, phone = null, whatsapp = null,
         job_title = null, department = null, notes = null, tags = '{}', status = 'inactive',
         deleted_at = coalesce(deleted_at, now()), anonymized_at = now()
   where id = p_contact and tenant_id = p_tenant;

  v_counts := jsonb_build_object('mensagens', v_messages, 'conversas', v_conversations);
  insert into public.lgpd_requests (tenant_id, contact_id, kind, reason, counts, requested_by)
  values (p_tenant, p_contact, 'anonimizacao', trim(p_reason), v_counts, auth.uid());
  perform public.record_audit(p_tenant, 'lgpd.anonymized', 'contacts', p_contact::text, v_counts);
  return v_counts;
end;
$$;

-- ---------------------------------------------------------------- permissões de execução ---
revoke all on function public.contact_access(uuid, uuid, text) from public, anon;
revoke all on function public.record_contact_consent(uuid, uuid, text, text, text, text) from public, anon;
revoke all on function public.lgpd_export_contact(uuid, uuid, text) from public, anon;
revoke all on function public.lgpd_delete_contact(uuid, uuid, text) from public, anon;
revoke all on function public.lgpd_anonymize_contact(uuid, uuid, text) from public, anon;
grant execute on function public.contact_access(uuid, uuid, text) to authenticated;
grant execute on function public.record_contact_consent(uuid, uuid, text, text, text, text) to authenticated;
grant execute on function public.lgpd_export_contact(uuid, uuid, text) to authenticated;
grant execute on function public.lgpd_delete_contact(uuid, uuid, text) to authenticated;
grant execute on function public.lgpd_anonymize_contact(uuid, uuid, text) to authenticated;
