import { describe, expect, it } from 'vitest';
import {
  csvWithBom, escapeCell, formatMoney, formatPct, reportFileName, resolvePeriod, toCsv, toIsoDate, validatePeriod,
} from './reports';

// Dia de referência fixo: 14/12/2026 (horário local, sem depender do fuso da máquina de teste).
const TODAY = new Date(2026, 11, 14, 12, 0, 0);
const EMPTY = { from: null, to: null };

describe('períodos', () => {
  it('toIsoDate usa a data local, sem deslocar o dia', () => {
    expect(toIsoDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });

  it('últimos 7 dias incluem hoje (14 a 8 de dezembro são 7 dias)', () => {
    expect(resolvePeriod('7d', EMPTY, TODAY)).toEqual({ from: '2026-12-08', to: '2026-12-14' });
  });

  it('últimos 30 dias incluem hoje', () => {
    expect(resolvePeriod('30d', EMPTY, TODAY)).toEqual({ from: '2026-11-15', to: '2026-12-14' });
  });

  it('últimos 90 dias incluem hoje', () => {
    expect(resolvePeriod('90d', EMPTY, TODAY)).toEqual({ from: '2026-09-16', to: '2026-12-14' });
  });

  it('mês atual começa no dia 1', () => {
    expect(resolvePeriod('mes', EMPTY, TODAY)).toEqual({ from: '2026-12-01', to: '2026-12-14' });
  });

  it('personalizado usa as datas informadas e aceita vazio como sem limite', () => {
    expect(resolvePeriod('personalizado', { from: '2026-01-01', to: '' }, TODAY)).toEqual({ from: '2026-01-01', to: null });
    expect(resolvePeriod('personalizado', EMPTY, TODAY)).toEqual({ from: null, to: null });
  });

  it('valida formato, ordem e aceita limites vazios', () => {
    expect(validatePeriod({ from: '2026-01-01', to: '2026-12-31' })).toBeNull();
    expect(validatePeriod({ from: null, to: null })).toBeNull();
    expect(validatePeriod({ from: '2026-12-31', to: '2026-01-01' })).toMatch(/posterior/);
    expect(validatePeriod({ from: '01/01/2026', to: null })).toMatch(/inicial/);
    expect(validatePeriod({ from: null, to: '2026-13' })).toMatch(/final/);
  });
});

describe('formatação', () => {
  it('valor em reais no padrão brasileiro', () => {
    expect(formatMoney(1300)).toContain('1.300,00');
    expect(formatMoney(null)).toContain('0,00');
  });

  it('percentual com uma casa e travessão quando não há base', () => {
    expect(formatPct(66.666)).toBe('66,7%');
    expect(formatPct(null)).toBe('—');
    expect(formatPct(undefined)).toBe('—');
  });
});

describe('CSV', () => {
  it('usa ponto e vírgula, quebra CRLF e vírgula decimal', () => {
    const csv = toCsv(
      [{ key: 'nome', label: 'Responsável' }, { key: 'valor', label: 'Valor' }, { key: 'n', label: 'Quantidade' }],
      [{ nome: 'Ana', valor: 1234.5, n: 3 }],
    );
    expect(csv).toBe('Responsável;Valor;Quantidade\r\nAna;1234,50;3');
  });

  it('valores ausentes viram campo vazio', () => {
    expect(toCsv([{ key: 'a', label: 'A' }], [{ a: null }, {}])).toBe('A\r\n\r\n');
  });

  it('protege contra injeção de fórmula em textos', () => {
    expect(escapeCell('=HYPERLINK("http://x")')).toMatch(/^"?'=/);
    expect(escapeCell('+55 11')).toBe("'+55 11");
    expect(escapeCell('-soma')).toBe("'-soma");
    expect(escapeCell('@cmd')).toBe("'@cmd");
  });

  it('escapa ponto e vírgula, aspas e quebras de linha', () => {
    expect(escapeCell('a;b')).toBe('"a;b"');
    expect(escapeCell('diz "oi"')).toBe('"diz ""oi"""');
    expect(escapeCell('linha\nnova')).toBe('"linha\nnova"');
  });

  it('não aplica proteção a números (negativos continuam numéricos)', () => {
    expect(toCsv([{ key: 'v', label: 'V' }], [{ v: -5 }])).toBe('V\r\n-5');
  });

  it('prefixa BOM UTF-8 para o Excel reconhecer acentos', () => {
    expect(csvWithBom('a').charCodeAt(0)).toBe(0xfeff);
  });

  it('nome do arquivo usa só caracteres seguros e o período', () => {
    expect(reportFileName('vendas', { from: '2026-11-15', to: '2026-12-14' }, TODAY))
      .toBe('relatorio-vendas-2026-11-15-2026-12-14.csv');
    expect(reportFileName('suporte', EMPTY, TODAY)).toBe('relatorio-suporte-inicio-2026-12-14.csv');
  });
});
