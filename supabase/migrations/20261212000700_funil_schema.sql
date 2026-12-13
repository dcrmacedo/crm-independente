-- =============================================================================
-- Etapa 04 — Funil de vendas: esquema de funis, etapas, oportunidades e histórico.
-- Incremental: não altera tabelas existentes. Depende das Etapas 01 a 03.
-- =============================================================================

-- Funis configuráveis por conta.
create table public.pipelines (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id),
  name          text not null check (char_length(trim(name)) between 2 and 80),
  description   text check (description is null or char_length(description) <= 500),
  is_default    boolean not null default false,
  status        text not null default 'active' check (status in ('active', 'inactive')),
  created_by    uuid references auth.users (id) on delete set null,
  updated_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, id)
);

-- Nome único por conta (sem diferenciar maiúsculas).
create unique index pipelines_tenant_name_key on public.pipelines (tenant_id, lower(name));
-- Um único funil padrão por conta.
create unique index pipelines_one_default_key on public.pipelines (tenant_id) where is_default;

create trigger pipelines_set_updated_at
  before update on public.pipelines
  for each row execute function public.set_updated_at();

-- Etapas ordenadas. Posição única por funil, verificada ao final da transação
-- (deferrable), para permitir reordenação em lote.
create table public.pipeline_stages (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id),
  pipeline_id   uuid not null,
  name          text not null check (char_length(trim(name)) between 2 and 60),
  position      integer not null check (position >= 0),
  probability   integer not null default 10 check (probability between 0 and 100),
  status        text not null default 'active' check (status in ('active', 'inactive')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, pipeline_id, id),
  foreign key (tenant_id, pipeline_id) references public.pipelines (tenant_id, id) on delete cascade,
  constraint pipeline_stages_position_key unique (pipeline_id, position) deferrable initially deferred
);

create unique index pipeline_stages_name_key on public.pipeline_stages (pipeline_id, lower(name));

create trigger pipeline_stages_set_updated_at
  before update on public.pipeline_stages
  for each row execute function public.set_updated_at();

-- Oportunidades. Responsável é a chave de escopo (own/team/tenant), como em empresas e contatos.
create table public.opportunities (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants (id),
  title           text not null check (char_length(trim(title)) between 2 and 160),
  pipeline_id     uuid not null,
  stage_id        uuid not null,
  company_id      uuid,
  contact_id      uuid,
  value           numeric(14, 2) not null default 0 check (value >= 0 and value < 1000000000000),
  currency        text not null default 'BRL' check (currency = 'BRL'),
  probability     integer not null check (probability between 0 and 100),
  expected_close  date,
  owner_user_id   uuid,
  source          text not null default 'manual'
                  check (source in ('manual', 'site', 'indicacao', 'importacao', 'evento', 'outro')),
  outcome         text not null default 'open' check (outcome in ('open', 'won', 'lost')),
  lost_reason     text check (lost_reason is null or lost_reason in (
                    'preco', 'concorrente', 'sem_orcamento', 'sem_resposta', 'prazo', 'sem_interesse', 'outro')),
  lost_note       text check (lost_note is null or char_length(lost_note) <= 500),
  won_at          timestamptz,
  lost_at         timestamptz,
  notes           text check (notes is null or char_length(notes) <= 4000),
  status          text not null default 'active' check (status in ('active', 'inactive')),
  created_by      uuid references auth.users (id) on delete set null,
  updated_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, pipeline_id) references public.pipelines (tenant_id, id),
  -- A etapa pertence ao funil desta oportunidade (não há etapa de outro funil ou de outra conta).
  foreign key (tenant_id, pipeline_id, stage_id) references public.pipeline_stages (tenant_id, pipeline_id, id),
  foreign key (tenant_id, company_id) references public.companies (tenant_id, id),
  foreign key (tenant_id, contact_id) references public.contacts (tenant_id, id),
  foreign key (tenant_id, owner_user_id) references public.memberships (tenant_id, user_id),
  constraint opportunities_lost_reason_key check (outcome <> 'lost' or lost_reason is not null),
  constraint opportunities_lost_at_key check (outcome <> 'lost' or lost_at is not null),
  constraint opportunities_won_at_key check (outcome <> 'won' or won_at is not null)
);

create index opportunities_tenant_stage_idx on public.opportunities (tenant_id, pipeline_id, stage_id);
create index opportunities_tenant_owner_idx on public.opportunities (tenant_id, owner_user_id);
create index opportunities_tenant_company_idx on public.opportunities (tenant_id, company_id);
create index opportunities_tenant_contact_idx on public.opportunities (tenant_id, contact_id);
create index opportunities_tenant_outcome_idx on public.opportunities (tenant_id, outcome, status);
create index opportunities_tenant_close_idx on public.opportunities (tenant_id, expected_close);

create trigger opportunities_set_updated_at
  before update on public.opportunities
  for each row execute function public.set_updated_at();

-- Histórico de mudanças de etapa e de resultado. Somente inserido por trigger.
create table public.opportunity_stage_history (
  id              bigint generated always as identity primary key,
  tenant_id       uuid not null references public.tenants (id),
  opportunity_id  uuid not null,
  from_stage_id   uuid,
  to_stage_id     uuid not null,
  from_outcome    text check (from_outcome is null or from_outcome in ('open', 'won', 'lost')),
  to_outcome      text not null check (to_outcome in ('open', 'won', 'lost')),
  changed_by      uuid,
  changed_at      timestamptz not null default now(),
  foreign key (tenant_id, opportunity_id) references public.opportunities (tenant_id, id),
  foreign key (tenant_id, to_stage_id) references public.pipeline_stages (tenant_id, id),
  foreign key (tenant_id, from_stage_id) references public.pipeline_stages (tenant_id, id)
);

create index opportunity_stage_history_opp_idx on public.opportunity_stage_history (tenant_id, opportunity_id, changed_at);
