-- =============================================================================
-- Fase 1 — Fundação: esquema base multiempresa (tenants, usuários, papéis,
-- equipes, convites e auditoria).
-- Requer pgcrypto (disponível no Supabase). auth.users é gerenciado pelo Supabase.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- Função utilitária: mantém updated_at.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Tenants (empresas isoladas)
-- -----------------------------------------------------------------------------
create table public.tenants (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 2 and 120),
  slug        text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,39}$'),
  status      text not null default 'active' check (status in ('active', 'suspended', 'closed')),
  settings    jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger tenants_set_updated_at
  before update on public.tenants
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Perfis de usuário (dados públicos do usuário; e-mail fica em auth.users)
-- -----------------------------------------------------------------------------
create table public.profiles (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '' check (char_length(full_name) <= 120),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Cria perfil automaticamente ao registrar usuário.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (user_id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- -----------------------------------------------------------------------------
-- Papéis predefinidos, módulos, ações e permissões
-- -----------------------------------------------------------------------------
create table public.roles (
  key         text primary key check (key ~ '^[a-z_]+$'),
  name        text not null,
  description text not null default ''
);

create table public.role_permissions (
  role_key    text not null references public.roles (key) on delete cascade,
  module      text not null check (module in (
                'dashboard', 'leads', 'contacts', 'companies', 'pipeline', 'inbox',
                'activities', 'automation', 'marketing', 'proposals', 'support',
                'reports', 'integrations', 'settings', 'administration')),
  action      text not null check (action in (
                'view', 'create', 'edit', 'delete', 'export', 'configure', 'admin')),
  scope       text not null check (scope in ('own', 'team', 'tenant')),
  primary key (role_key, module, action)
);

-- -----------------------------------------------------------------------------
-- Vínculo usuário ↔ empresa (um usuário pode pertencer a várias empresas)
-- -----------------------------------------------------------------------------
create table public.memberships (
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  role_key    text not null references public.roles (key),
  status      text not null default 'active' check (status in ('active', 'suspended')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (tenant_id, user_id)
);

create index memberships_user_idx on public.memberships (user_id);

create trigger memberships_set_updated_at
  before update on public.memberships
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Equipes e membros de equipe (membro deve existir como vínculo da empresa)
-- -----------------------------------------------------------------------------
create table public.teams (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  name        text not null check (char_length(name) between 2 and 80),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name)
);

create trigger teams_set_updated_at
  before update on public.teams
  for each row execute function public.set_updated_at();

create table public.team_members (
  team_id     uuid not null,
  tenant_id   uuid not null,
  user_id     uuid not null,
  created_at  timestamptz not null default now(),
  primary key (team_id, user_id),
  foreign key (tenant_id, team_id) references public.teams (tenant_id, id) on delete cascade,
  foreign key (tenant_id, user_id) references public.memberships (tenant_id, user_id) on delete cascade
);

create index team_members_user_idx on public.team_members (tenant_id, user_id);

-- -----------------------------------------------------------------------------
-- Convites (o token bruto nunca é guardado; apenas seu hash SHA-256)
-- -----------------------------------------------------------------------------
create table public.invitations (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants (id) on delete cascade,
  email        text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role_key     text not null references public.roles (key),
  token_hash   text not null unique check (char_length(token_hash) = 64),
  invited_by   uuid references auth.users (id) on delete set null,
  expires_at   timestamptz not null,
  accepted_at  timestamptz,
  created_at   timestamptz not null default now()
);

create index invitations_tenant_idx on public.invitations (tenant_id);

-- -----------------------------------------------------------------------------
-- Auditoria (somente inserção; alterações e exclusões são bloqueadas)
-- -----------------------------------------------------------------------------
create table public.audit_logs (
  id          bigint generated always as identity primary key,
  -- Sem ON DELETE: empresas com histórico de auditoria não são apagadas; use status = 'closed'.
  tenant_id   uuid references public.tenants (id),
  actor_id    uuid,
  action      text not null check (char_length(action) between 1 and 120),
  entity      text not null check (char_length(entity) between 1 and 60),
  entity_id   text,
  metadata    jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create index audit_logs_tenant_created_idx on public.audit_logs (tenant_id, created_at desc);

create or replace function public.audit_logs_block_changes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_logs é somente de inserção';
end;
$$;

create trigger audit_logs_no_update
  before update or delete on public.audit_logs
  for each row execute function public.audit_logs_block_changes();

-- Trigger de truncate também bloqueado.
create trigger audit_logs_no_truncate
  before truncate on public.audit_logs
  for each statement execute function public.audit_logs_block_changes();
