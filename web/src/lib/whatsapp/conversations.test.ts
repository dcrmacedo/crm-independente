import { describe, expect, it } from 'vitest';
import {
  isWithinWindow, windowRemainingMs, isE164, toE164Preview, validateOutgoing, newClientKey, MESSAGE_MAX, WINDOW_MS,
} from './conversations';

const now = new Date('2027-03-10T12:00:00Z');

describe('janela de atendimento de 24 horas', () => {
  it('dentro da janela quando a última mensagem recebida tem menos de 24 h', () => {
    expect(isWithinWindow('2027-03-10T00:30:00Z', now)).toBe(true);
    expect(windowRemainingMs('2027-03-10T00:30:00Z', now)).toBeGreaterThan(0);
  });

  it('fora da janela após 24 h, sem mensagem recebida ou com data inválida', () => {
    expect(isWithinWindow('2027-03-09T11:59:00Z', now)).toBe(false);
    expect(isWithinWindow(null, now)).toBe(false);
    expect(isWithinWindow('não-é-data', now)).toBe(false);
    expect(windowRemainingMs('2027-03-09T00:00:00Z', now)).toBe(0);
  });

  it('o restante da janela nunca passa de 24 h', () => {
    expect(windowRemainingMs('2027-03-10T11:59:59Z', now)).toBeLessThanOrEqual(WINDOW_MS);
  });
});

describe('telefone em E.164', () => {
  it('aceita somente formato internacional com +', () => {
    expect(isE164('+5511999990001')).toBe(true);
    expect(isE164('5511999990001')).toBe(false);
    expect(isE164('+0123')).toBe(false);
    expect(isE164('+55 11 99999-0001')).toBe(false);
  });

  it('pré-visualiza a normalização brasileira igual ao banco', () => {
    expect(toE164Preview('11999990001')).toBe('+5511999990001');
    expect(toE164Preview('5511999990001')).toBe('+5511999990001');
    expect(toE164Preview('123')).toBeNull();
    // Homologação: número com "+" é mantido; sem "+" e começando com 0 é recusado.
    expect(toE164Preview('+14155550100')).toBe('+14155550100');
    expect(toE164Preview('14155550100')).toBe('+5514155550100');
    expect(toE164Preview('01199999000')).toBeNull();
    expect(toE164Preview(null)).toBeNull();
  });
});

describe('mensagem de saída', () => {
  it('exige texto e respeita o limite de 4096', () => {
    expect(validateOutgoing('   ')).not.toBeNull();
    expect(validateOutgoing('Olá')).toBeNull();
    expect(validateOutgoing('x'.repeat(MESSAGE_MAX + 1))).not.toBeNull();
    expect(validateOutgoing('x'.repeat(MESSAGE_MAX))).toBeNull();
  });

  it('gera chaves de envio distintas (idempotência por tentativa)', () => {
    const a = newClientKey();
    const b = newClientKey();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(8);
  });
});
