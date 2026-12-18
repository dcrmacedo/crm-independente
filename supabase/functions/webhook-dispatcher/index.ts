// Edge Function: despacha entregas de webhooks de saída (fila em webhook_deliveries). NÃO IMPLANTADA nesta etapa.
// Deve ser chamada por POST a cada minuto, por agendador da plataforma (não configurado aqui).
// Variáveis injetadas pela plataforma (nunca no código): SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY.
// Segredo de disparo (configurado como secret da função, nunca no código): DISPATCH_TOKEN, enviado pelo agendador em x-dispatch-token.
// Fluxo: claim_webhook_deliveries (reserva) → POST assinado com timeout → complete_webhook_delivery (resultado).
import { buildDeliveryRequest, deliverOnce, isAuthorizedDispatch } from '../_shared/integrations-core.ts';

interface ClaimedDelivery {
  delivery_id: string;
  endpoint_id: string;
  tenant_id: string;
  url: string;
  signing_secret: string;
  event_id: string;
  event_type: string;
  payload: unknown;
  attempts: number;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return new Response('Método não permitido', { status: 405 });
  }
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const dispatchToken = Deno.env.get('DISPATCH_TOKEN') ?? '';
  if (!supabaseUrl || !serviceKey || !dispatchToken) {
    // Mensagem genérica: nunca revelar quais variáveis estão ausentes.
    return new Response('Configuração indisponível', { status: 500 });
  }
  if (!isAuthorizedDispatch(req.headers.get('x-dispatch-token'), dispatchToken)) {
    return new Response('Não autorizado', { status: 401 });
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

  const rows = (await rpc('claim_webhook_deliveries', { p_limit: 20 })) as ClaimedDelivery[];
  let succeeded = 0;
  let failed = 0;
  for (const row of rows) {
    const body = JSON.stringify(row.payload);
    const request = await buildDeliveryRequest({
      deliveryId: row.delivery_id,
      eventId: row.event_id,
      eventType: row.event_type,
      body,
      secret: row.signing_secret,
      timestamp: Math.floor(Date.now() / 1000),
    });
    const outcome = await deliverOnce(fetch, row.url, request);
    await rpc('complete_webhook_delivery', {
      p_id: row.delivery_id,
      p_success: outcome.success,
      p_status_code: outcome.statusCode,
      p_error_code: outcome.errorCode,
    });
    if (outcome.success) succeeded++; else failed++;
  }
  return Response.json({ processed: rows.length, succeeded, failed });
});
