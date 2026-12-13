import { describe, expect, it } from 'vitest';
import {
  isSlaBreached, toTicketRow, validateComment, validateDescription, validateSla, validateSubject,
  TICKET_SORTS, stateLabel, priorityLabel, categoryLabel,
} from './tickets';
import { safeSort } from '../crm/validators';

const base = {
  subject: '  Erro ao emitir relatório  ', description: '   ', category: 'bug', priority: 'alta',
  company_id: '', contact_id: 'c1', owner_user_id: '', sla_due_at: '',
};

describe('validações de chamado', () => {
  it('assunto entre 3 e 160 caracteres, sem espaços nas pontas', () => {
    expect(validateSubject('ab')).not.toBeNull();
    expect(validateSubject('   ab  ')).not.toBeNull();
    expect(validateSubject('abc')).toBeNull();
    expect(validateSubject('x'.repeat(161))).not.toBeNull();
  });

  it('descrição tem limite de 4000; comentário exige texto', () => {
    expect(validateDescription('x'.repeat(4001))).not.toBeNull();
    expect(validateDescription('x'.repeat(4000))).toBeNull();
    expect(validateComment('   ')).not.toBeNull();
    expect(validateComment('ok')).toBeNull();
  });

  it('prazo é opcional; quando preenchido precisa ser data válida', () => {
    expect(validateSla('')).toBeNull();
    expect(validateSla('2027-01-10T10:00')).toBeNull();
    expect(validateSla('não é data')).not.toBeNull();
  });
});

describe('toTicketRow', () => {
  it('normaliza textos e vínculos vazios para null', () => {
    const row = toTicketRow(base);
    expect(row.subject).toBe('Erro ao emitir relatório');
    expect(row.description).toBeNull();
    expect(row.company_id).toBeNull();
    expect(row.contact_id).toBe('c1');
    expect(row.owner_user_id).toBeNull();
    expect(row.sla_due_at).toBeNull();
  });

  it('não envia situação, status nem número (controlados pelo banco)', () => {
    const row = toTicketRow({ ...base, sla_due_at: '2027-01-10T10:00' }) as Record<string, unknown>;
    for (const forbidden of ['state', 'status', 'number', 'tenant_id', 'resolved_at', 'closed_at']) {
      expect(row).not.toHaveProperty(forbidden);
    }
    expect(typeof row.sla_due_at).toBe('string');
  });
});

describe('isSlaBreached', () => {
  const past = '2020-01-01T00:00:00Z';
  const future = '2999-01-01T00:00:00Z';
  it('vence só chamado aberto com prazo passado', () => {
    expect(isSlaBreached({ state: 'aberto', sla_due_at: past })).toBe(true);
    expect(isSlaBreached({ state: 'em_andamento', sla_due_at: future })).toBe(false);
    expect(isSlaBreached({ state: 'resolvido', sla_due_at: past })).toBe(false);
    expect(isSlaBreached({ state: 'fechado', sla_due_at: past })).toBe(false);
    expect(isSlaBreached({ state: 'aberto', sla_due_at: null })).toBe(false);
  });
});

describe('rótulos e ordenação', () => {
  it('rótulos cobrem todos os valores do banco', () => {
    expect(stateLabel('aguardando_cliente')).toBe('Aguardando cliente');
    expect(priorityLabel('urgente')).toBe('Urgente');
    expect(categoryLabel('implantacao')).toBe('Implantação');
    expect(stateLabel('valor-desconhecido')).toBe('valor-desconhecido');
  });

  it('ordenação aceita só colunas da lista branca', () => {
    expect(safeSort('priority', TICKET_SORTS, 'updated_at')).toBe('priority');
    expect(safeSort('owner_user_id', TICKET_SORTS, 'updated_at')).toBe('updated_at');
    expect(safeSort('tenant_id; drop', TICKET_SORTS, 'updated_at')).toBe('updated_at');
  });
});
