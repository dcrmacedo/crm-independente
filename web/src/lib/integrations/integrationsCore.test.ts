import { describe, expect, it, vi } from 'vitest';
import {
  AUTO_DISABLE_FAILURES, MAX_ATTEMPTS, buildDeliveryRequest, constantTimeEquals, deliverOnce, retryDelaySeconds,
  isAuthorizedDispatch, signBody, validateWebhookUrl, verifySignedBody,
} from '../../../../supabase/functions/_shared/integrations-core';

const SECRET = 'whsec_' + 'a'.repeat(64);
const BODY = '{"id":"e1","type":"ticket.created","data":{"number":7}}';
const NOW = 1_800_000_000;

describe('assinatura', () => {
  it('aceita assinatura válida dentro da tolerância', async () => {
    const header = await signBody(SECRET, NOW, BODY);
    await expect(verifySignedBody(SECRET, header, BODY, NOW + 60)).resolves.toEqual({ ok: true });
  });

  it('rejeita corpo alterado', async () => {
    const header = await signBody(SECRET, NOW, BODY);
    const r = await verifySignedBody(SECRET, header, BODY.replace('7', '8'), NOW);
    expect(r).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('rejeita segredo diferente', async () => {
    const header = await signBody(SECRET, NOW, BODY);
    const r = await verifySignedBody('whsec_' + 'b'.repeat(64), header, BODY, NOW);
    expect(r).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('rejeita requisição fora da tolerância (reenvio antigo)', async () => {
    const header = await signBody(SECRET, NOW, BODY);
    expect(await verifySignedBody(SECRET, header, BODY, NOW + 301)).toEqual({ ok: false, reason: 'expired' });
    expect(await verifySignedBody(SECRET, header, BODY, NOW - 301)).toEqual({ ok: false, reason: 'expired' });
  });

  it('classifica cabeçalho ausente ou malformado sem lançar erro', async () => {
    expect(await verifySignedBody(SECRET, null, BODY, NOW)).toEqual({ ok: false, reason: 'missing' });
    expect(await verifySignedBody(SECRET, '', BODY, NOW)).toEqual({ ok: false, reason: 'missing' });
    expect(await verifySignedBody(SECRET, 'sha256=abc', BODY, NOW)).toEqual({ ok: false, reason: 'malformed' });
    expect(await verifySignedBody(SECRET, `t=abc,v1=${'0'.repeat(64)}`, BODY, NOW)).toEqual({ ok: false, reason: 'malformed' });
  });

  it('comparação em tempo constante exige mesmo tamanho e mesmo conteúdo', () => {
    expect(constantTimeEquals('abc', 'abc')).toBe(true);
    expect(constantTimeEquals('abc', 'abd')).toBe(false);
    expect(constantTimeEquals('abc', 'abcd')).toBe(false);
  });
});

describe('retry com backoff', () => {
  it('segue o cronograma 1 min, 5 min, 30 min, 2 h, 12 h', () => {
    expect([1, 2, 3, 4, 5].map(retryDelaySeconds)).toEqual([60, 300, 1800, 7200, 43200]);
  });

  it('esgota na 6ª tentativa (entrega morta)', () => {
    expect(MAX_ATTEMPTS).toBe(6);
    expect(retryDelaySeconds(6)).toBeNull();
    expect(retryDelaySeconds(9)).toBeNull();
  });

  it('desativa após 10 falhas consecutivas', () => {
    expect(AUTO_DISABLE_FAILURES).toBe(10);
  });
});

describe('validação de URL do webhook', () => {
  it.each([
    ['https://hooks.exemplo.com/crm', null],
    ['https://hooks.exemplo.com:8443/a/b?x=1', null],
    ['http://hooks.exemplo.com/crm', 'Use uma URL https válida.'],
    ['https://localhost/x', 'Endereços locais ou de rede privada não são aceitos.'],
    ['https://127.0.0.1/x', 'Endereços locais ou de rede privada não são aceitos.'],
    ['https://10.1.2.3/x', 'Endereços locais ou de rede privada não são aceitos.'],
    ['https://192.168.0.9/x', 'Endereços locais ou de rede privada não são aceitos.'],
    ['https://172.20.0.1/x', 'Endereços locais ou de rede privada não são aceitos.'],
    ['https://[::1]/x', 'Use uma URL https válida.'],
    ['https://exemplo.com/com espaço', 'Use uma URL https válida.'],
  ])('%s', (url, expected) => {
    expect(validateWebhookUrl(url)).toBe(expected);
  });
});

describe('envio', () => {
  it('monta cabeçalhos com identificadores e assinatura do corpo exato', async () => {
    const req = await buildDeliveryRequest({ deliveryId: 'd1', eventId: 'e1', eventType: 'ticket.created', body: BODY, secret: SECRET, timestamp: NOW });
    expect(req.body).toBe(BODY);
    expect(req.headers['X-CRM-Delivery-Id']).toBe('d1');
    expect(req.headers['X-CRM-Event-Id']).toBe('e1');
    expect(req.headers['X-CRM-Event-Type']).toBe('ticket.created');
    await expect(verifySignedBody(SECRET, req.headers['X-CRM-Signature'], BODY, NOW)).resolves.toEqual({ ok: true });
  });

  it('2xx é sucesso', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 })) as unknown as typeof fetch;
    await expect(deliverOnce(fetchImpl, 'https://hooks.exemplo.com/x', { headers: {}, body: '{}' }))
      .resolves.toEqual({ success: true, statusCode: 204, errorCode: null });
  });

  it('5xx é falha com código do status', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 503 })) as unknown as typeof fetch;
    await expect(deliverOnce(fetchImpl, 'https://hooks.exemplo.com/x', { headers: {}, body: '{}' }))
      .resolves.toEqual({ success: false, statusCode: 503, errorCode: 'http_503' });
  });

  it('redirecionamento não é seguido (redirect manual) e conta como falha', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 302 })) as unknown as typeof fetch;
    const r = await deliverOnce(fetchImpl, 'https://hooks.exemplo.com/x', { headers: {}, body: '{}' });
    expect(r.success).toBe(false);
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
  });

  it('erro de rede e tempo limite viram códigos curtos', async () => {
    const netFail = vi.fn(async () => { throw new TypeError('fail'); }) as unknown as typeof fetch;
    await expect(deliverOnce(netFail, 'https://h.exemplo.com/x', { headers: {}, body: '{}' }))
      .resolves.toMatchObject({ success: false, errorCode: 'network_error' });
    const slow = vi.fn((_u: string, init: RequestInit) => new Promise((_, reject) => {
      init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    })) as unknown as typeof fetch;
    await expect(deliverOnce(slow, 'https://h.exemplo.com/x', { headers: {}, body: '{}' }, 5))
      .resolves.toMatchObject({ success: false, errorCode: 'timeout' });
  });
});

