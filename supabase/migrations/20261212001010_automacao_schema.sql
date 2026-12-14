-- =============================================================================
-- Etapa 06 — Automações: fluxos (gatilho, condições e ações) e registro de execuções. Esquema.
-- Incremental: depende das migrations 100 a 1000. Não altera tabelas existentes.
-- Fluxo ativo executa no mesmo banco, na mesma transação da alteração que o disparou.
-- Cada execução tem chave de evento única por fluxo (idempotência).
-- =============================================================================

create table public.automation_flows (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id),
  name          text not null check (char_length(trim(name)) between 3 and 120),
  description   text check (description is null or char_length(description) <= 500),
  trigger_type  text not null check (trigger_type in (
                  'opportunity_stage_changed', 'opportunity_won', 'opportunity_lost',
                  'ticket_created', 'ticket_state_changed', 'task_completed')),
  -- Condições combinadas em E (AND). Até 5. Validadas pela função automation_validate_definition.
  conditions    jsonb not null default '[]'::jsonb
                check (jsonb_typeof(conditions) = 'array' and jsonb_array_length(conditions) <= 5),
  -- Ações executadas em sequência. De 1 a 5. Validadas pela mesma função.
  actions       jsonb not null default '[]'::jsonb
                check (jsonb_typeof(actions) = 'array' and jsonb_array_length(actions) between 1 and 5),
  flow_status   text not null default 'rascunho' check (flow_status in ('rascunho', 'ativo', 'pausado')),
  version       integer not null default 1 check (version >= 1),
  status        text not null default 'active' check (status in ('active', 'inactive')),
  created_by    uuid references auth.users (id) on delete set null,
  updated_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name)
);
create index automation_flows_tenant_trigger_idx on public.automation_flows (tenant_id, trigger_type, flow_status);

create trigger automation_flows_set_updated_at
  before update on public.automation_flows
  for each row execute function public.set_updated_at();

-- Execuções: registro imutável, gerado pelo motor. Uma por (fluxo, evento).
create table public.automation_executions (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants (id),
  flow_id           uuid not null,
  flow_version      integer not null check (flow_version >= 1),
  trigger_type      text not null,
  event_key         text not null check (char_length(event_key) between 1 and 200),
  record_table      text not null check (record_table in ('opportunities', 'tickets', 'tasks')),
  record_id         uuid not null,
  status            text not null check (status in ('succeeded', 'failed', 'skipped')),
  actor_user_id     uuid references auth.users (id) on delete set null,
  decisions         jsonb not null default '{}'::jsonb,
  actions_result    jsonb not null default '[]'::jsonb,
  error_code        text check (error_code is null or char_length(error_code) <= 80),
  started_at        timestamptz not null default now(),
  finished_at       timestamptz,
  duration_ms       integer check (duration_ms is null or duration_ms >= 0),
  unique (tenant_id, flow_id, event_key),
  foreign key (tenant_id, flow_id) references public.automation_flows (tenant_id, id)
);
create index automation_executions_flow_idx on public.automation_executions (tenant_id, flow_id, started_at);
create index automation_executions_record_idx on public.automation_executions (tenant_id, record_table, record_id);
