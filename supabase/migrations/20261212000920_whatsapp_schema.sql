-- =============================================================================
-- Etapa 05 — WhatsApp: contas (sem credenciais), conversas, mensagens, consentimento e
-- eventos de webhook. Esquema. Incremental: depende das migrations 100 a 910.
-- NENHUM segredo ou token é armazenado aqui: credenciais ficam só em variáveis de ambiente.
-- =============================================================================

-- Conta conectada: identifica o número do provedor (phone_number_id é identificador público).
create table public.whatsapp_accounts (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants (id),
  provider         text not null check (provider ~ '^[a-z0-9_]{2,40}$'),
  label            text not null check (char_length(trim(label)) between 2 and 80),
  phone_number_id  text not null check (char_length(phone_number_id) between 3 and 64),
  status           text not null default 'active' check (status in ('active', 'inactive')),
  created_by       uuid references auth.users (id) on delete set null,
  updated_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (tenant_id, id),
  unique (provider, phone_number_id)
);

create trigger whatsapp_accounts_set_updated_at
  before update on public.whatsapp_accounts
  for each row execute function public.set_updated_at();

-- Normaliza um número nacional para E.164 (regra adotada: 10 ou 11 dígitos sem DDI = Brasil, +55).
create or replace function public.to_e164(p_digits text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_digits is null then null
    when p_digits ~ '^[0-9]{10,11}$' then '+55' || p_digits
    when p_digits ~ '^[1-9][0-9]{7,14}$' then '+' || p_digits
    else null
  end
$$;

create table public.whatsapp_conversations (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants (id),
  account_id       uuid not null,
  contact_id       uuid,
  company_id       uuid,
  ticket_id        uuid,
  phone            text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  state            text not null default 'open' check (state in ('open', 'closed')),
  owner_user_id    uuid,
  unread           boolean not null default false,
  tags             text[] not null default '{}' check (public.valid_tags(tags)),
  last_inbound_at  timestamptz,
  last_message_at  timestamptz,
  created_by       uuid references auth.users (id) on delete set null,
  updated_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, account_id) references public.whatsapp_accounts (tenant_id, id),
  foreign key (tenant_id, contact_id) references public.contacts (tenant_id, id),
  foreign key (tenant_id, company_id) references public.companies (tenant_id, id),
  foreign key (tenant_id, ticket_id) references public.tickets (tenant_id, id),
  foreign key (tenant_id, owner_user_id) references public.memberships (tenant_id, user_id)
);
-- No máximo uma conversa aberta por número em cada conta.
create unique index whatsapp_conversations_one_open_key
  on public.whatsapp_conversations (tenant_id, account_id, phone) where state = 'open';
create index whatsapp_conversations_tenant_state_idx on public.whatsapp_conversations (tenant_id, state, unread);
create index whatsapp_conversations_tenant_owner_idx on public.whatsapp_conversations (tenant_id, owner_user_id);

create trigger whatsapp_conversations_set_updated_at
  before update on public.whatsapp_conversations
  for each row execute function public.set_updated_at();

create table public.whatsapp_messages (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants (id),
  conversation_id  uuid not null,
  account_id       uuid not null,
  direction        text not null check (direction in ('in', 'out')),
  body             text not null check (char_length(body) between 1 and 4096),
  status           text not null check (status in ('received', 'queued', 'sent', 'delivered', 'read', 'failed')),
  external_id      text check (external_id is null or char_length(external_id) between 1 and 128),
  client_key       text check (client_key is null or char_length(client_key) between 8 and 64),
  attempts         integer not null default 0 check (attempts >= 0),
  last_error       text check (last_error is null or char_length(last_error) <= 200),
  created_by       uuid references auth.users (id) on delete set null,
  occurred_at      timestamptz not null default now(),
  status_at        timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, conversation_id) references public.whatsapp_conversations (tenant_id, id),
  constraint whatsapp_messages_direction_key check (
    (direction = 'in' and status = 'received')
    or (direction = 'out' and status in ('queued', 'sent', 'delivered', 'read', 'failed')))
);
-- Idempotência: o mesmo ID externo não entra duas vezes; a mesma chave de envio não gera duas mensagens.
create unique index whatsapp_messages_external_key
  on public.whatsapp_messages (account_id, external_id) where external_id is not null;
create unique index whatsapp_messages_client_key
  on public.whatsapp_messages (tenant_id, client_key) where client_key is not null;
create index whatsapp_messages_conversation_idx on public.whatsapp_messages (tenant_id, conversation_id, occurred_at);

-- Consentimento (opt-in) por contato. Ausência de registro = sem consentimento.
create table public.whatsapp_consents (
  tenant_id    uuid not null references public.tenants (id),
  contact_id   uuid not null,
  status       text not null check (status in ('granted', 'revoked')),
  source       text not null check (source in ('formulario', 'presencial', 'importacao', 'outro')),
  recorded_by  uuid references auth.users (id) on delete set null,
  recorded_at  timestamptz not null default now(),
  primary key (tenant_id, contact_id),
  foreign key (tenant_id, contact_id) references public.contacts (tenant_id, id)
);

-- Eventos recebidos por webhook: só metadados (nunca o corpo da mensagem).
create table public.whatsapp_webhook_events (
  id                 bigint generated always as identity primary key,
  provider           text not null check (provider ~ '^[a-z0-9_]{2,40}$'),
  external_event_id  text not null check (char_length(external_event_id) between 1 and 200),
  account_id         uuid references public.whatsapp_accounts (id) on delete set null,
  outcome            text not null default 'received'
                     check (outcome in ('received', 'processed', 'duplicate', 'ignored', 'rejected')),
  received_at        timestamptz not null default now(),
  unique (provider, external_event_id)
);
