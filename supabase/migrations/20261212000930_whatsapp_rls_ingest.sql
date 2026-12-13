-- =============================================================================
-- Etapa 05 — WhatsApp: RLS, integridade, auditoria (sem conteúdo), RPCs de envio e
-- consentimento e ingestão idempotente de webhooks (somente service_role).
-- Incremental: não remove nem enfraquece políticas existentes.
-- =============================================================================

-- Preenche created_by/updated_by a partir da sessão (invoker).
create or replace function public.whatsapp_set_actor()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
  end if;
  new.updated_by := auth.uid();
  return new;
end;
$$;

create trigger whatsapp_accounts_set_actor
  before insert or update on public.whatsapp_accounts
  for each row execute function public.whatsapp_set_actor();
create trigger whatsapp_conversations_set_actor
  before insert or update on public.whatsapp_conversations
  for each row execute function public.whatsapp_set_actor();

-- Auditoria de contas: somente nomes de campos (rótulo e identificador público, nunca segredos).
create or replace function public.whatsapp_accounts_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fields text[] := '{}';
begin
  if tg_op = 'INSERT' then
    perform public.record_audit(new.tenant_id, 'whatsapp.account_created', 'whatsapp_accounts', new.id::text,
                                jsonb_build_object('op', 'INSERT'));
    return new;
  end if;
  select coalesce(array_agg(n.key order by n.key), '{}')
    into v_fields
  from jsonb_each(to_jsonb(new)) n
  join jsonb_each(to_jsonb(old)) o on o.key = n.key
  where n.value is distinct from o.value and n.key not in ('updated_at', 'updated_by');
  if cardinality(v_fields) > 0 then
    perform public.record_audit(new.tenant_id,
      case when new.status is distinct from old.status then 'whatsapp.account_status_changed'
           else 'whatsapp.account_updated' end,
      'whatsapp_accounts', new.id::text, jsonb_build_object('op', 'UPDATE', 'fields', to_jsonb(v_fields)));
  end if;
  return new;
end;
$$;

create trigger whatsapp_accounts_audit
  after insert or update on public.whatsapp_accounts
  for each row execute function public.whatsapp_accounts_audit();

-- Conversas: integridade de transição e auditoria por nome de campo (nunca o conteúdo).
create or replace function public.whatsapp_conversations_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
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

create trigger whatsapp_conversations_before_update
  before update on public.whatsapp_conversations
  for each row execute function public.whatsapp_conversations_before_update();

create or replace function public.whatsapp_conversations_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fields text[] := '{}';
  v_action text;
begin
  select coalesce(array_agg(n.key order by n.key), '{}')
    into v_fields
  from jsonb_each(to_jsonb(new)) n
  join jsonb_each(to_jsonb(old)) o on o.key = n.key
  where n.value is distinct from o.value
    and n.key not in ('updated_at', 'updated_by', 'last_message_at', 'last_inbound_at');
  if cardinality(v_fields) = 0 then
    return new;
  end if;
  v_action := case
    when new.state is distinct from old.state and new.state = 'closed' then 'whatsapp.conversation_closed'
    when new.state is distinct from old.state then 'whatsapp.conversation_reopened'
    when new.owner_user_id is distinct from old.owner_user_id then 'whatsapp.conversation_assigned'
    else 'whatsapp.conversation_updated'
  end;
  perform public.record_audit(new.tenant_id, v_action, 'whatsapp_conversations', new.id::text,
                              jsonb_build_object('op', 'UPDATE', 'fields', to_jsonb(v_fields)));
  return new;
end;
$$;

create trigger whatsapp_conversations_audit
  after update on public.whatsapp_conversations
  for each row execute function public.whatsapp_conversations_audit();

-- -----------------------------------------------------------------------------
-- RPCs de uso pelos usuários (security definer, com checagens explícitas de escopo)
-- -----------------------------------------------------------------------------

