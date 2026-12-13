import type { SupabaseClient } from '@supabase/supabase-js';
import type { Company, RecordStatus } from './types';
import { COMPANY_SORTS, onlyDigits, safeSort, sanitizeSearch, type CompanySort } from './validators';

export const COMPANY_LIST_COLUMNS =
  'id, legal_name, trade_name, cnpj, email, phone, status, owner_user_id, created_at, updated_at';

export interface CompanyListParams {
  tenantId: string;
  search: string;
  status: '' | RecordStatus;
  sort: string;
  dir: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

export type CompanyListRow = Pick<Company, 'id' | 'legal_name' | 'trade_name' | 'cnpj' | 'email' | 'phone' | 'status' | 'owner_user_id' | 'created_at' | 'updated_at'>;

/** Lista paginada com busca por nome, CNPJ e e-mail e filtro por situação. Escopo aplicado pela RLS. */
export async function listCompanies(db: SupabaseClient, p: CompanyListParams) {
  let q = db
    .from('companies')
    .select(COMPANY_LIST_COLUMNS, { count: 'exact' })
    .eq('tenant_id', p.tenantId);
  if (p.status) q = q.eq('status', p.status);

  const term = sanitizeSearch(p.search);
  const digits = onlyDigits(p.search);
  if (term) {
    const parts = [
      `legal_name.ilike.*${term}*`,
      `trade_name.ilike.*${term}*`,
      `email.ilike.*${term}*`,
    ];
    if (digits.length >= 3) parts.push(`cnpj.ilike.*${digits}*`);
    q = q.or(parts.join(','));
  }

  const sort = safeSort<CompanySort>(p.sort, COMPANY_SORTS, 'legal_name');
  const from = (p.page - 1) * p.pageSize;
  const { data, error, count } = await q
    .order(sort, { ascending: p.dir === 'asc' })
    .order('id', { ascending: true })
    .range(from, from + p.pageSize - 1);
  if (error) throw error;
  return { rows: (data ?? []) as CompanyListRow[], total: count ?? 0 };
}

export async function getCompany(db: SupabaseClient, id: string): Promise<Company | null> {
  const { data, error } = await db.from('companies').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return (data as Company | null) ?? null;
}

export interface CompanyPayload {
  legal_name: string;
  trade_name: string;
  cnpj: string;
  state_registration: string;
  email: string;
  phone: string;
  website: string;
  address_street: string;
  address_number: string;
  address_complement: string;
  address_district: string;
  address_city: string;
  address_state: string;
  address_zip: string;
  notes: string;
  owner_user_id: string;
}

/** Converte o formulário em payload: campos vazios viram null. */
export function toCompanyRow(f: CompanyPayload) {
  const nul = (v: string) => (v.trim() ? v.trim() : null);
  return {
    legal_name: f.legal_name.trim(),
    trade_name: f.trade_name.trim(),
    cnpj: onlyDigits(f.cnpj) || null,
    state_registration: nul(f.state_registration),
    email: f.email.trim() ? f.email.trim().toLowerCase() : null,
    phone: onlyDigits(f.phone) || null,
    website: nul(f.website),
    address_street: nul(f.address_street),
    address_number: nul(f.address_number),
    address_complement: nul(f.address_complement),
    address_district: nul(f.address_district),
    address_city: nul(f.address_city),
    address_state: f.address_state.trim() ? f.address_state.trim().toUpperCase() : null,
    address_zip: onlyDigits(f.address_zip) || null,
    notes: nul(f.notes),
    owner_user_id: f.owner_user_id || null,
  };
}

export async function createCompany(db: SupabaseClient, tenantId: string, f: CompanyPayload): Promise<string> {
  const { data, error } = await db
    .from('companies')
    .insert({ ...toCompanyRow(f), tenant_id: tenantId })
    .select('id')
    .single();
  if (error) throw error;
  return (data as { id: string }).id;
}

export async function updateCompany(db: SupabaseClient, id: string, f: CompanyPayload): Promise<void> {
  const { error } = await db.from('companies').update(toCompanyRow(f)).eq('id', id);
  if (error) throw error;
}

/** Desativação lógica: nunca exclui a empresa nem seu histórico. */
export async function setCompanyStatus(db: SupabaseClient, id: string, status: RecordStatus): Promise<void> {
  const { error } = await db.from('companies').update({ status }).eq('id', id);
  if (error) throw error;
}

export async function countCompanyContacts(db: SupabaseClient, companyId: string): Promise<number> {
  const { count, error } = await db
    .from('contacts')
    .select('id', { count: 'exact', head: true })
    .eq('company_id', companyId);
  if (error) throw error;
  return count ?? 0;
}

export async function listActiveCompanyOptions(db: SupabaseClient, tenantId: string) {
  const { data, error } = await db
    .from('companies')
    .select('id, trade_name')
    .eq('tenant_id', tenantId)
    .eq('status', 'active')
    .order('trade_name', { ascending: true })
    .limit(500);
  if (error) throw error;
  return (data ?? []) as { id: string; trade_name: string }[];
}
