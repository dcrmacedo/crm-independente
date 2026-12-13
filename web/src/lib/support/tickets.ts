import type { SupabaseClient } from '@supabase/supabase-js';
import type { RecordStatus } from '../crm/types';
import { safeSort, sanitizeSearch } from '../crm/validators';

export const TICKET_CATEGORIES = [
  { value: 'duvida', label: 'Dúvida' },
  { value: 'bug', label: 'Erro no sistema' },
  { value: 'implantacao', label: 'Implantação' },
  { value: 'cobranca', label: 'Cobrança' },
  { value: 'solicitacao', label: 'Solicitação' },
  { value: 'outro', label: 'Outro' },
] as const;

export const TICKET_PRIORITIES = [
  { value: 'baixa', label: 'Baixa' },
  { value: 'media', label: 'Média' },
  { value: 'alta', label: 'Alta' },
  { value: 'urgente', label: 'Urgente' },
] as const;

export const TICKET_STATES = [
  { value: 'aberto', label: 'Aberto' },
  { value: 'em_andamento', label: 'Em andamento' },
  { value: 'aguardando_cliente', label: 'Aguardando cliente' },
  { value: 'resolvido', label: 'Resolvido' },
  { value: 'fechado', label: 'Fechado' },
] as const;

export const TICKET_SORTS = {
  updated_at: 'Atualização',
  number: 'Número',
  subject: 'Assunto',
  priority: 'Prioridade',
  state: 'Situação',
  sla_due_at: 'Prazo (SLA)',
} as const;
export type TicketSort = keyof typeof TICKET_SORTS;

export type TicketState = (typeof TICKET_STATES)[number]['value'];
export type TicketPriority = (typeof TICKET_PRIORITIES)[number]['value'];

export const TICKET_COLUMNS =
  'id, number, subject, description, category, priority, state, status, company_id, contact_id, owner_user_id, sla_due_at, resolved_at, closed_at, created_at, updated_at';

