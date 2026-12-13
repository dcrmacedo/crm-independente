import { describe, expect, it } from 'vitest';
import {
  canMoveTo, columnTotals, formatBrl, groupByStage, moveItem, parseBrl,
  validateExpectedClose, validateProbability, validateStageName, validateValue, weightedValue,
} from './funnelMath';

describe('valores em reais', () => {
  it('interpreta o formato brasileiro', () => {
    expect(parseBrl('1.500,50')).toBe(1500.5);
    expect(parseBrl('1500,5')).toBe(1500.5);
    expect(parseBrl('R$ 2.000')).toBe(2000);
    expect(parseBrl('1500.50')).toBe(1500.5);
    expect(parseBrl('')).toBe(0);
  });
  it('recusa negativos, texto e excesso de casas decimais', () => {
    expect(parseBrl('-10')).toBeNull();
    expect(parseBrl('abc')).toBeNull();
    expect(parseBrl('1,234')).toBeNull();
    expect(validateValue('-1')).not.toBeNull();
    expect(validateValue('1.000,00')).toBeNull();
  });
  it('formata em real brasileiro', () => {
    expect(formatBrl(1500.5)).toMatch(/1\.500,50/);
    expect(formatBrl(null)).toMatch(/0,00/);
  });
});

describe('probabilidade, previsão e data', () => {
  it('aceita 0 a 100 inteiros ou vazio', () => {
    expect(validateProbability('')).toBeNull();
    expect(validateProbability('0')).toBeNull();
    expect(validateProbability('100')).toBeNull();
    expect(validateProbability('101')).not.toBeNull();
    expect(validateProbability('55.5')).not.toBeNull();
  });
  it('valor ponderado pela probabilidade', () => {
    expect(weightedValue(1000, 40)).toBe(400);
    expect(weightedValue(999.99, 33)).toBe(330);
  });
  it('data de previsão precisa existir de fato', () => {
    expect(validateExpectedClose('')).toBeNull();
    expect(validateExpectedClose('2026-02-28')).toBeNull();
    expect(validateExpectedClose('2026-02-30')).not.toBeNull();
    expect(validateExpectedClose('28/02/2026')).not.toBeNull();
  });
});

describe('estágios e movimentação', () => {
  const stages = [
    { id: 's2', status: 'active', position: 1 },
    { id: 's1', status: 'active', position: 0 },
    { id: 's3', status: 'inactive', position: 2 },
  ];
  const opps = [
    { id: 'o1', stage_id: 's1', value: 100, probability: 10 },
    { id: 'o2', stage_id: 's1', value: 50, probability: 50 },
    { id: 'o3', stage_id: 's3', value: 999, probability: 90 },
  ];

  it('agrupa na ordem das etapas e ignora etapas inativas', () => {
    const map = groupByStage(opps, stages);
    expect([...map.keys()]).toEqual(['s1', 's2']);
    expect(map.get('s1')?.map((o) => o.id)).toEqual(['o1', 'o2']);
    expect(map.has('s3')).toBe(false);
  });
  it('totais da coluna incluem valor bruto e ponderado', () => {
    expect(columnTotals(opps.slice(0, 2))).toEqual({ count: 2, total: 150, weighted: 35 });
  });
  it('não se move para etapa inativa ou inexistente', () => {
    expect(canMoveTo(stages[2])).toBe(false);
    expect(canMoveTo(undefined)).toBe(false);
    expect(canMoveTo(stages[0])).toBe(true);
  });
  it('troca posições sem sair dos limites', () => {
    expect(moveItem(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b']);
    expect(moveItem(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(moveItem(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
  });
  it('valida nome de etapa', () => {
    expect(validateStageName('A')).not.toBeNull();
    expect(validateStageName('Proposta')).toBeNull();
    expect(validateStageName('x'.repeat(61))).not.toBeNull();
  });
});
