-- Etapa 07 (integrações): tabelas de chaves de API, webhooks de saída, webhooks de entrada e registros de uso.
-- Migration incremental: não altera migrations anteriores. Requer pgcrypto no schema extensions (já existente).
--
-- Decisões de segurança registradas aqui:
--  * Chaves de API: guarda-se só o SHA-256 da chave e um prefixo para localizar a linha. A chave completa
--    é devolvida uma única vez pela RPC de criação e não é armazenada.
--  * Segredos de assinatura (webhooks de saída e de entrada) precisam ser recuperáveis para assinar/validar,
--    então ficam em coluna sem permissão para clientes (authenticated/anon), lida apenas pelo service_role.
--    Limitação conhecida: não cifrados em repouso. Recomendado migrar para Supabase Vault em endurecimento futuro.

-- ----------------------------------------------------------------------------- chaves de API
create table public.api_keys (
  id                      uuid primary key default gen_random_uuid(),
  tenant_id               uuid not null references public.tenants (id),
  name                    text not null check (char_length(name) between 3 and 120),
  key_prefix              text not null unique check (char_length(key_prefix) = 12),
  key_hash                text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  scopes                  text[] not null check (
                            cardinality(scopes) >= 1
                            and scopes <@ array['companies:read', 'contacts:read', 'opportunities:read', 'tickets:read']::text[]),
  rate_limit_per_minute   integer not null default 60 check (rate_limit_per_minute between 1 and 1000),
  status                  text not null default 'active' check (status in ('active', 'revoked')),
  expires_at              timestamptz,
  last_used_at            timestamptz,
  revoked_at              timestamptz,
  created_by              uuid,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  unique (tenant_id, id),
  constraint api_keys_revoked_key check ((status = 'revoked') = (revoked_at is not null))
);
create index api_keys_tenant_idx on public.api_keys (tenant_id, status);

-- ----------------------------------------------------------------------------- uso e limite de taxa
create table public.api_usage_log (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id),
  api_key_id  uuid not null,
  resource    text not null check (resource in ('companies', 'contacts', 'opportunities', 'tickets')),
  outcome     text not null check (outcome in ('ok', 'revoked', 'expired', 'forbidden_scope', 'rate_limited', 'invalid')),
  created_at  timestamptz not null default now(),
  foreign key (tenant_id, api_key_id) references public.api_keys (tenant_id, id) on delete restrict
);
create index api_usage_log_tenant_idx on public.api_usage_log (tenant_id, created_at desc);

create table public.api_rate_windows (
  key_id        uuid not null references public.api_keys (id) on delete restrict,
  tenant_id     uuid not null references public.tenants (id),
  window_start  timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  primary key (key_id, window_start)
);

-- ----------------------------------------------------------------------------- webhooks de saída
create table public.webhook_endpoints (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants (id),
  name                 text not null check (char_length(name) between 3 and 120),
  url                  text not null check (
                         url ~ '^https://[a-z0-9.-]+(:[0-9]{2,5})?(/[^[:space:]]*)?$'
                         and url !~* '^https://(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|\[)'
                         and char_length(url) <= 2048),
  events               text[] not null check (
                         cardinality(events) >= 1
                         and events <@ array['opportunity.stage_changed', 'opportunity.won', 'opportunity.lost',
                                             'ticket.created', 'ticket.state_changed', 'task.completed']::text[]),
  signing_secret       text not null check (signing_secret ~ '^whsec_[0-9a-f]{64}$'),
  status               text not null default 'active' check (status in ('active', 'disabled')),
  disabled_reason      text check (disabled_reason in ('manual', 'failures')),
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  created_by           uuid,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name),
  constraint webhook_endpoints_disabled_key check ((status = 'disabled') = (disabled_reason is not null))
);

create table public.webhook_deliveries (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id),
  endpoint_id     uuid not null,
  event_id        uuid not null,
  event_type      text not null check (event_type in ('opportunity.stage_changed', 'opportunity.won', 'opportunity.lost',
                                                       'ticket.created', 'ticket.state_changed', 'task.completed')),
  event_key       text not null check (char_length(event_key) between 1 and 300),
  payload         jsonb not null check (octet_length(payload::text) <= 16384),
  status          text not null default 'pending' check (status in ('pending', 'succeeded', 'dead', 'cancelled')),
  attempts        integer not null default 0 check (attempts between 0 and 10),
  next_attempt_at timestamptz not null default now(),
  locked_until    timestamptz,
  last_status_code integer check (last_status_code between 100 and 599),
  last_error_code text check (char_length(last_error_code) <= 80),
  delivered_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, id),
  unique (endpoint_id, event_key),
  foreign key (tenant_id, endpoint_id) references public.webhook_endpoints (tenant_id, id) on delete restrict
);
create index webhook_deliveries_due_idx on public.webhook_deliveries (status, next_attempt_at);
create index webhook_deliveries_endpoint_idx on public.webhook_deliveries (tenant_id, endpoint_id, created_at desc);

-- ----------------------------------------------------------------------------- webhooks de entrada
create table public.inbound_sources (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id),
  name        text not null check (char_length(name) between 3 and 120),
  source_key  text not null check (source_key ~ '^[a-z0-9-]{3,40}$'),
  secret      text not null check (secret ~ '^whsec_[0-9a-f]{64}$'),
  status      text not null default 'active' check (status in ('active', 'disabled')),
  created_by  uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, source_key)
);

create table public.inbound_events (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references public.tenants (id),
  source_id          uuid not null,
  external_event_id  text not null check (char_length(external_event_id) between 1 and 200),
  payload            jsonb not null check (octet_length(payload::text) <= 65536),
  received_at        timestamptz not null default now(),
  unique (tenant_id, source_id, external_event_id),
  foreign key (tenant_id, source_id) references public.inbound_sources (tenant_id, id) on delete restrict
);
