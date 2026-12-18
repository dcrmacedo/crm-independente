import type { SupabaseClient } from '@supabase/supabase-js';
import type { Contact, RecordStatus } from './types';
import { CONTACT_SORTS, normalizeWhatsapp, onlyDigits, safeSort, sanitizeSearch, type ContactSort } from './validators';

export const CONTACT_LIST_COLUMNS =
  'id, first_name, last_name, email, phone, whatsapp, job_title, company_id, source, owner_user_id, tags, status, created_at, updated_at';

export type ContactListRow = Pick<Contact, 'id' | 'first_name' | 'last_name' | 'email' | 'phone' | 'whatsapp' | 'job_title' | 'company_id' | 'source' | 'owner_user_id' | 'tags' | 'status' | 'created_at' | 'updated_at'>;

export interface ContactFilters {
  search: string;
  status: '' | RecordStatus;
  companyId: string;
  ownerId: string;
  source: string;
  tag: string;
}

export interface ContactListParams extends ContactFilters {
  tenantId: string;
  sort: string;
  dir: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

/** Lista paginada com pesquisa (nome, e-mail, telefone, WhatsApp) e filtros. Escopo pela RLS. */
export async function listContacts(db: SupabaseClient, p: ContactListParams) {
  let q = db.from('contacts').select(CONTACT_LIST_COLUMNS, { count: 'exact' }).eq('tenant_id', p.tenantId);
  if (p.status) q = q.eq('status', p.status);
  if (p.companyId) q = q.eq('company_id', p.companyId);
  if (p.ownerId) q = q.eq('owner_user_id', p.ownerId);
  if (p.source) q = q.eq('source', p.source);
  if (p.tag) q = q.contains('tags', [p.tag]);

  const term = sanitizeSearch(p.search);
  const digits = onlyDigits(p.search);
  if (term) {
    const parts = [
      `first_name.ilike.*${term}*`,
      `last_name.ilike.*${term}*`,
      `email.ilike.*${term}*`,
    ];
    if (digits.length >= 3) parts.push(`phone.ilike.*${digits}*`, `whatsapp.ilike.*${digits}*`);
    q = q.or(parts.join(','));
  }

  const sort = safeSort<ContactSort>(p.sort, CONTACT_SORTS, 'first_name');
  const from = (p.page - 1) * p.pageSize;
  const { data, error, count } = await q
    .order(sort, { ascending: p.dir === 'asc' })
    .order('id', { ascending: true })
    .range(from, from + p.pageSize - 1);
  if (error) throw error;
  return { rows: (data ?? []) as ContactListRow[], total: count ?? 0 };
}

export async function getContact(db: SupabaseClient, id: string): Promise<Contact | null> {
  const { data, error } = await db.from('contacts').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return (data as Contact | null) ?? null;
}

export interface ContactPayload {
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  whatsapp: string;
  job_title: string;
  company_id: string;
  department: string;
  source: string;
  owner_user_id: string;
  notes: string;
  tags: string[];
}

export function toContactRow(f: ContactPayload) {
  const nul = (v: string) => (v.trim() ? v.trim() : null);
  return {
    first_name: f.first_name.trim(),
    last_name: nul(f.last_name),
    email: f.email.trim() ? f.email.trim().toLowerCase() : null,
    phone: onlyDigits(f.phone) || null,
    whatsapp: normalizeWhatsapp(f.whatsapp),
    job_title: nul(f.job_title),
    company_id: f.company_id || null,
    department: nul(f.department),
    source: f.source,
    owner_user_id: f.owner_user_id || null,
    notes: nul(f.notes),
    tags: f.tags,
  };
}

export async function createContact(db: SupabaseClient, tenantId: string, f: ContactPayload): Promise<string> {
  const { data, error } = await db
    .from('contacts')
    .insert({ ...toContactRow(f), tenant_id: tenantId })
    .select('id')
    .single();
  if (error) throw error;
  return (data as { id: string }).id;
}

export async function updateContact(db: SupabaseClient, id: string, f: ContactPayload): Promise<void> {
  const { error } = await db.from('contacts').update(toContactRow(f)).eq('id', id);
  if (error) throw error;
}

/** Desativação lógica: o contato e seu histórico permanecem. */
export async function setContactStatus(db: SupabaseClient, id: string, status: RecordStatus): Promise<void> {
  const { error } = await db.from('contacts').update({ status }).eq('id', id);
  if (error) throw error;
}

/** Contatos de uma empresa (a RLS limita aos contatos que o usuário enxerga). */
export async function listContactsOfCompany(db: SupabaseClient, tenantId: string, companyId: string) {
  const { data, error } = await db
    .from('contacts')
    .select(CONTACT_LIST_COLUMNS)
    .eq('tenant_id', tenantId)
    .eq('company_id', companyId)
    .order('first_name', { ascending: true })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as ContactListRow[];
}

export async function getDuplicateRules(db: SupabaseClient, tenantId: string) {
  const { data, error } = await db
    .from('contact_duplicate_rules')
    .select('rule, enabled')
    .eq('tenant_id', tenantId);
  if (error) throw error;
  // Padrão do banco quando não há linha: e-mail e WhatsApp ligados, telefone desligado.
  const map: Record<string, boolean> = { email: true, whatsapp: true, phone: false };
  for (const r of (data ?? []) as { rule: string; enabled: boolean }[]) map[r.rule] = r.enabled;
  return map;
}

export async function saveDuplicateRule(db: SupabaseClient, tenantId: string, rule: string, enabled: boolean) {
  const { error } = await db
    .from('contact_duplicate_rules')
    .upsert({ tenant_id: tenantId, rule, enabled }, { onConflict: 'tenant_id,rule' });
  if (error) throw error;
}
