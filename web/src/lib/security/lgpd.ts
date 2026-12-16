import type { SupabaseClient } from '@supabase/supabase-js';

export const PURPOSE_LABELS: Record<string, string> = {
  comercial: 'Comercial (relacionamento e propostas)',
  marketing: 'Marketing (campanhas e novidades)',
  atendimento: 'Atendimento (suporte e conversas)',
};

export const LEGAL_BASIS_LABELS: Record<string, string> = {
  consentimento: 'Consentimento do titular',
  execucao_contrato: 'Execução de contrato',
  legitimo_interesse: 'Legítimo interesse',
  obrigacao_legal: 'Obrigação legal',
};

export const CONSENT_SOURCE_LABELS: Record<string, string> = {
  formulario: 'Formulário',
  presencial: 'Presencial',
  importacao: 'Importação',
  outro: 'Outro',
};

export const RETENTION_LABELS: Record<string, string> = {
  mensagens_whatsapp: 'Texto de mensagens do WhatsApp',
  uso_api: 'Registros de uso da API',
};

export const REASON_MIN = 10;
export const REASON_MAX = 500;
export const RETENTION_MIN_DAYS = 30;
export const RETENTION_MAX_DAYS = 3650;

export interface ConsentRow {
  purpose: string;
  legal_basis: string;
  status: 'granted' | 'revoked';
  source: string;
  recorded_at: string;
}

export interface LgpdContact {
  id: string;
  first_name: string;
  last_name: string | null;
  email: string | null;
  status: string;
  deleted_at: string | null;
  anonymized_at: string | null;
}

export interface LgpdRequestRow {
  kind: 'exportacao' | 'exclusao_logica' | 'anonimizacao';
  created_at: string;
  counts: Record<string, number>;
}

export interface RetentionRow {
  kind: string;
  retention_days: number;
  updated_at: string;
}

/** Justificativa obrigatória para qualquer ato sobre o titular (registrada em lgpd_requests). */
export function validateReason(value: string): string | null {
  const v = value.trim();
  if (v.length < REASON_MIN) return `Informe a justificativa (mínimo de ${REASON_MIN} caracteres).`;
  if (v.length > REASON_MAX) return `A justificativa deve ter no máximo ${REASON_MAX} caracteres.`;
  return null;
}

export function validateRetentionDays(value: number): string | null {
  if (!Number.isInteger(value)) return 'Informe um número inteiro de dias.';
  if (value < RETENTION_MIN_DAYS || value > RETENTION_MAX_DAYS) {
    return `O prazo deve ficar entre ${RETENTION_MIN_DAYS} e ${RETENTION_MAX_DAYS} dias.`;
  }
  return null;
}

/**
 * Remove caracteres que alteram a sintaxe de filtros do PostgREST (vírgula, parênteses, asterisco,
 * percentual e barra). A RLS continua valendo, então isto só evita filtros quebrados.
 */
export function sanitizeSearchTerm(term: string): string {
  return term.replace(/[,()*%\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function contactDisplayName(c: Pick<LgpdContact, 'first_name' | 'last_name'>): string {
  return [c.first_name, c.last_name].filter(Boolean).join(' ');
}

/** Estado do titular para bloquear ações: anonimizado é final; excluído não aceita nova exclusão. */
export function contactLgpdState(c: LgpdContact): { anonymized: boolean; deleted: boolean } {
  return { anonymized: c.anonymized_at !== null, deleted: c.deleted_at !== null };
}

export function exportFileName(contactId: string, today: Date = new Date()): string {
  const y = today.getFullYear();
  const m = String(today.getMonth() + 1).padStart(2, '0');
  const d = String(today.getDate()).padStart(2, '0');
  return `titular-${contactId.slice(0, 8)}-${y}${m}${d}.json`;
}

export async function searchContacts(db: SupabaseClient, tenantId: string, term: string): Promise<LgpdContact[]> {
  const t = sanitizeSearchTerm(term);
  if (t.length < 2) return [];
  const { data, error } = await db
    .from('contacts')
    .select('id, first_name, last_name, email, status, deleted_at, anonymized_at')
    .eq('tenant_id', tenantId)
    .or(`first_name.ilike.%${t}%,last_name.ilike.%${t}%,email.ilike.%${t}%`)
    .order('first_name')
    .limit(20);
  if (error) throw error;
  return (data ?? []) as LgpdContact[];
}

export async function listConsents(db: SupabaseClient, tenantId: string, contactId: string): Promise<ConsentRow[]> {
  const { data, error } = await db
    .from('contact_consents')
    .select('purpose, legal_basis, status, source, recorded_at')
    .eq('tenant_id', tenantId)
    .eq('contact_id', contactId)
    .order('purpose');
  if (error) throw error;
  return (data ?? []) as ConsentRow[];
}

export async function recordConsent(
  db: SupabaseClient,
  tenantId: string,
  contactId: string,
  input: { purpose: string; legalBasis: string; status: 'granted' | 'revoked'; source: string },
): Promise<void> {
  const { error } = await db.rpc('record_contact_consent', {
    p_tenant: tenantId,
    p_contact: contactId,
    p_purpose: input.purpose,
    p_legal_basis: input.legalBasis,
    p_status: input.status,
    p_source: input.source,
  });
  if (error) throw error;
}

/** Exporta os dados do titular em JSON. A RPC grava o registro em lgpd_requests e na auditoria. */
export async function exportContactData(db: SupabaseClient, tenantId: string, contactId: string, reason: string): Promise<unknown> {
  const { data, error } = await db.rpc('lgpd_export_contact', {
    p_tenant: tenantId,
    p_contact: contactId,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  return data;
}

export async function deleteContactLogical(db: SupabaseClient, tenantId: string, contactId: string, reason: string): Promise<void> {
  const { error } = await db.rpc('lgpd_delete_contact', { p_tenant: tenantId, p_contact: contactId, p_reason: reason.trim() });
  if (error) throw error;
}

export async function anonymizeContact(
  db: SupabaseClient,
  tenantId: string,
  contactId: string,
  reason: string,
): Promise<{ mensagens: number; conversas: number }> {
  const { data, error } = await db.rpc('lgpd_anonymize_contact', {
    p_tenant: tenantId,
    p_contact: contactId,
    p_reason: reason.trim(),
  });
  if (error) throw error;
  return data as { mensagens: number; conversas: number };
}

export async function listLgpdRequests(db: SupabaseClient, tenantId: string): Promise<LgpdRequestRow[]> {
  const { data, error } = await db
    .from('lgpd_requests')
    .select('kind, created_at, counts')
    .eq('tenant_id', tenantId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  return (data ?? []) as LgpdRequestRow[];
}

export async function listRetention(db: SupabaseClient, tenantId: string): Promise<RetentionRow[]> {
  const { data, error } = await db
    .from('retention_policies')
    .select('kind, retention_days, updated_at')
    .eq('tenant_id', tenantId);
  if (error) throw error;
  return (data ?? []) as RetentionRow[];
}

export async function setRetention(db: SupabaseClient, tenantId: string, kind: string, days: number): Promise<void> {
  const { error } = await db.rpc('set_retention_policy', { p_tenant: tenantId, p_kind: kind, p_days: days });
  if (error) throw error;
}

export async function runRetention(db: SupabaseClient, tenantId: string, kind: string): Promise<{ rows: number; days: number }> {
  const { data, error } = await db.rpc('run_retention', { p_tenant: tenantId, p_kind: kind });
  if (error) throw error;
  const r = data as { rows: string | number; days: string | number };
  return { rows: Number(r.rows), days: Number(r.days) };
}
