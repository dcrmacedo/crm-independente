// Edge Function: recebe webhooks de WhatsApp por provedor. NÃO ATIVA integração externa.
// Rota: POST /whatsapp-webhook/<provedor>. Sem adaptador registrado, responde 404.
// Variáveis de ambiente (nunca no código): WHATSAPP_WEBHOOK_SECRET_<PROVEDOR>,
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (injetadas pela plataforma).
import { getAdapter, toIngestParams, verifySignature } from '../_shared/whatsapp-core.ts';

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return new Response('Método não permitido', { status: 405 });
  }
  const provider = new URL(req.url).pathname.split('/').filter(Boolean).pop() ?? '';
  const adapter = getAdapter(provider);
  if (!adapter) {
    return new Response('Provedor não habilitado', { status: 404 });
  }

  const secret = Deno.env.get(`WHATSAPP_WEBHOOK_SECRET_${provider.toUpperCase()}`) ?? '';
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!secret || !supabaseUrl || !serviceKey) {
    // Mensagem genérica: nunca revelar quais variáveis estão ausentes.
    return new Response('Configuração indisponível', { status: 500 });
  }

  const raw = await req.text();
  const signed = await verifySignature(raw, req.headers.get(adapter.signatureHeader), secret);
  if (!signed) {
    return new Response('Assinatura inválida', { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response('Corpo inválido', { status: 400 });
  }

  const outcomes: string[] = [];
  try {
    for (const event of adapter.normalize(payload)) {
      const res = await fetch(`${supabaseUrl}/rest/v1/rpc/ingest_whatsapp_event`, {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(toIngestParams(provider, event)),
      });
      if (!res.ok) {
        // 5xx faz o provedor reenviar; a ingestão é idempotente, então o reenvio é seguro.
        return new Response('Falha temporária', { status: 500 });
      }
      outcomes.push(String(await res.json()));
    }
  } catch {
    return new Response('Evento inválido', { status: 422 });
  }
  return new Response(JSON.stringify({ outcomes }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
