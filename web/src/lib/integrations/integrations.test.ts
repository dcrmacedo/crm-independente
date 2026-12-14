import { describe, expect, it } from 'vitest';
import type { ApiScope } from './integrations';
import {
  DEFAULT_RATE_LIMIT, MAX_RATE_LIMIT, apiKeyPayload, deliveryStatusLabel, emptyApiKeyForm, emptyWebhookForm, eventLabel,
  outcomeLabel, scopeLabel, shortHost, validateApiKeyForm, validateInboundForm, validateWebhookForm, validateWebhookUrlInput,
} from './integrations';

const NOW = new Date('2026-12-13T12:00:00');

describe('chaves de API', () => {
  it('exige nome, ao menos um escopo e limite válido', () => {
    const e = validateApiKeyForm({ ...emptyApiKeyForm(), name: 'ab', rateLimit: '0' }, NOW);
    expect(e.name).toBeDefined();
    expect(e.scopes).toBeDefined();
    expect(e.rateLimit).toBeDefined();
  });

  it('aceita formulário completo', () => {
    const e = validateApiKeyForm({ name: 'Integração ERP', scopes: ['companies:read'], rateLimit: '60', expiresOn: '2027-01-01' }, NOW);
    expect(e).toEqual({});
  });

  it('limite precisa ser inteiro de 1 a 1000', () => {
    const base = { name: 'Chave teste', scopes: ['companies:read'] as ApiScope[], expiresOn: '' };
    expect(validateApiKeyForm({ ...base, rateLimit: '1000.5' }, NOW).rateLimit).toBeDefined();
    expect(validateApiKeyForm({ ...base, rateLimit: String(MAX_RATE_LIMIT + 1) }, NOW).rateLimit).toBeDefined();
    expect(validateApiKeyForm({ ...base, rateLimit: '1' }, NOW).rateLimit).toBeUndefined();
    expect(validateApiKeyForm({ ...base, rateLimit: 'abc' }, NOW).rateLimit).toBeDefined();
  });

  it('validade precisa ser futura (fim do dia)', () => {
    const base = { name: 'Chave teste', scopes: ['companies:read'] as ApiScope[], rateLimit: '60' };
    expect(validateApiKeyForm({ ...base, expiresOn: '2026-12-12' }, NOW).expiresOn).toBeDefined();
    expect(validateApiKeyForm({ ...base, expiresOn: '2026-12-13' }, NOW).expiresOn).toBeUndefined();
    expect(validateApiKeyForm({ ...base, expiresOn: '2026-12-14' }, NOW).expiresOn).toBeUndefined();
    expect(validateApiKeyForm({ ...base, expiresOn: '2026-02-30' }, NOW).expiresOn).toBeDefined();
  });

  it('payload converte validade para ISO no fim do dia local e nulo quando vazia', () => {
    const p = apiKeyPayload({ name: '  Chave  ', scopes: ['tickets:read'], rateLimit: '10', expiresOn: '' });
    expect(p).toEqual({ name: 'Chave', scopes: ['tickets:read'], rate: 10, expiresAt: null });
    const q = apiKeyPayload({ name: 'Chave', scopes: ['tickets:read'], rateLimit: '10', expiresOn: '2027-03-01' });
    expect(q.expiresAt).toBe(new Date('2027-03-01T23:59:59').toISOString());
  });

  it('limite padrão é 60 por minuto', () => {
    expect(DEFAULT_RATE_LIMIT).toBe(60);
    expect(emptyApiKeyForm().rateLimit).toBe('60');
  });

  it('rótulos de escopo e resultado de uso', () => {
    expect(scopeLabel('contacts:read')).toBe('Contatos (leitura)');
    expect(outcomeLabel('rate_limited')).toBe('Limite excedido');
    expect(outcomeLabel('desconhecido')).toBe('desconhecido');
  });
});

describe('webhooks de saída', () => {
  it('valida nome, URL https e pelo menos um evento', () => {
    const e = validateWebhookForm({ ...emptyWebhookForm(), name: 'x', url: 'http://a.exemplo.com' });
    expect(e.name).toBeDefined();
    expect(e.url).toBeDefined();
    expect(e.events).toBeDefined();
  });

  it('aceita formulário válido', () => {
    expect(validateWebhookForm({ name: 'Painel externo', url: 'https://hooks.exemplo.com/crm', events: ['ticket.created'] })).toEqual({});
  });

  it.each([
    ['', 'Informe a URL do destino.'],
    ['https://localhost:3000/x', 'Endereços locais ou de rede privada não são aceitos.'],
    ['https://192.168.1.10/x', 'Endereços locais ou de rede privada não são aceitos.'],
    ['https://exemplo.com/a b', 'Use uma URL https válida, sem espaços.'],
  ])('URL %j', (url, msg) => {
    expect(validateWebhookUrlInput(url)).toBe(msg);
  });

  it('nome do host para exibição', () => {
    expect(shortHost('https://hooks.exemplo.com:8443/x?k=1')).toBe('hooks.exemplo.com:8443');
    expect(shortHost('não é url')).toBe('não é url');
  });

  it('rótulos de evento e entrega', () => {
    expect(eventLabel('opportunity.won')).toBe('Oportunidade ganha');
    expect(deliveryStatusLabel('dead')).toBe('Esgotada');
  });
});

describe('webhooks de entrada', () => {
  it('chave da fonte: minúsculas, números e hífen, de 3 a 40', () => {
    expect(validateInboundForm({ name: 'Fonte externa', sourceKey: 'fonte-externa' })).toEqual({});
    expect(validateInboundForm({ name: 'Fonte externa', sourceKey: 'Maiuscula' }).sourceKey).toBeDefined();
    expect(validateInboundForm({ name: 'Fonte externa', sourceKey: 'ab' }).sourceKey).toBeDefined();
    expect(validateInboundForm({ name: 'Fonte externa', sourceKey: 'a'.repeat(41) }).sourceKey).toBeDefined();
    expect(validateInboundForm({ name: 'Fonte externa', sourceKey: 'com_underline' }).sourceKey).toBeDefined();
  });
});
