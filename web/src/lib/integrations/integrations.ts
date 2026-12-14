import type { SupabaseClient } from '@supabase/supabase-js';
import { sanitizeSearch } from '../crm/validators';

// Espelho das regras do banco (CHECKs e RPCs das migrations 1030 a 1060). O banco é a fonte de verdade.

export const API_SCOPES = [
  { value: 'companies:read', label: 'Empresas (leitura)' },
  { value: 'contacts:read', label: 'Contatos (leitura)' },
  { value: 'opportunities:read', label: 'Oportunidades (leitura)' },
  { value: 'tickets:read', label: 'Chamados (leitura)' },
] as const;
export type ApiScope = (typeof API_SCOPES)[number]['value'];

export const WEBHOOK_EVENTS = [
  { value: 'opportunity.stage_changed', label: 'Oportunidade mudou de etapa' },
  { value: 'opportunity.won', label: 'Oportunidade ganha' },
  { value: 'opportunity.lost', label: 'Oportunidade perdida' },
  { value: 'ticket.created', label: 'Chamado criado' },
  { value: 'ticket.state_changed', label: 'Situação do chamado alterada' },
  { value: 'task.completed', label: 'Tarefa concluída' },
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]['value'];

export const DEFAULT_RATE_LIMIT = 60;
export const MAX_RATE_LIMIT = 1000;
export const SOURCE_KEY_RE = /^[a-z0-9-]{3,40}$/;

export const DELIVERY_STATUSES = [
  { value: 'pending', label: 'Pendente' },
  { value: 'succeeded', label: 'Entregue' },
  { value: 'dead', label: 'Esgotada' },
  { value: 'cancelled', label: 'Cancelada' },
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number]['value'];

export function deliveryStatusLabel(v: string): string {
  return DELIVERY_STATUSES.find((s) => s.value === v)?.label ?? v;
}
export function eventLabel(v: string): string {
  return WEBHOOK_EVENTS.find((e) => e.value === v)?.label ?? v;
}
export function scopeLabel(v: string): string {
  return API_SCOPES.find((s) => s.value === v)?.label ?? v;
}
export function outcomeLabel(v: string): string {
  const map: Record<string, string> = {
    ok: 'Sucesso',
    revoked: 'Chave revogada',
    expired: 'Chave expirada',
    forbidden_scope: 'Escopo negado',
    rate_limited: 'Limite excedido',
    invalid: 'Inválida',
  };
  return map[v] ?? v;
}

/** Mesmas regras de CHECK de webhook_endpoints.url. Retorna a mensagem, ou null se válida. */
export function validateWebhookUrlInput(url: string): string | null {
  const v = url.trim();
  if (!v) return 'Informe a URL do destino.';
  if (v.length > 2048) return 'A URL é longa demais.';
  if (!/^https:\/\/[a-z0-9.-]+(:[0-9]{2,5})?(\/[^\s]*)?$/i.test(v)) return 'Use uma URL https válida, sem espaços.';
  if (/^https:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|\[)/i.test(v)) {
    return 'Endereços locais ou de rede privada não são aceitos.';
  }
  return null;
}

export function shortHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

// ----------------------------------------------------------------------------- chaves de API
export interface ApiKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  rate_limit_per_minute: number;
  status: 'active' | 'revoked';
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface ApiKeyForm {
  name: string;
  scopes: ApiScope[];
  rateLimit: string;
  expiresOn: string;
}

export type ApiKeyErrors = Partial<Record<'name' | 'scopes' | 'rateLimit' | 'expiresOn', string>>;

export function emptyApiKeyForm(): ApiKeyForm {
  return { name: '', scopes: [], rateLimit: String(DEFAULT_RATE_LIMIT), expiresOn: '' };
}

export function validateApiKeyForm(f: ApiKeyForm, now: Date = new Date()): ApiKeyErrors {
  const e: ApiKeyErrors = {};
  const name = f.name.trim();
  if (name.length < 3) e.name = 'Use pelo menos 3 caracteres.';
  else if (name.length > 120) e.name = 'Use no máximo 120 caracteres.';
  if (f.scopes.length === 0) e.scopes = 'Escolha pelo menos um escopo.';
  const rate = Number(f.rateLimit);
  if (!/^\d+$/.test(f.rateLimit.trim()) || rate < 1 || rate > MAX_RATE_LIMIT) {
    e.rateLimit = `Use um número inteiro de 1 a ${MAX_RATE_LIMIT} por minuto.`;
  }
  if (f.expiresOn) {
    const end = new Date(`${f.expiresOn}T23:59:59`);
    if (Number.isNaN(end.getTime())) e.expiresOn = 'Data inválida.';
    else if (end <= now) e.expiresOn = 'A validade precisa ser uma data futura.';
  }
  return e;
}

