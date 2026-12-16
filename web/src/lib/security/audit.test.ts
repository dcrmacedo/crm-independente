import { describe, expect, it } from 'vitest';
import {
  AUDIT_PAGE_SIZE, auditActionLabel, auditCsvRows, auditFileName, buildAuditParams, collectAuditPages,
  defaultAuditFilters, describeFields, type AuditFilters, type AuditRow,
} from './audit';
import { escapeCell } from '../reports/reports';

const TENANT = '00000000-0000-0000-0000-0000000000f1';
const base: AuditFilters = { from: '2026-12-01', to: '2026-12-10', action: '', entity: '', actor: '' };

function row(i: number, extra: Partial<AuditRow> = {}): AuditRow {
  return {
    id: i, created_at: '2026-12-05T12:00:00Z', actor_id: null, actor_name: 'Ana', action: 'contacts.updated',
    entity: 'contacts', entity_id: 'c1', metadata: { fields: ['phone'] }, total_count: 99, ...extra,
  };
}

describe('buildAuditParams', () => {
  it('monta paginação a partir da página (1-based) e converte filtros vazios em null', () => {
    const r = buildAuditParams(TENANT, base, 3);
    expect('params' in r).toBe(true);
    if ('params' in r) {
      expect(r.params.p_limit).toBe(AUDIT_PAGE_SIZE);
      expect(r.params.p_offset).toBe(2 * AUDIT_PAGE_SIZE);
      expect(r.params.p_action).toBeNull();
      expect(r.params.p_entity).toBeNull();
      expect(r.params.p_actor).toBeNull();
      expect(r.params.p_from).toBe('2026-12-01');
    }
  });

  it('recusa período invertido antes de consultar', () => {
    const r = buildAuditParams(TENANT, { ...base, from: '2026-12-10', to: '2026-12-01' }, 1);
    expect('error' in r).toBe(true);
  });

  it('página inválida vira a primeira página', () => {
    const r = buildAuditParams(TENANT, base, 0);
    if ('params' in r) expect(r.params.p_offset).toBe(0);
  });
});

describe('describeFields e auditCsvRows', () => {
  it('mostra só nomes de campos e contagens, nunca textos de metadados', () => {
    expect(describeFields({ fields: ['email', 'phone'] })).toBe('email, phone');
    expect(describeFields({ mensagens: 2, conversas: 1, fields: ['x'] })).toBe('x · mensagens: 2 · conversas: 1');
    expect(describeFields({ body: 'texto secreto' })).toBe('');
    expect(describeFields(null)).toBe('');
  });

  it('CSV usa rótulo legível e mantém o código da ação', () => {
    const [r] = auditCsvRows([row(1, { action: 'lgpd.anonymized', entity: 'contacts', metadata: { mensagens: 2 } })]);
    expect(r.acao).toBe('Titular anonimizado');
    expect(r.codigo).toBe('lgpd.anonymized');
    expect(r.detalhes).toBe('mensagens: 2');
    expect(r.responsavel).toBe('Ana');
  });

  it('auditActionLabel cai para o código quando não há rótulo', () => {
    expect(auditActionLabel('acao.desconhecida')).toBe('acao.desconhecida');
  });

  it('protege células que começam com fórmula', () => {
    expect(escapeCell('=HYPERLINK("x")')).toMatch(/^"?'=/);
  });
});

describe('collectAuditPages', () => {
  it('lê todas as páginas até acabar, sem marcar truncamento', async () => {
    const data = Array.from({ length: 5 }, (_, i) => row(i + 1));
    const result = await collectAuditPages(async (offset, limit) => data.slice(offset, offset + limit), 1000);
    expect(result.rows).toHaveLength(5);
    expect(result.truncated).toBe(false);
  });

  it('para no limite e marca truncamento quando há mais linhas', async () => {
    const big = Array.from({ length: 250 }, (_, i) => row(i + 1));
    const result = await collectAuditPages(async (offset, limit) => big.slice(offset, offset + limit), 230);
    expect(result.rows).toHaveLength(230);
    expect(result.truncated).toBe(true);
  });
});

describe('filtros padrão e nome do arquivo', () => {
  it('período padrão cobre 30 dias terminando hoje', () => {
    const f = defaultAuditFilters(new Date(2026, 11, 16));
    expect(f.to).toBe('2026-12-16');
    expect(f.from).toBe('2026-11-17');
  });

  it('nome de arquivo com o período', () => {
    expect(auditFileName(base)).toBe('auditoria-2026-12-01-2026-12-10.csv');
  });
});
