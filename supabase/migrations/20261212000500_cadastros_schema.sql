-- =============================================================================
-- Etapa 03 — Cadastros principais: esquema de EMPRESAS (clientes) e CONTATOS.
-- Incremental: não altera tabelas existentes. Depende da Fase 1.
-- "Empresas" aqui são organizações clientes do CRM (tabela companies).
-- Os tenants (contas que usam o CRM) continuam em public.tenants.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Validadores no banco (não dependem do frontend)
-- -----------------------------------------------------------------------------

-- CNPJ: 14 dígitos, sem sequência repetida, com dígitos verificadores válidos.
create or replace function public.is_valid_cnpj(p text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  w1 int[] := array[5,4,3,2,9,8,7,6,5,4,3,2];
  w2 int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2];
  s int := 0;
  r int;
  i int;
begin
  if p is null then return false; end if;
  p := regexp_replace(p, '\D', '', 'g');  -- aceita com ou sem pontuação
  if p !~ '^[0-9]{14}$' then return false; end if;
  if p ~ '^([0-9])\1{13}$' then return false; end if;

  for i in 1..12 loop
    s := s + substr(p, i, 1)::int * w1[i];
  end loop;
  r := s % 11;
  r := case when r < 2 then 0 else 11 - r end;
  if r <> substr(p, 13, 1)::int then return false; end if;

  s := 0;
  for i in 1..13 loop
    s := s + substr(p, i, 1)::int * w2[i];
  end loop;
  r := s % 11;
  r := case when r < 2 then 0 else 11 - r end;
  return r = substr(p, 14, 1)::int;
end;
$$;

