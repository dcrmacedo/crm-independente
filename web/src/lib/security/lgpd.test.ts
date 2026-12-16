import { describe, expect, it } from 'vitest';
import {
  contactDisplayName, contactLgpdState, exportFileName, sanitizeSearchTerm, validateReason, validateRetentionDays,
  LEGAL_BASIS_LABELS, PURPOSE_LABELS, RETENTION_LABELS,
} from './lgpd';

describe('validateReason', () => {
  it('exige justificativa entre 10 e 500 caracteres após trim', () => {
    expect(validateReason('curto')).not.toBeNull();
    expect(validateReason('   pedido formal   ')).toBeNull();
    expect(validateReason('x'.repeat(501))).not.toBeNull();
  });
});

describe('validateRetentionDays', () => {
  it('aceita 30 a 3650 dias inteiros', () => {
    expect(validateRetentionDays(29)).not.toBeNull();
    expect(validateRetentionDays(30)).toBeNull();
    expect(validateRetentionDays(3650)).toBeNull();
    expect(validateRetentionDays(3651)).not.toBeNull();
    expect(validateRetentionDays(90.5)).not.toBeNull();
    expect(validateRetentionDays(Number.NaN)).not.toBeNull();
  });
});

describe('sanitizeSearchTerm', () => {
  it('remove caracteres de sintaxe de filtro e limita o tamanho', () => {
    expect(sanitizeSearchTerm('ana,(x)*%')).toBe('ana x');
    expect(sanitizeSearchTerm('  ana   silva  ')).toBe('ana silva');
    expect(sanitizeSearchTerm('a'.repeat(200))).toHaveLength(80);
  });
});

describe('estado e nome do titular', () => {
  const base = { id: 'c', first_name: 'Carla', last_name: 'Souza', email: null, status: 'active', deleted_at: null, anonymized_at: null };
  it('monta o nome sem espaços extras quando falta sobrenome', () => {
    expect(contactDisplayName(base)).toBe('Carla Souza');
    expect(contactDisplayName({ first_name: 'Carla', last_name: null })).toBe('Carla');
  });
  it('identifica contato anonimizado e excluído', () => {
    expect(contactLgpdState(base)).toEqual({ anonymized: false, deleted: false });
    expect(contactLgpdState({ ...base, deleted_at: 'x', anonymized_at: 'y' })).toEqual({ anonymized: true, deleted: true });
  });
});

describe('rótulos e nomes de arquivo', () => {
  it('todas as finalidades, bases legais e retenções têm rótulo', () => {
    expect(Object.keys(PURPOSE_LABELS)).toEqual(['comercial', 'marketing', 'atendimento']);
    expect(Object.keys(LEGAL_BASIS_LABELS)).toHaveLength(4);
    expect(Object.keys(RETENTION_LABELS)).toEqual(['mensagens_whatsapp', 'uso_api']);
  });
  it('nome do arquivo de exportação usa só parte do id e a data', () => {
    expect(exportFileName('0123456789abcdef', new Date(2026, 11, 16))).toBe('titular-01234567-20261216.json');
  });
});
