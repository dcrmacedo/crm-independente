-- =============================================================================
-- Etapa 06 — Tarefas: esquema. Incremental: depende das migrations 100 a 930.
-- Situação (state) é o andamento da tarefa; status (active/inactive) é a exclusão lógica.
-- Vínculos (empresa, contato, oportunidade, chamado) são opcionais e sempre da mesma conta.
-- =============================================================================

create table public.tasks (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants (id),
  title            text not null check (char_length(trim(title)) between 3 and 160),
  description      text check (description is null or char_length(description) <= 4000),
  task_type        text not null default 'retorno'
                   check (task_type in ('ligacao', 'reuniao', 'demonstracao', 'visita', 'email', 'retorno', 'proposta', 'personalizada')),
  priority         text not null default 'media' check (priority in ('baixa', 'media', 'alta', 'urgente')),
  state            text not null default 'pendente' check (state in ('pendente', 'concluida', 'cancelada')),
  status           text not null default 'active' check (status in ('active', 'inactive')),
  due_at           timestamptz,
  reminder_at      timestamptz,
  duration_minutes integer check (duration_minutes is null or duration_minutes between 5 and 1440),
  owner_user_id    uuid,
  company_id       uuid,
  contact_id       uuid,
  opportunity_id   uuid,
  ticket_id        uuid,
  origin           text not null default 'manual' check (origin in ('manual', 'automacao')),
  completed_at     timestamptz,
  created_by       uuid references auth.users (id) on delete set null,
  updated_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, owner_user_id) references public.memberships (tenant_id, user_id),
  foreign key (tenant_id, company_id) references public.companies (tenant_id, id),
  foreign key (tenant_id, contact_id) references public.contacts (tenant_id, id),
  foreign key (tenant_id, opportunity_id) references public.opportunities (tenant_id, id),
  foreign key (tenant_id, ticket_id) references public.tickets (tenant_id, id),
  -- Lembrete exige prazo e não pode ser posterior a ele.
  constraint tasks_reminder_key check (reminder_at is null or (due_at is not null and reminder_at <= due_at)),
  -- Concluída tem data de conclusão; nas demais não há data de conclusão.
  constraint tasks_completed_key check ((state = 'concluida') = (completed_at is not null))
);

create index tasks_tenant_state_idx on public.tasks (tenant_id, state, status, due_at);
create index tasks_tenant_owner_idx on public.tasks (tenant_id, owner_user_id, state);
create index tasks_tenant_company_idx on public.tasks (tenant_id, company_id);
create index tasks_tenant_contact_idx on public.tasks (tenant_id, contact_id);
create index tasks_tenant_opportunity_idx on public.tasks (tenant_id, opportunity_id);
create index tasks_tenant_ticket_idx on public.tasks (tenant_id, ticket_id);
create index tasks_pending_due_idx on public.tasks (tenant_id, due_at) where state = 'pendente' and status = 'active';

create trigger tasks_set_updated_at
  before update on public.tasks
  for each row execute function public.set_updated_at();
