-- =============================================================================
-- Etapa 05 — Suporte: tickets (chamados), comentários e histórico. Esquema.
-- Incremental: depende das migrations 100 a 800. Não altera tabelas existentes.
-- Situação (state) é o fluxo do chamado; status (active/inactive) é a exclusão lógica.
-- =============================================================================

-- Contador de números de chamado por conta. Sem políticas: só a função de numeração o altera.
create table public.ticket_counters (
  tenant_id   uuid primary key references public.tenants (id),
  last_number integer not null default 0 check (last_number >= 0)
);
alter table public.ticket_counters enable row level security;

create table public.tickets (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id),
  number          integer not null check (number > 0),
  subject         text not null check (char_length(trim(subject)) between 3 and 160),
  description     text check (description is null or char_length(description) <= 4000),
  category        text not null default 'duvida'
                  check (category in ('duvida', 'bug', 'implantacao', 'cobranca', 'solicitacao', 'outro')),
  priority        text not null default 'media' check (priority in ('baixa', 'media', 'alta', 'urgente')),
  state           text not null default 'aberto'
                  check (state in ('aberto', 'em_andamento', 'aguardando_cliente', 'resolvido', 'fechado')),
  status          text not null default 'active' check (status in ('active', 'inactive')),
  company_id      uuid,
  contact_id      uuid,
  owner_user_id   uuid,
  sla_due_at      timestamptz,
  resolved_at     timestamptz,
  closed_at       timestamptz,
  created_by      uuid references auth.users (id) on delete set null,
  updated_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, number),
  foreign key (tenant_id, company_id) references public.companies (tenant_id, id),
  foreign key (tenant_id, contact_id) references public.contacts (tenant_id, id),
  foreign key (tenant_id, owner_user_id) references public.memberships (tenant_id, user_id),
  constraint tickets_resolved_at_key check (state not in ('resolvido', 'fechado') or resolved_at is not null),
  constraint tickets_closed_at_key check (state <> 'fechado' or closed_at is not null)
);
create index tickets_tenant_state_idx on public.tickets (tenant_id, state, status);
create index tickets_tenant_owner_idx on public.tickets (tenant_id, owner_user_id);
create index tickets_tenant_company_idx on public.tickets (tenant_id, company_id);
create index tickets_tenant_contact_idx on public.tickets (tenant_id, contact_id);

create trigger tickets_set_updated_at
  before update on public.tickets
  for each row execute function public.set_updated_at();

-- Comentários: imutáveis. "internal" = visível só a quem pode editar o chamado.
create table public.ticket_comments (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id),
  ticket_id   uuid not null,
  author_id   uuid references auth.users (id) on delete set null,
  body        text not null check (char_length(trim(body)) between 1 and 4000),
  internal    boolean not null default true,
  created_at  timestamptz not null default now(),
  foreign key (tenant_id, ticket_id) references public.tickets (tenant_id, id)
);
create index ticket_comments_ticket_idx on public.ticket_comments (tenant_id, ticket_id, created_at);

-- Histórico de alterações do chamado (imutável, gerado pelo banco).
create table public.ticket_history (
  id             bigint generated always as identity primary key,
  tenant_id      uuid not null references public.tenants (id),
  ticket_id      uuid not null,
  from_state     text,
  to_state       text not null,
  from_priority  text,
  to_priority    text not null,
  from_owner     uuid,
  to_owner       uuid,
  changed_by     uuid references auth.users (id) on delete set null,
  changed_at     timestamptz not null default now(),
  foreign key (tenant_id, ticket_id) references public.tickets (tenant_id, id)
);
create index ticket_history_ticket_idx on public.ticket_history (tenant_id, ticket_id, changed_at);
