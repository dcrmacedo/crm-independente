import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  constantTimeEqual, getAdapter, isValidE164, toIngestParams, verifySignature, ADAPTERS,
} from '../../../../supabase/functions/_shared/whatsapp-core';

const SECRET = 'segredo-de-teste-nao-usar-em-producao';
const BODY = '{"evento":"exemplo","id":"1"}';
const signed = (body: string, secret = SECRET) =>
  'sha256=' + createHmac('sha256', secret).update(body).digest('hex');

describe('assinatura do webhook (HMAC-SHA256)', () => {
  it('aceita assinatura correta do corpo bruto', async () => {
    expect(await verifySignature(BODY, signed(BODY), SECRET)).toBe(true);
  });

  it('recusa corpo alterado, segredo errado ou assinatura ausente', async () => {
    expect(await verifySignature(BODY + ' ', signed(BODY), SECRET)).toBe(false);
    expect(await verifySignature(BODY, signed(BODY, 'outro-segredo'), SECRET)).toBe(false);
    expect(await verifySignature(BODY, null, SECRET)).toBe(false);
    expect(await verifySignature(BODY, signed(BODY), '')).toBe(false);
  });

  it('recusa formatos inválidos sem lançar erro', async () => {
    expect(await verifySignature(BODY, 'md5=abc', SECRET)).toBe(false);
    expect(await verifySignature(BODY, 'sha256=xyz', SECRET)).toBe(false);
    expect(await verifySignature(BODY, 'sha256=' + 'a'.repeat(63), SECRET)).toBe(false);
  });

  it('comparação em tempo constante responde igual ao esperado', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual('abc', 'abd')).toBe(false);
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('adaptadores e normalização', () => {
  it('nenhum provedor está habilitado por padrão (decisão pendente)', () => {
    expect(Object.keys(ADAPTERS)).toHaveLength(0);
    expect(getAdapter('qualquer')).toBeNull();
    expect(getAdapter('__proto__')).toBeNull();
    expect(getAdapter('constructor')).toBeNull();
  });

  it('valida E.164 de origem', () => {
    expect(isValidE164('+5511999990001')).toBe(true);
    expect(isValidE164('11999990001')).toBe(false);
  });

  it('monta os parâmetros da ingestão a partir de um evento de entrada', () => {
    const params = toIngestParams('provedor_x', {
      providerEventId: 'evt-1', phoneNumberId: 'pn-1', kind: 'inbound_message',
      fromPhone: '+5511999990001', externalMessageId: 'm-1', body: 'Oi', occurredAt: '2027-03-10T12:00:00Z',
    });
    expect(params).toMatchObject({
      p_provider: 'provedor_x', p_external_event_id: 'evt-1', p_phone_number_id: 'pn-1',
      p_kind: 'inbound_message', p_from_phone: '+5511999990001', p_external_message_id: 'm-1',
    });
  });

  it('recusa evento sem ID, sem conta ou com telefone inválido', () => {
    expect(() => toIngestParams('p', { providerEventId: '', phoneNumberId: 'x', kind: 'status_update' })).toThrow();
    expect(() => toIngestParams('p', { providerEventId: 'e', phoneNumberId: '', kind: 'status_update' })).toThrow();
    expect(() => toIngestParams('p', { providerEventId: 'e', phoneNumberId: 'x', kind: 'inbound_message', fromPhone: '119' })).toThrow();
    expect(() => toIngestParams('p', { providerEventId: 'e'.repeat(201), phoneNumberId: 'x', kind: 'status_update' })).toThrow();
  });
});