// Disparo do dispatcher: só o agendador (que conhece DISPATCH_TOKEN) pode acioná-lo.
describe('isAuthorizedDispatch', () => {
  const TOKEN = 'disp_' + 'b'.repeat(40);
  it('aceita o segredo exato', () => {
    expect(isAuthorizedDispatch(TOKEN, TOKEN)).toBe(true);
  });
  it('recusa quando o cabeçalho não é enviado', () => {
    expect(isAuthorizedDispatch(null, TOKEN)).toBe(false);
  });
  it('recusa token diferente, mesmo com o mesmo tamanho', () => {
    expect(isAuthorizedDispatch('disp_' + 'c'.repeat(40), TOKEN)).toBe(false);
  });
  it('recusa token de tamanho diferente (prefixo do segredo)', () => {
    expect(isAuthorizedDispatch(TOKEN.slice(0, 20), TOKEN)).toBe(false);
  });
  it('sem segredo configurado, nada é autorizado (inclusive vazio)', () => {
    expect(isAuthorizedDispatch('', '')).toBe(false);
    expect(isAuthorizedDispatch(TOKEN, '')).toBe(false);
  });
  it('a chave anon pública não autoriza o disparo', () => {
    expect(isAuthorizedDispatch('eyJhbGciOiJIUzI1NiJ9.anon', TOKEN)).toBe(false);
  });
});
