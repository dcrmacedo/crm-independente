import { describe, expect, it } from 'vitest';
import { toOppRow, contactLabel, OPP_SORTS } from './funnel';
import { safeSort } from './validators';

const base = {
  title: '  Renovação anual  ', pipeline_id: 'p1', stage_id: 's1', company_id: '', contact_id: '',
  value: '1.500,50', probability: '', expected_close: '', owner_user_id: '', source: 'site', notes: '  ',
};

describe('toOppRow', () => {
  it('normaliza título, valor e campos vazios', () => {
    const row = toOppRow(base);
    expect(row.title).toBe('Renovação anual');
    expect(row.value).toBe(1500.5);
    expect(row.probability).toBeNull();
    expect(row.company_id).toBeNull();
    expect(row.contact_id).toBeNull();
    expect(row.expected_close).toBeNull();
    expect(row.owner_user_id).toBeNull();
    expect(row.notes).toBeNull();
    expect(row.source).toBe('site');
  });

  it('converte probabilidade informada em número', () => {
    expect(toOppRow({ ...base, probability: '35' }).probability).toBe(35);
  });

  it('não inclui campos que o cliente não pode definir (resultado, situação, funil)', () => {
    const row = toOppRow({ ...base, company_id: 'c1', contact_id: 'k1', expected_close: '2027-03-01' }) as Record<string, unknown>;
    for (const forbidden of ['outcome', 'status', 'currency', 'pipeline_id', 'tenant_id', 'won_at', 'lost_at']) {
      expect(row).not.toHaveProperty(forbidden);
    }
    expect(row.company_id).toBe('c1');
    expect(row.expected_close).toBe('2027-03-01');
  });

  it('recusa valor inválido com erro explícito', () => {
    expect(() => toOppRow({ ...base, value: '-5' })).toThrow('Valor inválido');
  });
});

describe('contactLabel', () => {
  it('junta nome e sobrenome e ignora sobrenome vazio', () => {
    expect(contactLabel({ first_name: 'Ana', last_name: 'Souza' })).toBe('Ana Souza');
    expect(contactLabel({ first_name: 'Ana', last_name: null })).toBe('Ana');
  });
});

describe('ordenação de oportunidades', () => {
  it('aceita apenas colunas da lista branca', () => {
    expect(safeSort('value', OPP_SORTS, 'updated_at')).toBe('value');
    expect(safeSort('owner_user_id; drop table', OPP_SORTS, 'updated_at')).toBe('updated_at');
    expect(safeSort('tenant_id', OPP_SORTS, 'updated_at')).toBe('updated_at');
  });
});