export interface Ticket {
  id: string;
  number: number;
  subject: string;
  description: string | null;
  category: string;
  priority: TicketPriority;
  state: TicketState;
  status: RecordStatus;
  company_id: string | null;
  contact_id: string | null;
  owner_user_id: string | null;
  sla_due_at: string | null;
  resolved_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Chamado vencido: ainda aberto, com prazo definido e já passado. */
export function isSlaBreached(t: Pick<Ticket, 'state' | 'sla_due_at'>, now: Date = new Date()): boolean {
  if (!t.sla_due_at) return false;
  if (t.state === 'resolvido' || t.state === 'fechado') return false;
  return new Date(t.sla_due_at).getTime() < now.getTime();
}

export interface TicketFormValues {
  subject: string;
  description: string;
  category: string;
  priority: string;
  company_id: string;
  contact_id: string;
  owner_user_id: string;
  sla_due_at: string;
}

export function validateSubject(raw: string): string | null {
  const t = raw.trim();
  if (t.length < 3) return 'O assunto deve ter pelo menos 3 caracteres.';
  if (t.length > 160) return 'Use até 160 caracteres no assunto.';
  return null;
}

export function validateDescription(raw: string): string | null {
  return raw.length > 4000 ? 'Use até 4000 caracteres na descrição.' : null;
}

export function validateComment(raw: string): string | null {
  const t = raw.trim();
  if (t.length < 1) return 'Escreva o comentário antes de enviar.';
  if (t.length > 4000) return 'Use até 4000 caracteres no comentário.';
  return null;
}

/** Prazo opcional (datetime-local). Vazio é permitido; preenchido precisa ser uma data válida. */
export function validateSla(raw: string): string | null {
  if (!raw) return null;
  return Number.isNaN(new Date(raw).getTime()) ? 'Prazo inválido.' : null;
}

export function toTicketRow(f: TicketFormValues) {
  return {
    subject: f.subject.trim(),
    description: f.description.trim() || null,
    category: f.category,
    priority: f.priority,
    company_id: f.company_id || null,
    contact_id: f.contact_id || null,
    owner_user_id: f.owner_user_id || null,
    sla_due_at: f.sla_due_at ? new Date(f.sla_due_at).toISOString() : null,
  };
}

export interface TicketListParams {
  tenantId: string;
  search: string;
  state: string;
  priority: string;
  category: string;
  ownerId: string;
  companyId: string;
  status: '' | RecordStatus;
  sort: string;
  dir: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

export async function listTickets(db: SupabaseClient, p: TicketListParams) {
  let q = db.from('tickets').select(TICKET_COLUMNS, { count: 'exact' }).eq('tenant_id', p.tenantId);
  if (p.state) q = q.eq('state', p.state);
  if (p.priority) q = q.eq('priority', p.priority);
  if (p.category) q = q.eq('category', p.category);
  if (p.ownerId) q = q.eq('owner_user_id', p.ownerId);
  if (p.companyId) q = q.eq('company_id', p.companyId);
  if (p.status) q = q.eq('status', p.status);
  const term = sanitizeSearch(p.search);
  const digits = p.search.replace(/\D/g, '');
  if (digits && digits.length === p.search.replace(/\s/g, '').length && digits.length <= 9) {
    q = q.eq('number', Number(digits));
  } else if (term) {
    q = q.ilike('subject', `%${term}%`);
  }
  const sort = safeSort<TicketSort>(p.sort, TICKET_SORTS, 'updated_at');
  const from = (p.page - 1) * p.pageSize;
  const { data, error, count } = await q
    .order(sort, { ascending: p.dir === 'asc', nullsFirst: false })
    .order('id', { ascending: true })
    .range(from, from + p.pageSize - 1);
  if (error) throw error;
  return { rows: (data ?? []) as Ticket[], total: count ?? 0 };
}

export async function getTicket(db: SupabaseClient, id: string): Promise<Ticket | null> {
  const { data, error } = await db.from('tickets').select(TICKET_COLUMNS).eq('id', id).maybeSingle();
  if (error) throw error;
  return (data as unknown as Ticket | null) ?? null;
}

export async function createTicket(db: SupabaseClient, tenantId: string, f: TicketFormValues): Promise<string> {
  const { data, error } = await db
    .from('tickets')
    .insert({ ...toTicketRow(f), tenant_id: tenantId })
    .select('id')
    .single();
  if (error) throw error;
  return (data as { id: string }).id;
}

export async function updateTicket(db: SupabaseClient, id: string, f: TicketFormValues): Promise<void> {
  const { error } = await db.from('tickets').update(toTicketRow(f)).eq('id', id);
  if (error) throw error;
}

export async function setTicketState(db: SupabaseClient, id: string, state: TicketState): Promise<void> {
  const { error } = await db.from('tickets').update({ state }).eq('id', id);
  if (error) throw error;
}

export async function setTicketStatus(db: SupabaseClient, id: string, status: RecordStatus): Promise<void> {
  const { error } = await db.from('tickets').update({ status }).eq('id', id);
  if (error) throw error;
}

export interface TicketComment {
  id: string;
  author_id: string | null;
  body: string;
  internal: boolean;
  created_at: string;
}

export async function listTicketComments(db: SupabaseClient, ticketId: string): Promise<TicketComment[]> {
  const { data, error } = await db
    .from('ticket_comments')
    .select('id, author_id, body, internal, created_at')
    .eq('ticket_id', ticketId)
    .order('created_at', { ascending: true })
    .limit(300);
  if (error) throw error;
  return (data ?? []) as TicketComment[];
}

export async function addTicketComment(db: SupabaseClient, tenantId: string, ticketId: string, body: string, internal: boolean) {
  const { error } = await db
    .from('ticket_comments')
    .insert({ tenant_id: tenantId, ticket_id: ticketId, body: body.trim(), internal });
  if (error) throw error;
}

export interface TicketHistoryRow {
  id: number;
  from_state: string | null;
  to_state: string;
  from_priority: string | null;
  to_priority: string;
  from_owner: string | null;
  to_owner: string | null;
  changed_at: string;
}

export async function listTicketHistory(db: SupabaseClient, tenantId: string, ticketId: string): Promise<TicketHistoryRow[]> {
  const { data, error } = await db
    .from('ticket_history')
    .select('id, from_state, to_state, from_priority, to_priority, from_owner, to_owner, changed_at')
    .eq('tenant_id', tenantId)
    .eq('ticket_id', ticketId)
    .order('changed_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as TicketHistoryRow[];
}

export function stateLabel(value: string): string {
  return TICKET_STATES.find((s) => s.value === value)?.label ?? value;
}
export function priorityLabel(value: string): string {
  return TICKET_PRIORITIES.find((p) => p.value === value)?.label ?? value;
}
export function categoryLabel(value: string): string {
  return TICKET_CATEGORIES.find((c) => c.value === value)?.label ?? value;
}