export function apiKeyPayload(f: ApiKeyForm) {
  return {
    name: f.name.trim(),
    scopes: f.scopes,
    rate: Number(f.rateLimit),
    expiresAt: f.expiresOn ? new Date(`${f.expiresOn}T23:59:59`).toISOString() : null,
  };
}

const API_KEY_COLUMNS =
  'id, name, key_prefix, scopes, rate_limit_per_minute, status, expires_at, last_used_at, revoked_at, created_at';

export async function listApiKeys(db: SupabaseClient, tenantId: string): Promise<ApiKeyRow[]> {
  const { data, error } = await db.from('api_keys').select(API_KEY_COLUMNS).eq('tenant_id', tenantId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as ApiKeyRow[];
}

/** Devolve a chave completa UMA vez. Quem chama deve mostrá-la e descartá-la da memória ao sair da tela. */
export async function createApiKey(db: SupabaseClient, tenantId: string, f: ApiKeyForm): Promise<{ id: string; key: string; key_prefix: string }> {
  const p = apiKeyPayload(f);
  const { data, error } = await db.rpc('create_api_key', {
    p_tenant: tenantId, p_name: p.name, p_scopes: p.scopes, p_rate_limit: p.rate, p_expires_at: p.expiresAt,
  });
  if (error) throw error;
  return data as { id: string; key: string; key_prefix: string };
}

export async function revokeApiKey(db: SupabaseClient, tenantId: string, id: string): Promise<void> {
  const { error } = await db.rpc('revoke_api_key', { p_tenant: tenantId, p_id: id });
  if (error) throw error;
}

export interface ApiUsageRow {
  id: string;
  api_key_id: string;
  resource: string;
  outcome: string;
  created_at: string;
}

export async function listApiUsage(db: SupabaseClient, tenantId: string, limit = 20): Promise<ApiUsageRow[]> {
  const { data, error } = await db.from('api_usage_log').select('id, api_key_id, resource, outcome, created_at')
    .eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return (data ?? []) as ApiUsageRow[];
}

// ----------------------------------------------------------------------------- webhooks de saída
export interface WebhookRow {
  id: string;
  name: string;
  url: string;
  events: string[];
  status: 'active' | 'disabled';
  disabled_reason: 'manual' | 'failures' | null;
  consecutive_failures: number;
  created_at: string;
  updated_at: string;
}

export interface WebhookForm {
  name: string;
  url: string;
  events: WebhookEvent[];
}

export type WebhookErrors = Partial<Record<'name' | 'url' | 'events', string>>;

export function emptyWebhookForm(): WebhookForm {
  return { name: '', url: '', events: [] };
}

export function validateWebhookForm(f: WebhookForm): WebhookErrors {
  const e: WebhookErrors = {};
  const name = f.name.trim();
  if (name.length < 3) e.name = 'Use pelo menos 3 caracteres.';
  else if (name.length > 120) e.name = 'Use no máximo 120 caracteres.';
  const urlError = validateWebhookUrlInput(f.url);
  if (urlError) e.url = urlError;
  if (f.events.length === 0) e.events = 'Escolha pelo menos um evento.';
  return e;
}

const WEBHOOK_COLUMNS = 'id, name, url, events, status, disabled_reason, consecutive_failures, created_at, updated_at';

export interface WebhookListParams {
  tenantId: string;
  search: string;
  status: '' | 'active' | 'disabled';
  page: number;
  pageSize: number;
}

export async function listWebhooks(db: SupabaseClient, p: WebhookListParams) {
  let q = db.from('webhook_endpoints').select(WEBHOOK_COLUMNS, { count: 'exact' }).eq('tenant_id', p.tenantId);
  if (p.status) q = q.eq('status', p.status);
  const term = sanitizeSearch(p.search);
  if (term) q = q.ilike('name', `%${term}%`);
  const from = (p.page - 1) * p.pageSize;
  const { data, error, count } = await q.order('created_at', { ascending: false }).range(from, from + p.pageSize - 1);
  if (error) throw error;
  return { rows: (data ?? []) as WebhookRow[], total: count ?? 0 };
}

export async function getWebhook(db: SupabaseClient, id: string): Promise<WebhookRow | null> {
  const { data, error } = await db.from('webhook_endpoints').select(WEBHOOK_COLUMNS).eq('id', id).maybeSingle();
  if (error) throw error;
  return (data ?? null) as WebhookRow | null;
}

/** Devolve o segredo de assinatura UMA vez. */
export async function createWebhook(db: SupabaseClient, tenantId: string, f: WebhookForm): Promise<{ id: string; signing_secret: string }> {
  const { data, error } = await db.rpc('create_webhook_endpoint', {
    p_tenant: tenantId, p_name: f.name.trim(), p_url: f.url.trim(), p_events: f.events,
  });
  if (error) throw error;
  return data as { id: string; signing_secret: string };
}

export async function updateWebhook(db: SupabaseClient, tenantId: string, id: string, f: WebhookForm): Promise<void> {
  const { error } = await db.rpc('update_webhook_endpoint', {
    p_tenant: tenantId, p_id: id, p_name: f.name.trim(), p_url: f.url.trim(), p_events: f.events,
  });
  if (error) throw error;
}

export async function setWebhookStatus(db: SupabaseClient, tenantId: string, id: string, status: 'active' | 'disabled'): Promise<void> {
  const { error } = await db.rpc('set_webhook_endpoint_status', { p_tenant: tenantId, p_id: id, p_status: status });
  if (error) throw error;
}

export async function rotateWebhookSecret(db: SupabaseClient, tenantId: string, id: string): Promise<string> {
  const { data, error } = await db.rpc('rotate_webhook_secret', { p_tenant: tenantId, p_id: id });
  if (error) throw error;
  return (data as { signing_secret: string }).signing_secret;
}

export interface DeliveryRow {
  id: string;
  event_id: string;
  event_type: string;
  status: DeliveryStatus;
  attempts: number;
  next_attempt_at: string;
  last_status_code: number | null;
  last_error_code: string | null;
  delivered_at: string | null;
  created_at: string;
}

const DELIVERY_COLUMNS =
  'id, event_id, event_type, status, attempts, next_attempt_at, last_status_code, last_error_code, delivered_at, created_at';

export async function listDeliveries(
  db: SupabaseClient,
  endpointId: string,
  p: { status: '' | DeliveryStatus; page: number; pageSize: number },
) {
  let q = db.from('webhook_deliveries').select(DELIVERY_COLUMNS, { count: 'exact' }).eq('endpoint_id', endpointId);
  if (p.status) q = q.eq('status', p.status);
  const from = (p.page - 1) * p.pageSize;
  const { data, error, count } = await q.order('created_at', { ascending: false }).range(from, from + p.pageSize - 1);
  if (error) throw error;
  return { rows: (data ?? []) as DeliveryRow[], total: count ?? 0 };
}

export async function requeueDelivery(db: SupabaseClient, tenantId: string, id: string): Promise<void> {
  const { error } = await db.rpc('requeue_webhook_delivery', { p_tenant: tenantId, p_id: id });
  if (error) throw error;
}

// ----------------------------------------------------------------------------- webhooks de entrada
export interface InboundRow {
  id: string;
  name: string;
  source_key: string;
  status: 'active' | 'disabled';
  created_at: string;
}

export interface InboundForm {
  name: string;
  sourceKey: string;
}

export type InboundErrors = Partial<Record<'name' | 'sourceKey', string>>;

export function validateInboundForm(f: InboundForm): InboundErrors {
  const e: InboundErrors = {};
  const name = f.name.trim();
  if (name.length < 3) e.name = 'Use pelo menos 3 caracteres.';
  else if (name.length > 120) e.name = 'Use no máximo 120 caracteres.';
  if (!SOURCE_KEY_RE.test(f.sourceKey.trim())) {
    e.sourceKey = 'Use de 3 a 40 letras minúsculas, números ou hífen.';
  }
  return e;
}

export async function listInboundSources(db: SupabaseClient, tenantId: string): Promise<InboundRow[]> {
  const { data, error } = await db.from('inbound_sources').select('id, name, source_key, status, created_at')
    .eq('tenant_id', tenantId).order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as InboundRow[];
}

/** Devolve o segredo da fonte UMA vez. */
export async function createInboundSource(db: SupabaseClient, tenantId: string, f: InboundForm): Promise<{ id: string; source_key: string; secret: string }> {
  const { data, error } = await db.rpc('create_inbound_source', {
    p_tenant: tenantId, p_name: f.name.trim(), p_source_key: f.sourceKey.trim(),
  });
  if (error) throw error;
  return data as { id: string; source_key: string; secret: string };
}

export async function rotateInboundSecret(db: SupabaseClient, tenantId: string, id: string): Promise<string> {
  const { data, error } = await db.rpc('rotate_inbound_secret', { p_tenant: tenantId, p_id: id });
  if (error) throw error;
  return (data as { secret: string }).secret;
}

export async function setInboundStatus(db: SupabaseClient, tenantId: string, id: string, status: 'active' | 'disabled'): Promise<void> {
  const { error } = await db.rpc('set_inbound_source_status', { p_tenant: tenantId, p_id: id, p_status: status });
  if (error) throw error;
}
