// Núcleo compartilhado das integrações (Etapa 07). Sem APIs específicas de Deno: roda no Deno (Edge Functions)
// e nos testes unitários do frontend. NÃO faz chamadas de rede por conta própria e NÃO conhece segredos reais.
//
// Formato do cabeçalho de assinatura (saída e entrada): "t=<unix segundos>,v1=<hex HMAC-SHA256 de '<t>.<corpo>'>".
// A tolerância de 300 s evita reenvio de requisições antigas.

/** Intervalos entre tentativas, em segundos, após a 1ª, 2ª, ... falha. Espelha complete_webhook_delivery. */
export const RETRY_BACKOFF_SECONDS = [60, 300, 1800, 7200, 43200] as const;
/** Número total de tentativas (inclui a primeira). Na 6ª falha a entrega fica "dead". */
export const MAX_ATTEMPTS = 6;
/** Falhas consecutivas no mesmo webhook que o desativam automaticamente. Espelha complete_webhook_delivery. */
export const AUTO_DISABLE_FAILURES = 10;
export const SIGNATURE_TOLERANCE_SECONDS = 300;
export const DELIVERY_TIMEOUT_MS = 10_000;
export const MAX_INBOUND_BYTES = 65_536;

export const OUTBOUND_EVENTS = [
  'opportunity.stage_changed', 'opportunity.won', 'opportunity.lost',
  'ticket.created', 'ticket.state_changed', 'task.completed',
] as const;

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Comparação em tempo constante para strings de mesmo tamanho (evita vazamento por tempo). */
export function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Autoriza o disparo do dispatcher. Quem agenda envia o segredo em x-dispatch-token; a chave anon
// (pública) não serve, porque não é o segredo. Sem segredo configurado, nada é autorizado.
export function isAuthorizedDispatch(presented: string | null, expected: string): boolean {
  if (!expected || !presented) return false;
  return constantTimeEquals(presented, expected);
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}

/** Gera o cabeçalho de assinatura para um corpo já serializado. */
export async function signBody(secret: string, timestamp: number, body: string): Promise<string> {
  const v1 = await hmacSha256Hex(secret, `${timestamp}.${body}`);
  return `t=${timestamp},v1=${v1}`;
}

export type SignatureCheck = { ok: true } | { ok: false; reason: 'missing' | 'malformed' | 'expired' | 'mismatch' };

/** Valida o cabeçalho contra o corpo bruto. Nunca lança erro: formato inválido vira "malformed". */
export async function verifySignedBody(
  secret: string,
  header: string | null,
  body: string,
  nowSeconds: number,
  toleranceSeconds = SIGNATURE_TOLERANCE_SECONDS,
): Promise<SignatureCheck> {
  if (!header || !secret) return { ok: false, reason: 'missing' };
  const parts = Object.fromEntries(header.split(',').map((p) => {
    const i = p.indexOf('=');
    return i < 0 ? [p, ''] : [p.slice(0, i), p.slice(i + 1)];
  }));
  const t = parts.t;
  const v1 = (parts.v1 ?? '').toLowerCase();
  if (!t || !/^\d{1,12}$/.test(t) || !/^[0-9a-f]{64}$/.test(v1)) return { ok: false, reason: 'malformed' };
  const ts = Number(t);
  if (Math.abs(nowSeconds - ts) > toleranceSeconds) return { ok: false, reason: 'expired' };
  const expected = await hmacSha256Hex(secret, `${ts}.${body}`);
  return constantTimeEquals(expected, v1) ? { ok: true } : { ok: false, reason: 'mismatch' };
}

/** Segundos até a próxima tentativa, dado o número de falhas já ocorridas. null = esgotou (entrega morta). */
export function retryDelaySeconds(failedAttempts: number): number | null {
  if (failedAttempts < 1) return RETRY_BACKOFF_SECONDS[0];
  if (failedAttempts >= MAX_ATTEMPTS) return null;
  return RETRY_BACKOFF_SECONDS[failedAttempts - 1];
}

/** Mesmas regras de CHECK da tabela webhook_endpoints. Retorna a mensagem de erro, ou null se válida. */
export function validateWebhookUrl(url: string): string | null {
  if (url.length > 2048) return 'A URL é longa demais.';
  if (!/^https:\/\/[a-z0-9.-]+(:[0-9]{2,5})?(\/[^\s]*)?$/i.test(url)) return 'Use uma URL https válida.';
  if (/^https:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|\[)/i.test(url)) {
    return 'Endereços locais ou de rede privada não são aceitos.';
  }
  return null;
}

export interface DeliveryInput {
  deliveryId: string;
  eventId: string;
  eventType: string;
  body: string;
  secret: string;
  timestamp: number;
}

/** Cabeçalhos e corpo prontos para o envio. A assinatura cobre o corpo exato enviado. */
export async function buildDeliveryRequest(input: DeliveryInput): Promise<{ headers: Record<string, string>; body: string }> {
  return {
    body: input.body,
    headers: {
      'Content-Type': 'application/json',
      'X-CRM-Delivery-Id': input.deliveryId,
      'X-CRM-Event-Id': input.eventId,
      'X-CRM-Event-Type': input.eventType,
      'X-CRM-Signature': await signBody(input.secret, input.timestamp, input.body),
    },
  };
}

export type DeliveryOutcome = { success: boolean; statusCode: number | null; errorCode: string | null };

/**
 * Envia uma vez, com tempo limite. Sucesso = 2xx. Qualquer outro resultado é falha com código curto.
 * O corpo da resposta não é lido nem registrado.
 */
export async function deliverOnce(
  fetchImpl: typeof fetch,
  url: string,
  request: { headers: Record<string, string>; body: string },
  timeoutMs = DELIVERY_TIMEOUT_MS,
): Promise<DeliveryOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: 'POST', headers: request.headers, body: request.body, signal: controller.signal, redirect: 'manual' });
    if (res.status >= 200 && res.status < 300) return { success: true, statusCode: res.status, errorCode: null };
    return { success: false, statusCode: res.status, errorCode: `http_${res.status}` };
  } catch (err) {
    const aborted = (err as { name?: string })?.name === 'AbortError';
    return { success: false, statusCode: null, errorCode: aborted ? 'timeout' : 'network_error' };
  } finally {
    clearTimeout(timer);
  }
}
