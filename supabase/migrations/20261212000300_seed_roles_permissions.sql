-- =============================================================================
-- Fase 1 — Papéis predefinidos e matriz de permissões (seção 14 da spec).
-- Escopos: own = próprios registros; team = equipe; tenant = empresa inteira.
-- =============================================================================

insert into public.roles (key, name, description) values
  ('admin',     'Administrador', 'Configura a conta, usuários, integrações, campos, funis e regras.'),
  ('gestor',    'Gestor comercial', 'Acompanha equipes, funis, metas, distribuição e relatórios.'),
  ('vendedor',  'Vendedor/atendente', 'Trabalha leads, contatos, negócios, conversas e tarefas próprios.'),
  ('marketing', 'Marketing', 'Cria segmentos, campanhas e formulários; acompanha origem e conversão.'),
  ('suporte',   'Suporte/CS', 'Acompanha clientes ativos, solicitações, implantação e renovação da carteira.'),
  ('leitura',   'Somente leitura', 'Consulta informações sem alterar registros.')
on conflict (key) do update set name = excluded.name, description = excluded.description;

-- Administrador: todos os módulos e todas as ações, na empresa inteira.
insert into public.role_permissions (role_key, module, action, scope)
select 'admin', m.module, a.action, 'tenant'
from unnest(array[
  'dashboard','leads','contacts','companies','pipeline','inbox','activities','automation',
  'marketing','proposals','support','reports','integrations','settings','administration'
]) as m(module)
cross join unnest(array['view','create','edit','delete','export','configure','admin']) as a(action);

-- Gestor comercial
insert into public.role_permissions (role_key, module, action, scope) values
  ('gestor', 'dashboard',      'view',   'team'),
  ('gestor', 'leads',          'view',   'team'),
  ('gestor', 'leads',          'create', 'team'),
  ('gestor', 'leads',          'edit',   'team'),
  ('gestor', 'leads',          'export', 'team'),
  ('gestor', 'contacts',       'view',   'team'),
  ('gestor', 'contacts',       'create', 'team'),
  ('gestor', 'contacts',       'edit',   'team'),
  ('gestor', 'companies',      'view',   'team'),
  ('gestor', 'companies',      'create', 'team'),
  ('gestor', 'companies',      'edit',   'team'),
  ('gestor', 'pipeline',       'view',   'team'),
  ('gestor', 'pipeline',       'create', 'team'),
  ('gestor', 'pipeline',       'edit',   'team'),
  ('gestor', 'activities',     'view',   'team'),
  ('gestor', 'activities',     'create', 'team'),
  ('gestor', 'activities',     'edit',   'team'),
  ('gestor', 'inbox',          'view',   'team'),
  ('gestor', 'inbox',          'create', 'team'),
  ('gestor', 'inbox',          'edit',   'team'),
  ('gestor', 'proposals',      'view',   'team'),
  ('gestor', 'proposals',      'create', 'team'),
  ('gestor', 'proposals',      'edit',   'team'),
  ('gestor', 'support',        'view',   'team'),
  ('gestor', 'reports',        'view',   'team'),
  ('gestor', 'reports',        'export', 'team'),
  ('gestor', 'marketing',      'view',   'tenant'),
  ('gestor', 'administration', 'view',   'team');

-- Vendedor/atendente: somente registros próprios.
insert into public.role_permissions (role_key, module, action, scope) values
  ('vendedor', 'dashboard',  'view',   'own'),
  ('vendedor', 'leads',      'view',   'own'),
  ('vendedor', 'leads',      'create', 'own'),
  ('vendedor', 'leads',      'edit',   'own'),
  ('vendedor', 'contacts',   'view',   'own'),
  ('vendedor', 'contacts',   'create', 'own'),
  ('vendedor', 'contacts',   'edit',   'own'),
  ('vendedor', 'companies',  'view',   'own'),
  ('vendedor', 'companies',  'create', 'own'),
  ('vendedor', 'companies',  'edit',   'own'),
  ('vendedor', 'pipeline',   'view',   'own'),
  ('vendedor', 'pipeline',   'create', 'own'),
  ('vendedor', 'pipeline',   'edit',   'own'),
  ('vendedor', 'activities', 'view',   'own'),
  ('vendedor', 'activities', 'create', 'own'),
  ('vendedor', 'activities', 'edit',   'own'),
  ('vendedor', 'inbox',      'view',   'own'),
  ('vendedor', 'inbox',      'create', 'own'),
  ('vendedor', 'inbox',      'edit',   'own'),
  ('vendedor', 'proposals',  'view',   'own'),
  ('vendedor', 'proposals',  'create', 'own'),
  ('vendedor', 'proposals',  'edit',   'own');

-- Marketing
insert into public.role_permissions (role_key, module, action, scope) values
  ('marketing', 'dashboard',  'view',      'tenant'),
  ('marketing', 'leads',      'view',      'tenant'),
  ('marketing', 'contacts',   'view',      'tenant'),
  ('marketing', 'companies',  'view',      'tenant'),
  ('marketing', 'marketing',  'view',      'tenant'),
  ('marketing', 'marketing',  'create',    'tenant'),
  ('marketing', 'marketing',  'edit',      'tenant'),
  ('marketing', 'marketing',  'export',    'tenant'),
  ('marketing', 'reports',    'view',      'tenant'),
  ('marketing', 'reports',    'export',    'tenant');

-- Suporte/CS: carteira da equipe.
insert into public.role_permissions (role_key, module, action, scope) values
  ('suporte', 'dashboard',  'view',   'team'),
  ('suporte', 'contacts',   'view',   'team'),
  ('suporte', 'companies',  'view',   'team'),
  ('suporte', 'support',    'view',   'team'),
  ('suporte', 'support',    'create', 'team'),
  ('suporte', 'support',    'edit',   'team'),
  ('suporte', 'activities', 'view',   'own'),
  ('suporte', 'activities', 'create', 'own'),
  ('suporte', 'activities', 'edit',   'own');

-- Somente leitura na empresa inteira.
insert into public.role_permissions (role_key, module, action, scope) values
  ('leitura', 'dashboard', 'view', 'tenant'),
  ('leitura', 'leads',     'view', 'tenant'),
  ('leitura', 'contacts',  'view', 'tenant'),
  ('leitura', 'companies', 'view', 'tenant'),
  ('leitura', 'pipeline',  'view', 'tenant'),
  ('leitura', 'reports',   'view', 'tenant'),
  ('leitura', 'marketing', 'view', 'tenant');