-- Tags: minúsculas, kebab-case ascii, até 30 caracteres, sem repetição.
create or replace function public.valid_tags(p text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p is not null
     and cardinality(p) <= 20
     and not exists (select 1 from unnest(p) t where t !~ '^[a-z0-9][a-z0-9-]{0,29}$')
     and (select count(*) from unnest(p)) = (select count(distinct t) from unnest(p) t);
$$;

-- -----------------------------------------------------------------------------
-- Empresas (clientes do CRM)
-- -----------------------------------------------------------------------------
create table public.companies (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants (id),
  legal_name          text not null check (char_length(trim(legal_name)) between 2 and 160),
  trade_name          text not null check (char_length(trim(trade_name)) between 2 and 120),
  cnpj                text check (cnpj is null or public.is_valid_cnpj(cnpj)),
  state_registration  text check (state_registration is null or char_length(state_registration) between 2 and 20),
  email               text check (email is null or (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  phone               text check (phone is null or phone ~ '^[0-9]{8,15}$'),
  website             text check (website is null or (char_length(website) <= 200 and website ~ '^https?://[^\s]+$')),
  address_street      text check (address_street is null or char_length(address_street) <= 160),
  address_number      text check (address_number is null or char_length(address_number) <= 20),
  address_complement  text check (address_complement is null or char_length(address_complement) <= 80),
  address_district    text check (address_district is null or char_length(address_district) <= 80),
  address_city        text check (address_city is null or char_length(address_city) <= 80),
  address_state       text check (address_state is null or address_state ~ '^[A-Z]{2}$'),
  address_zip         text check (address_zip is null or address_zip ~ '^[0-9]{8}$'),
  notes               text check (notes is null or char_length(notes) <= 4000),
  status              text not null default 'active' check (status in ('active', 'inactive')),
  owner_user_id       uuid,
  created_by          uuid references auth.users (id) on delete set null,
  updated_by          uuid references auth.users (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, owner_user_id) references public.memberships (tenant_id, user_id)
);

-- CNPJ único por conta (vários NULL são permitidos).
create unique index companies_tenant_cnpj_key on public.companies (tenant_id, cnpj) where cnpj is not null;
create index companies_tenant_status_idx on public.companies (tenant_id, status);
create index companies_tenant_name_idx on public.companies (tenant_id, lower(trade_name));
create index companies_tenant_owner_idx on public.companies (tenant_id, owner_user_id);
create index companies_tenant_email_idx on public.companies (tenant_id, email) where email is not null;

create trigger companies_set_updated_at
  before update on public.companies
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- Regras configuráveis de duplicidade de contatos, por conta
-- -----------------------------------------------------------------------------
create table public.contact_duplicate_rules (
  tenant_id   uuid not null references public.tenants (id) on delete cascade,
  rule        text not null check (rule in ('email', 'phone', 'whatsapp')),
  enabled     boolean not null,
  updated_by  uuid references auth.users (id) on delete set null,
  updated_at  timestamptz not null default now(),
  primary key (tenant_id, rule)
);

-- Padrão quando não há configuração: e-mail e WhatsApp ativos; telefone fixo inativo.
create or replace function public.contact_rule_enabled(p_tenant uuid, p_rule text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select r.enabled from public.contact_duplicate_rules r
      where r.tenant_id = p_tenant and r.rule = p_rule),
    p_rule in ('email', 'whatsapp')
  );
$$;

-- -----------------------------------------------------------------------------
-- Contatos
-- -----------------------------------------------------------------------------
create table public.contacts (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants (id),
  first_name    text not null check (char_length(trim(first_name)) between 1 and 80),
  last_name     text check (last_name is null or char_length(last_name) <= 80),
  email         text check (email is null or (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  phone         text check (phone is null or phone ~ '^[0-9]{8,15}$'),
  whatsapp      text check (whatsapp is null or whatsapp ~ '^[0-9]{8,15}$'),
  job_title     text check (job_title is null or char_length(job_title) <= 120),
  company_id    uuid,
  department    text check (department is null or char_length(department) <= 80),
  source        text not null default 'manual'
                  check (source in ('manual', 'site', 'indicacao', 'importacao', 'evento', 'outro')),
  owner_user_id uuid,
  notes         text check (notes is null or char_length(notes) <= 4000),
  tags          text[] not null default '{}' check (public.valid_tags(tags)),
  status        text not null default 'active' check (status in ('active', 'inactive')),
  created_by    uuid references auth.users (id) on delete set null,
  updated_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, company_id) references public.companies (tenant_id, id),
  foreign key (tenant_id, owner_user_id) references public.memberships (tenant_id, user_id)
);

create index contacts_tenant_status_idx on public.contacts (tenant_id, status);
create index contacts_tenant_company_idx on public.contacts (tenant_id, company_id);
create index contacts_tenant_owner_idx on public.contacts (tenant_id, owner_user_id);
create index contacts_tenant_name_idx on public.contacts (tenant_id, lower(first_name), lower(coalesce(last_name, '')));
create index contacts_tenant_email_idx on public.contacts (tenant_id, email) where email is not null;
create index contacts_tenant_phone_idx on public.contacts (tenant_id, phone) where phone is not null;
create index contacts_tenant_whatsapp_idx on public.contacts (tenant_id, whatsapp) where whatsapp is not null;
create index contacts_tags_idx on public.contacts using gin (tags);

create trigger contacts_set_updated_at
  before update on public.contacts
  for each row execute function public.set_updated_at();

-- Verifica duplicidade ativa conforme as regras da conta. Roda como SECURITY DEFINER para
-- considerar TODOS os contatos da conta (não só os visíveis ao usuário), e só retorna a regra.
create or replace function public.contact_duplicate_rule_hit(
  p_tenant uuid, p_self uuid, p_email text, p_phone text, p_whatsapp text
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_active_member(p_tenant) then
    raise exception 'Sem acesso à conta' using errcode = '42501';
  end if;

  if p_email is not null and public.contact_rule_enabled(p_tenant, 'email') and exists (
    select 1 from public.contacts c
    where c.tenant_id = p_tenant and c.status = 'active' and c.email = p_email
      and (p_self is null or c.id <> p_self)) then
    return 'email';
  end if;

  if p_whatsapp is not null and public.contact_rule_enabled(p_tenant, 'whatsapp') and exists (
    select 1 from public.contacts c
    where c.tenant_id = p_tenant and c.status = 'active' and c.whatsapp = p_whatsapp
      and (p_self is null or c.id <> p_self)) then
    return 'whatsapp';
  end if;

  if p_phone is not null and public.contact_rule_enabled(p_tenant, 'phone') and exists (
    select 1 from public.contacts c
    where c.tenant_id = p_tenant and c.status = 'active' and c.phone = p_phone
      and (p_self is null or c.id <> p_self)) then
    return 'phone';
  end if;

  return null;
end;
$$;

revoke all on function public.contact_rule_enabled(uuid, text) from public;
revoke all on function public.contact_duplicate_rule_hit(uuid, uuid, text, text, text) from public;
grant execute on function public.contact_rule_enabled(uuid, text) to authenticated;
grant execute on function public.contact_duplicate_rule_hit(uuid, uuid, text, text, text) to authenticated;