-- Abre (ou reutiliza) a conversa aberta de um contato numa conta conectada.
create or replace function public.start_whatsapp_conversation(p_account uuid, p_contact uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acc public.whatsapp_accounts%rowtype;
  v_contact public.contacts%rowtype;
  v_phone text;
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sessão obrigatória' using errcode = '42501';
  end if;
  select * into v_acc from public.whatsapp_accounts where id = p_account;
  if not found or v_acc.status <> 'active' then
    raise exception 'Conta de WhatsApp indisponível' using errcode = 'P0001';
  end if;
  if not public.is_active_member(v_acc.tenant_id) then
    raise exception 'Sem acesso à conta' using errcode = '42501';
  end if;
  select * into v_contact from public.contacts where id = p_contact and tenant_id = v_acc.tenant_id;
  if not found or not public.can_access_record(v_contact.tenant_id, v_contact.owner_user_id, 'inbox', 'create') then
    raise exception 'Contato não encontrado ou sem acesso' using errcode = 'P0001';
  end if;
  v_phone := public.to_e164(v_contact.whatsapp);
  if v_phone is null then
    raise exception 'Contato sem WhatsApp válido cadastrado' using errcode = 'P0001';
  end if;

  select c.id into v_id from public.whatsapp_conversations c
   where c.tenant_id = v_acc.tenant_id and c.account_id = v_acc.id and c.phone = v_phone and c.state = 'open';
  if found then
    return v_id;
  end if;

  insert into public.whatsapp_conversations (tenant_id, account_id, contact_id, company_id, phone, owner_user_id)
  values (v_acc.tenant_id, v_acc.id, v_contact.id, v_contact.company_id, v_phone, auth.uid())
  returning id into v_id;

  perform public.record_audit(v_acc.tenant_id, 'whatsapp.conversation_started', 'whatsapp_conversations',
                              v_id::text, '{}'::jsonb);
  return v_id;
end;
$$;

-- Registra o consentimento (opt-in) de um contato. Sem registro = sem consentimento.
create or replace function public.record_whatsapp_consent(p_contact uuid, p_status text, p_source text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_contact public.contacts%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Sessão obrigatória' using errcode = '42501';
  end if;
  select * into v_contact from public.contacts where id = p_contact;
  if not found or not public.is_active_member(v_contact.tenant_id)
     or not public.can_access_record(v_contact.tenant_id, v_contact.owner_user_id, 'inbox', 'edit') then
    raise exception 'Contato não encontrado ou sem acesso' using errcode = 'P0001';
  end if;
  insert into public.whatsapp_consents (tenant_id, contact_id, status, source, recorded_by, recorded_at)
  values (v_contact.tenant_id, v_contact.id, p_status, p_source, auth.uid(), now())
  on conflict (tenant_id, contact_id) do update
     set status = excluded.status, source = excluded.source,
         recorded_by = excluded.recorded_by, recorded_at = excluded.recorded_at;
  perform public.record_audit(v_contact.tenant_id, 'whatsapp.consent_recorded', 'contacts',
                              v_contact.id::text, jsonb_build_object('status', p_status));
end;
$$;

-- Enfileira uma mensagem de saída. Regras: conversa aberta, consentimento concedido,
-- janela de 24 horas desde a última mensagem recebida e idempotência por chave de envio.
create or replace function public.queue_whatsapp_message(p_conversation uuid, p_body text, p_client_key text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conv public.whatsapp_conversations%rowtype;
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sessão obrigatória' using errcode = '42501';
  end if;
  select * into v_conv from public.whatsapp_conversations where id = p_conversation for update;
  if not found or not public.is_active_member(v_conv.tenant_id)
     or not public.can_access_record(v_conv.tenant_id, v_conv.owner_user_id, 'inbox', 'edit') then
    raise exception 'Conversa não encontrada ou sem acesso' using errcode = 'P0001';
  end if;

  -- Idempotência: repetir a mesma chave devolve a mensagem já criada, sem duplicar.
  if p_client_key is not null then
    select m.id into v_id from public.whatsapp_messages m
     where m.tenant_id = v_conv.tenant_id and m.client_key = p_client_key;
    if found then
      return v_id;
    end if;
  end if;

  if v_conv.state <> 'open' then
    raise exception 'Conversa encerrada: reabra antes de enviar' using errcode = 'P0001';
  end if;
  if v_conv.contact_id is null then
    raise exception 'Conversa sem contato vinculado: consentimento não verificável' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.whatsapp_consents k
                  where k.tenant_id = v_conv.tenant_id and k.contact_id = v_conv.contact_id and k.status = 'granted') then
    raise exception 'Sem consentimento (opt-in) registrado para este contato' using errcode = 'P0001';
  end if;
  if v_conv.last_inbound_at is null or v_conv.last_inbound_at < now() - interval '24 hours' then
    raise exception 'Fora da janela de 24 horas: somente modelo aprovado (não disponível nesta etapa)'
      using errcode = 'P0001';
  end if;

  insert into public.whatsapp_messages (tenant_id, conversation_id, account_id, direction, body, status, client_key, created_by)
  values (v_conv.tenant_id, v_conv.id, v_conv.account_id, 'out', p_body, 'queued', p_client_key, auth.uid())
  returning id into v_id;

  update public.whatsapp_conversations set last_message_at = now() where id = v_conv.id;

  -- Auditoria sem o texto da mensagem.
  perform public.record_audit(v_conv.tenant_id, 'whatsapp.message_queued', 'whatsapp_conversations',
                              v_conv.id::text, jsonb_build_object('direction', 'out'));
  return v_id;
end;
$$;

-- -----------------------------------------------------------------------------
-- Ingestão de webhook: SOMENTE service_role. Idempotente por (provedor, ID do evento)
-- e por (conta, ID da mensagem). Não grava o corpo do evento, só metadados.
-- -----------------------------------------------------------------------------
create or replace function public.ingest_whatsapp_event(
  p_provider text,
  p_external_event_id text,
  p_phone_number_id text,
  p_kind text,
  p_from_phone text,
  p_external_message_id text,
  p_body text,
  p_occurred_at timestamptz,
  p_status text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_id bigint;
  v_acc public.whatsapp_accounts%rowtype;
  v_outcome text := 'rejected';
  v_conv_id uuid;
  v_msg_id uuid;
  v_contact_id uuid;
  v_company_id uuid;
  v_owner uuid;
  v_old_status text;
  v_when timestamptz := coalesce(p_occurred_at, now());
  v_rank_old integer;
  v_rank_new integer;
begin
  insert into public.whatsapp_webhook_events (provider, external_event_id)
  values (p_provider, p_external_event_id)
  on conflict (provider, external_event_id) do nothing
  returning id into v_event_id;
  if v_event_id is null then
    return 'duplicate';
  end if;

  select * into v_acc from public.whatsapp_accounts
   where provider = p_provider and phone_number_id = p_phone_number_id;
  if not found or v_acc.status <> 'active' then
    update public.whatsapp_webhook_events set outcome = 'ignored' where id = v_event_id;
    return 'ignored';
  end if;
  update public.whatsapp_webhook_events set account_id = v_acc.id where id = v_event_id;

  if p_kind = 'inbound_message' then
    if p_from_phone is null or p_from_phone !~ '^\+[1-9][0-9]{7,14}$'
       or p_external_message_id is null or char_length(p_external_message_id) not between 1 and 128
       or p_body is null or char_length(p_body) not between 1 and 4096 then
      v_outcome := 'rejected';
    else
      -- Vincula ao contato ativo com o mesmo número (E.164); sem contato, a conversa fica sem vínculo.
      select c.id, c.company_id, c.owner_user_id into v_contact_id, v_company_id, v_owner
        from public.contacts c
       where c.tenant_id = v_acc.tenant_id and c.status = 'active' and public.to_e164(c.whatsapp) = p_from_phone
       order by c.created_at limit 1;

      select c.id into v_conv_id from public.whatsapp_conversations c
       where c.tenant_id = v_acc.tenant_id and c.account_id = v_acc.id and c.phone = p_from_phone and c.state = 'open';
      if not found then
        insert into public.whatsapp_conversations (tenant_id, account_id, contact_id, company_id, phone,
                                                   owner_user_id, unread, last_inbound_at, last_message_at)
        values (v_acc.tenant_id, v_acc.id, v_contact_id, v_company_id, p_from_phone,
                v_owner, true, v_when, v_when)
        returning id into v_conv_id;
      end if;

      insert into public.whatsapp_messages (tenant_id, conversation_id, account_id, direction, body, status,
                                            external_id, occurred_at, status_at)
      values (v_acc.tenant_id, v_conv_id, v_acc.id, 'in', p_body, 'received', p_external_message_id, v_when, v_when)
      on conflict (account_id, external_id) where external_id is not null do nothing
      returning id into v_msg_id;

      if v_msg_id is null then
        v_outcome := 'duplicate';
      else
        update public.whatsapp_conversations
           set unread = true,
               last_inbound_at = greatest(coalesce(last_inbound_at, v_when), v_when),
               last_message_at = greatest(coalesce(last_message_at, v_when), v_when)
         where id = v_conv_id;
        v_outcome := 'processed';
      end if;
    end if;

  elsif p_kind = 'status_update' then
    select m.status into v_old_status from public.whatsapp_messages m
     where m.account_id = v_acc.id and m.external_id = p_external_message_id and m.direction = 'out';
    if not found then
      v_outcome := 'ignored';
    else
      v_rank_old := case v_old_status when 'queued' then 0 when 'sent' then 1 when 'delivered' then 2 when 'read' then 3 else 9 end;
      v_rank_new := case p_status when 'sent' then 1 when 'delivered' then 2 when 'read' then 3 else null end;
      if p_status = 'failed' and v_old_status in ('queued', 'sent') then
        update public.whatsapp_messages set status = 'failed', status_at = v_when
         where account_id = v_acc.id and external_id = p_external_message_id;
        v_outcome := 'processed';
      elsif v_rank_new is not null and v_old_status <> 'failed' and v_rank_new > v_rank_old then
        -- Estados só avançam: sent < delivered < read. Evento fora de ordem é ignorado.
        update public.whatsapp_messages set status = p_status, status_at = v_when
         where account_id = v_acc.id and external_id = p_external_message_id;
        v_outcome := 'processed';
      else
        v_outcome := 'ignored';
      end if;
    end if;
  end if;

  update public.whatsapp_webhook_events set outcome = v_outcome where id = v_event_id;
  return v_outcome;
end;
$$;

revoke all on function public.ingest_whatsapp_event(text, text, text, text, text, text, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.ingest_whatsapp_event(text, text, text, text, text, text, text, timestamptz, text)
  to service_role;

revoke all on function public.start_whatsapp_conversation(uuid, uuid) from public, anon;
revoke all on function public.record_whatsapp_consent(uuid, text, text) from public, anon;
revoke all on function public.queue_whatsapp_message(uuid, text, text) from public, anon;
grant execute on function public.start_whatsapp_conversation(uuid, uuid) to authenticated;
grant execute on function public.record_whatsapp_consent(uuid, text, text) to authenticated;
grant execute on function public.queue_whatsapp_message(uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- RLS e grants das tabelas novas
-- -----------------------------------------------------------------------------
alter table public.whatsapp_accounts enable row level security;
alter table public.whatsapp_conversations enable row level security;
alter table public.whatsapp_messages enable row level security;
alter table public.whatsapp_consents enable row level security;
alter table public.whatsapp_webhook_events enable row level security;

-- Contas: configuração de integrações (somente quem tem integrations.configure).
revoke all on public.whatsapp_accounts from anon, authenticated;
grant select on public.whatsapp_accounts to authenticated;
grant insert (tenant_id, provider, label, phone_number_id, status) on public.whatsapp_accounts to authenticated;
grant update (label, phone_number_id, status) on public.whatsapp_accounts to authenticated;

create policy whatsapp_accounts_select on public.whatsapp_accounts for select to authenticated
  using (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'integrations', 'view'));
create policy whatsapp_accounts_insert on public.whatsapp_accounts for insert to authenticated
  with check (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'integrations', 'configure'));
create policy whatsapp_accounts_update on public.whatsapp_accounts for update to authenticated
  using (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'integrations', 'configure'))
  with check (public.is_active_member(tenant_id) and public.has_permission(tenant_id, 'integrations', 'configure'));

-- Conversas: visibilidade por escopo do módulo inbox. Criação só pela RPC.
revoke all on public.whatsapp_conversations from anon, authenticated;
grant select on public.whatsapp_conversations to authenticated;
grant update (owner_user_id, state, unread, tags, ticket_id) on public.whatsapp_conversations to authenticated;

create policy whatsapp_conversations_select on public.whatsapp_conversations for select to authenticated
  using (public.is_active_member(tenant_id)
         and public.can_access_record(tenant_id, owner_user_id, 'inbox', 'view'));
create policy whatsapp_conversations_update on public.whatsapp_conversations for update to authenticated
  using (public.can_access_record(tenant_id, owner_user_id, 'inbox', 'edit'))
  with check (public.can_access_record(tenant_id, owner_user_id, 'inbox', 'edit'));

-- Mensagens: somente leitura para quem vê a conversa. Escrita só pelas RPCs e pela ingestão.
revoke all on public.whatsapp_messages from anon, authenticated;
grant select on public.whatsapp_messages to authenticated;
create policy whatsapp_messages_select on public.whatsapp_messages for select to authenticated
  using (public.is_active_member(tenant_id)
         and exists (select 1 from public.whatsapp_conversations c
                      where c.id = whatsapp_messages.conversation_id and c.tenant_id = whatsapp_messages.tenant_id));

-- Consentimento: leitura para quem vê o contato; escrita pela RPC.
revoke all on public.whatsapp_consents from anon, authenticated;
grant select on public.whatsapp_consents to authenticated;
create policy whatsapp_consents_select on public.whatsapp_consents for select to authenticated
  using (public.is_active_member(tenant_id)
         and exists (select 1 from public.contacts c
                      where c.id = whatsapp_consents.contact_id and c.tenant_id = whatsapp_consents.tenant_id));

-- Eventos de webhook: nenhum acesso do cliente. Só a função de ingestão grava.
revoke all on public.whatsapp_webhook_events from anon, authenticated;

-- Trilha de auditoria de conversas: visível a quem enxerga a conversa (permissiva).
create policy audit_logs_select_whatsapp on public.audit_logs for select to authenticated
  using (
    audit_logs.entity = 'whatsapp_conversations' and exists (
      select 1 from public.whatsapp_conversations c
      where c.id::text = audit_logs.entity_id and c.tenant_id = audit_logs.tenant_id
        and public.can_access_record(c.tenant_id, c.owner_user_id, 'inbox', 'view'))
  );
