import type { SupabaseClient } from '@supabase/supabase-js';
import { actionLabel } from '../crm/audit';
import { validatePeriod, toIsoDate, type PeriodRange } from '../reports/reports';

export const AUDIT_PAGE_SIZE = 20;
export const AUDIT_EXPORT_LIMIT = 1000;
const RPC_MAX_PAGE = 200;

export interface AuditFilters {
  from: string;
  to: string;
  action: string;
  entity: string;
  actor: string;
}

export interface AuditRow {
  id: number;
  created_at: string;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  metadata: Record<string, unknown> | null;
  total_count: number;
}

/** Entidades conhecidas no registro de auditoria (filtro da tela). */
export const AUDIT_ENTITIES: { value: string; label: string }[] = [
  { value: 'contacts', label: 'Contatos' },
  { value: 'companies', label: 'Empresas' },
  { value: 'opportunities', label: 'Oportunidades' },
  { value: 'tickets', label: 'Chamados' },
  { value: 'tasks', label: 'Tarefas' },
  { value: 'automation_flows', label: 'Automações' },
  { value: 'whatsapp_conversations', label: 'Conversas' },
  { value: 'api_keys', label: 'Chaves de API' },
  { value: 'webhook_endpoints', label: 'Webhooks' },
  { value: 'memberships', label: 'Vínculos' },
  { value: 'invitations', label: 'Convites' },
  { value: 'privacy', label: 'Exportações de privacidade' },
  { value: 'retention', label: 'Retenção' },
];

const SECURITY_LABELS: Record<string, string> = {
  'lgpd.exported': 'Dados do titular exportados',
  'lgpd.deleted': 'Exclusão lógica do titular',
  'lgpd.anonymized': 'Titular anonimizado',
  'contact.consent_recorded': 'Consentimento registrado',
  'privacy.exported': 'Exportação de auditoria ou titular',
  'retention.policy_set': 'Política de retenção alterada',
  'retention.ran': 'Expurgo por retenção executado',
  'report.exported': 'Relatório exportado',
};

/** Rótulo legível; ações sem rótulo aparecem com o código original. */
export function auditActionLabel(action: string): string {
  return SECURITY_LABELS[action] ?? actionLabel(action);
}

/** Valida período e monta os parâmetros da RPC. Retorna erro em texto ou os parâmetros. */
export function buildAuditParams(
  tenantId: string,
  f: AuditFilters,
  page: number,
): { error: string } | { params: Record<string, unknown> } {
  const range: PeriodRange = { from: f.from || null, to: f.to || null };
  const err = validatePeriod(range);
  if (err) return { error: err };
  const safePage = Math.max(1, Math.floor(page));
  return {
    params: {
      p_tenant: tenantId,
      p_from: range.from,
      p_to: range.to,
      p_action: f.action || null,
      p_entity: f.entity || null,
      p_actor: f.actor || null,
      p_limit: AUDIT_PAGE_SIZE,
      p_offset: (safePage - 1) * AUDIT_PAGE_SIZE,
    },
  };
}

/** Campos alterados (somente nomes) e contagens. Nunca valores. */
export function describeFields(metadata: Record<string, unknown> | null): string {
  if (!metadata) return '';
  const parts: string[] = [];
  const fields = metadata.fields;
  if (Array.isArray(fields) && fields.length) parts.push(fields.map(String).join(', '));
  for (const [key, value] of Object.entries(metadata)) {
    if (key === 'fields') continue;
    if (typeof value === 'number') parts.push(`${key}: ${value}`);
  }
  return parts.join(' · ');
}

/** Converte linhas de auditoria em registros de CSV. Só nomes de campos e contagens entram no arquivo. */
export function auditCsvRows(rows: AuditRow[]): Record<string, unknown>[] {
  return rows.map((r) => ({
    data: new Date(r.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }),
    acao: auditActionLabel(r.action),
    codigo: r.action,
    entidade: r.entity,
    identificador: r.entity_id ?? '',
    responsavel: r.actor_name ?? '',
    detalhes: describeFields(r.metadata),
  }));
}

/**
 * Percorre as páginas da RPC até o limite de exportação. Recebe a função de busca de fora,
 * para que a regra de paginação seja testável sem banco.
 */
export async function collectAuditPages(
  fetchPage: (offset: number, limit: number) => Promise<AuditRow[]>,
  limit: number = AUDIT_EXPORT_LIMIT,
): Promise<{ rows: AuditRow[]; truncated: boolean }> {
  const rows: AuditRow[] = [];
  let offset = 0;
  while (rows.length < limit) {
    const want = Math.min(RPC_MAX_PAGE, limit - rows.length);
    const page = await fetchPage(offset, want);
    rows.push(...page);
    if (page.length < want) return { rows, truncated: false };
    offset += page.length;
  }
  return { rows, truncated: true };
}

export async function searchAudit(
  db: SupabaseClient,
  tenantId: string,
  f: AuditFilters,
  page: number,
): Promise<{ rows: AuditRow[]; total: number }> {
  const built = buildAuditParams(tenantId, f, page);
  if ('error' in built) throw new Error(built.error);
  const { data, error } = await db.rpc('audit_search', built.params);
  if (error) throw error;
  const rows = (data ?? []) as AuditRow[];
  return { rows, total: rows.length ? Number(rows[0].total_count) : 0 };
}

export async function listAuditActions(db: SupabaseClient, tenantId: string): Promise<string[]> {
  const { data, error } = await db.rpc('audit_actions', { p_tenant: tenantId });
  if (error) throw error;
  return ((data ?? []) as { action: string }[]).map((r) => r.action);
}

/** Exporta a trilha filtrada. O registro de exportação na auditoria é gravado antes do download. */
export async function exportAudit(
  db: SupabaseClient,
  tenantId: string,
  f: AuditFilters,
): Promise<{ rows: AuditRow[]; truncated: boolean }> {
  const built = buildAuditParams(tenantId, f, 1);
  if ('error' in built) throw new Error(built.error);
  const result = await collectAuditPages(async (offset, limit) => {
    const { data, error } = await db.rpc('audit_search', {
      ...built.params,
      p_limit: limit,
      p_offset: offset,
    });
    if (error) throw error;
    return (data ?? []) as AuditRow[];
  });
  const { error } = await db.rpc('register_privacy_export', {
    p_tenant: tenantId,
    p_kind: 'auditoria',
    p_rows: result.rows.length,
  });
  if (error) throw error;
  return result;
}

export function defaultAuditFilters(today: Date = new Date()): AuditFilters {
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29);
  return { from: toIsoDate(from), to: toIsoDate(today), action: '', entity: '', actor: '' };
}

export function auditFileName(f: AuditFilters, today: Date = new Date()): string {
  const to = f.to || toIsoDate(today);
  return `auditoria-${f.from || 'inicio'}-${to}.csv`;
}
