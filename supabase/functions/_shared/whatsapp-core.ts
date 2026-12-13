// Núcleo do webhook de WhatsApp: puro (sem Deno/Node específicos), testado pelo Vitest.
// Nenhum segredo aqui. O segredo chega por variável de ambiente, lida apenas pela função HTTP.

/** Evento normalizado, independente de provedor. */
export interface NormalizedEvent {
  providerEventId: string;
  phoneNumberId: string;
  kind: 'inbound_message' | 'status_update';
  fromPhone?: string | null;
  externalMessageId?: string | null;
  body?: string | null;
  occurredAt?: string | null;
  status?: 'sent' | 'delivered' | 'read' | 'failed' | null;
}

/**
 * Adaptador de um provedor. Cada provedor implementa a normalização do próprio payload.
 * O registro (ADAPTERS) está VAZIO de propósito: o provedor ainda não foi decidido
 * (especificação, seção 25). Sem adaptador, o webhook responde 404.
 */
export interface ProviderAdapter {
  provider: string;
  /** Nome do cabeçalho que traz a assinatura HMAC enviada pelo provedor. */
  signatureHeader: string;
  normalize(payload: unknown): NormalizedEvent[];
}

export const ADAPTERS: Record<string, ProviderAdapter> = {};

export function getAdapter(provider: string): ProviderAdapter | null {
  return Object.prototype.hasOwnProperty.call(ADAPTERS, provider) ? ADAPTERS[provider] : null;
}

const E164 = /^\+[1-9][0-9]{7,14}$/;
export function isValidE164(value: string | null | undefined): boolean {
  return !!value && E164.test(value);
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Comparação em tempo constante (evita vazar a assinatura por tempo de resposta). */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Valida o cabeçalho "sha256=<hex>" contra HMAC-SHA256 do corpo bruto.
 * Retorna false para qualquer formato inválido, sem lançar erro.
 */
export async function verifySignature(rawBody: string, header: string | null, secret: string): Promise<boolean> {
  if (!header || !secret || !header.startsWith('sha256=')) return false;
  const received = header.slice('sha256='.length).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(received)) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody));
  return constantTimeEqual(toHex(mac), received);
}

export interface IngestParams {
  p_provider: string;
  p_external_event_id: string;
  p_phone_number_id: string;
  p_kind: string;
  p_from_phone: string | null;
  p_external_message_id: string | null;
  p_body: string | null;
  p_occurred_at: string | null;
  p_status: string | null;
}

/** Converte um evento normalizado nos parâmetros da RPC ingest_whatsapp_event. */
export function toIngestParams(provider: string, event: NormalizedEvent): IngestParams {
  if (!event.providerEventId || event.providerEventId.length > 200) {
    throw new Error('ID do evento inválido');
  }
  if (!event.phoneNumberId) {
    throw new Error('Identificador da conta ausente');
  }
  if (event.kind === 'inbound_message' && !isValidE164(event.fromPhone)) {
    throw new Error('Telefone de origem fora do formato E.164');
  }
  return {
    p_provider: provider,
    p_external_event_id: event.providerEventId,
    p_phone_number_id: event.phoneNumberId,
    p_kind: event.kind,
    p_from_phone: event.fromPhone ?? null,
    p_external_message_id: event.externalMessageId ?? null,
    p_body: event.body ?? null,
    p_occurred_at: event.occurredAt ?? null,
    p_status: event.status ?? null,
  };
}
