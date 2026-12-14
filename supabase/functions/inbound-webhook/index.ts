// Edge Function: recebe webhooks de entrada genéricos. NÃO IMPLANTADA nesta etapa e NÃO ATIVA integração externa.
// Rota: POST /inbound-webhook/<tenant_id>/<source_key>
// Cabeçalhos: X-CRM-Signature ("t=<unix>,v1=<hmac>") e X-CRM-Event-Id (ID externo, para idempotência).
// Variáveis injetadas pela plataforma (nunca no código): SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY.
// Fonte inexistente ou desativada responde igual (404), para não revelar quais fontes existem.
import { MAX_INBOUND_BYTES, verifySignedBody } from '../_shared/integrations-core.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[a-z0-9-]{3,40}$/;

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return new Response('Método não permitido', { status: 405 });
  }
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    return new Response('Configuração indisponível', { status: 500 });
  }

  const parts = new URL(req.url).pathname.split('/').filter(Boolean);
  const tenantId = parts[parts.length - 2] ?? '';
  const sourceKey = parts[parts.length - 1] ?? '';
  if (!UUID_RE.test(tenantId) || !KEY_RE.test(sourceKey)) {
    return new Response('Não encontrado', { status: 404 });
  }

  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > MAX_INBOUND_BYTES) {
    return new Response('Corpo grande demais', { status: 413 });
  }
  const externalId = req.headers.get('x-crm-event-id') ?? '';
  if (externalId.length < 1 || externalId.length > 200) {
    return new Response('Cabeçalho X-CRM-Event-Id inválido', { status: 400 });
  }

  const rpc = async (name: string, body: Record<string, unknown>): Promise<unknown> => {
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`rpc ${name}: ${res.status}`);
    return res.json();
  };

  const secret = (await rpc('get_inbound_source_secret', { p_tenant: tenantId, p_source_key: sourceKey })) as string | null;
  if (!secret) {
    return new Response('Não encontrado', { status: 404 });
  }
  const check = await verifySignedBody(secret, req.headers.get('x-crm-signature'), raw, Math.floor(Date.now() / 1000));
  if (!check.ok) {
    return new Response('Assinatura inválida', { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response('Corpo inválido', { status: 400 });
  }

  const result = (await rpc('ingest_inbound_event', {
    p_tenant: tenantId,
    p_source_key: sourceKey,
    p_external_event_id: externalId,
    p_payload: payload,
  })) as string;
  if (result === 'accepted') return Response.json({ status: 'accepted' }, { status: 202 });
  if (result === 'duplicate') return Response.json({ status: 'duplicate' }, { status: 200 });
  return new Response('Não encontrado', { status: 404 });
});
