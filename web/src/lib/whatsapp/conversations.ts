import type { SupabaseClient } from '@supabase/supabase-js';
import { safeSort } from '../crm/validators';

/** Janela de atendimento do provedor: 24 horas desde a última mensagem recebida (espelha o banco). */
export const WINDOW_MS = 24 * 60 * 60 * 1000;

export function isWithinWindow(lastInboundAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!lastInboundAt) return false;
  const t = new Date(lastInboundAt).getTime();
  if (Number.isNaN(t)) return false;
  return now.getTime() - t < WINDOW_MS;
}

export function windowRemainingMs(lastInboundAt: string | null | undefined, now: Date = new Date()): number {
  if (!lastInboundAt) return 0;
  const t = new Date(lastInboundAt).getTime();
  return Math.max(0, t + WINDOW_MS - now.getTime());
}

const E164 = /^\+[1-9][0-9]{7,14}$/;
export function isE164(value: string): boolean {
  return E164.test(value);
}

/** Mesma regra do banco (to_e164): 10 ou 11 dígitos sem DDI são do Brasil (+55). */
export function toE164Preview(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (/^\+[1-9][0-9]{7,14}$/.test(raw)) return raw;
  if (/^[1-9][0-9]{9,10}$/.test(raw)) return `+55${raw}`;
  if (/^[1-9][0-9]{7,14}$/.test(raw)) return `+${raw}`;
  return null;
}

