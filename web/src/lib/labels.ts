// Rótulos em português para papéis, módulos e ações (exibição apenas).
export const MODULE_LABELS: Record<string, string> = {
  dashboard: 'Visão geral',
  leads: 'Leads',
  contacts: 'Contatos',
  companies: 'Empresas',
  pipeline: 'Negócios',
  inbox: 'Caixa de entrada',
  activities: 'Atividades',
  automation: 'Automações',
  marketing: 'Marketing',
  proposals: 'Propostas',
  support: 'Suporte/CS',
  reports: 'Relatórios',
  integrations: 'Integrações',
  settings: 'Configurações',
  administration: 'Administração',
};

export const ACTION_LABELS: Record<string, string> = {
  view: 'Visualizar',
  create: 'Criar',
  edit: 'Editar',
  delete: 'Excluir',
  export: 'Exportar',
  configure: 'Configurar',
  admin: 'Administrar',
};

export const SCOPE_LABELS: Record<string, string> = {
  own: 'Próprios',
  team: 'Equipe',
  tenant: 'Empresa toda',
};

export const STATUS_LABELS: Record<string, string> = {
  active: 'Ativo',
  suspended: 'Suspenso',
  invited: 'Convidado',
};

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
}

export const SOURCE_LABELS: Record<string, string> = {
  manual: 'Cadastro manual',
  site: 'Site',
  indicacao: 'Indicação',
  importacao: 'Importação',
  evento: 'Evento',
  outro: 'Outro',
};