/** Chave de envio: um UUID por tentativa de envio. Repetir o mesmo envio reaproveita a chave. */
export function newClientKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `k-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export const MESSAGE_MAX = 4096;
export function validateOutgoing(raw: string): string | null {
  const t = raw.trim();
  if (t.length < 1) return 'Escreva a mensagem antes de enviar.';
  if (t.length > MESSAGE_MAX) return `Use até ${MESSAGE_MAX} caracteres.`;
  return null;
}

export const CONVERSATION_COLUMNS =
  'id, account_id, contact_id, company_id, ticket_id, phone, state, owner_user_id, unread, tags, last_inbound_at, last_message_at, created_at';

export interface Conversation {
  id: string;
  account_id: string;
  contact_id: string | null;
  company_id: string | null;
  ticket_id: string | null;
  phone: string;
  state: 'open' | 'closed';
  owner_user_id: string | null;
  unread: boolean;
  tags: string[];
  last_inbound_at: string | null;
  last_message_at: string | null;
  created_at: string;
}

export const CONVERSATION_SORTS = {
  last_message_at: 'Última mensagem',
  created_at: 'Abertura',
  phone: 'Número',
} as const;
export type ConversationSort = keyof typeof CONVERSATION_SORTS;

export interface ConversationListParams {
  tenantId: string;
  state: '' | 'open' | 'closed';
  unreadOnly: boolean;
  ownerId: string;
  phoneDigits: string;
  sort: string;
  dir: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

export async function listConversations(db: SupabaseClient, p: ConversationListParams) {
  let q = db.from('whatsapp_conversations').select(CONVERSATION_COLUMNS, { count: 'exact' }).eq('tenant_id', p.tenantId);
  if (p.state) q = q.eq('state', p.state);
  if (p.unreadOnly) q = q.eq('unread', true);
  if (p.ownerId) q = q.eq('owner_user_id', p.ownerId);
  if (p.phoneDigits) q = q.ilike('phone', `%${p.phoneDigits}%`);
  const sort = safeSort<ConversationSort>(p.sort, CONVERSATION_SORTS, 'last_message_at');
  const from = (p.page - 1) * p.pageSize;
  const { data, error, count } = await q
    .order(sort, { ascending: p.dir === 'asc', nullsFirst: false })
    .order('id', { ascending: true })
    .range(from, from + p.pageSize - 1);
  if (error) throw error;
  return { rows: (data ?? []) as Conversation[], total: count ?? 0 };
}

export async function getConversation(db: SupabaseClient, id: string): Promise<Conversation | null> {
  const { data, error } = await db.from('whatsapp_conversations').select(CONVERSATION_COLUMNS).eq('id', id).maybeSingle();
  if (error) throw error;
  return (data as unknown as Conversation | null) ?? null;
}

export interface MessageRow {
  id: string;
  direction: 'in' | 'out';
  body: string;
  status: 'received' | 'queued' | 'sent' | 'delivered' | 'read' | 'failed';
  occurred_at: string;
}

export async function listMessages(db: SupabaseClient, conversationId: string): Promise<MessageRow[]> {
  const { data, error } = await db
    .from('whatsapp_messages')
    .select('id, direction, body, status, occurred_at')
    .eq('conversation_id', conversationId)
    .order('occurred_at', { ascending: true })
    .limit(300);
  if (error) throw error;
  return (data ?? []) as MessageRow[];
}

export async function setConversationUnread(db: SupabaseClient, id: string, unread: boolean) {
  const { error } = await db.from('whatsapp_conversations').update({ unread }).eq('id', id);
  if (error) throw error;
}

export async function setConversationState(db: SupabaseClient, id: string, state: 'open' | 'closed') {
  const { error } = await db.from('whatsapp_conversations').update({ state }).eq('id', id);
  if (error) throw error;
}

export async function assignConversation(db: SupabaseClient, id: string, ownerId: string | null) {
  const { error } = await db.from('whatsapp_conversations').update({ owner_user_id: ownerId }).eq('id', id);
  if (error) throw error;
}

export async function setConversationTags(db: SupabaseClient, id: string, tags: string[]) {
  const { error } = await db.from('whatsapp_conversations').update({ tags }).eq('id', id);
  if (error) throw error;
}

export async function startConversation(db: SupabaseClient, accountId: string, contactId: string): Promise<string> {
  const { data, error } = await db.rpc('start_whatsapp_conversation', { p_account: accountId, p_contact: contactId });
  if (error) throw error;
  return data as string;
}

export async function queueMessage(db: SupabaseClient, conversationId: string, body: string, clientKey: string): Promise<string> {
  const { data, error } = await db.rpc('queue_whatsapp_message', {
    p_conversation: conversationId,
    p_body: body.trim(),
    p_client_key: clientKey,
  });
  if (error) throw error;
  return data as string;
}

export type ConsentStatus = 'granted' | 'revoked';
export type ConsentSource = 'formulario' | 'presencial' | 'importacao' | 'outro';

export async function getConsent(db: SupabaseClient, contactId: string): Promise<{ status: ConsentStatus; recorded_at: string } | null> {
  const { data, error } = await db
    .from('whatsapp_consents')
    .select('status, recorded_at')
    .eq('contact_id', contactId)
    .maybeSingle();
  if (error) throw error;
  return (data as { status: ConsentStatus; recorded_at: string } | null) ?? null;
}

export async function recordConsent(db: SupabaseClient, contactId: string, status: ConsentStatus, source: ConsentSource) {
  const { error } = await db.rpc('record_whatsapp_consent', { p_contact: contactId, p_status: status, p_source: source });
  if (error) throw error;
}

export interface WhatsappAccount {
  id: string;
  provider: string;
  label: string;
  phone_number_id: string;
  status: 'active' | 'inactive';
}

export async function listAccounts(db: SupabaseClient, tenantId: string): Promise<WhatsappAccount[]> {
  const { data, error } = await db
    .from('whatsapp_accounts')
    .select('id, provider, label, phone_number_id, status')
    .eq('tenant_id', tenantId)
    .order('label', { ascending: true });
  if (error) throw error;
  return (data ?? []) as WhatsappAccount[];
}

export async function createAccount(db: SupabaseClient, tenantId: string, provider: string, label: string, phoneNumberId: string) {
  const { error } = await db.from('whatsapp_accounts').insert({
    tenant_id: tenantId,
    provider: provider.trim(),
    label: label.trim(),
    phone_number_id: phoneNumberId.trim(),
    status: 'active',
  });
  if (error) throw error;
}

export async function setAccountStatus(db: SupabaseClient, id: string, status: 'active' | 'inactive') {
  const { error } = await db.from('whatsapp_accounts').update({ status }).eq('id', id);
  if (error) throw error;
}
