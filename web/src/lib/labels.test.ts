import { describe, expect, it } from 'vitest';
import { ACTION_LABELS, MODULE_LABELS, SCOPE_LABELS, SOURCE_LABELS, STATUS_LABELS, formatDate } from './labels';
import { ROLE_LABEL_FALLBACK } from './roles';

describe('formatDate', () => {
  it('devolve travessão para valor ausente ou inválido, sem lançar erro', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDate(undefined)).toBe('—');
    expect(formatDate('')).toBe('—');
    expect(formatDate('não é data')).toBe('—');
  });

  it('formata em horário de Brasília, independentemente do fuso do navegador', () => {
    // 15:00 UTC é 12:00 em Brasília (UTC-3, sem horário de verão desde 2019).
    const out = formatDate('2026-12-10T15:00:00Z');
    expect(out).toMatch(/10\/12\/2026/);
    expect(out).toMatch(/12:00/);
  });
});

describe('rótulos de exibição', () => {
  it('cobre todos os módulos, ações e escopos usados nas permissões', () => {
    expect(Object.keys(MODULE_LABELS)).toEqual(expect.arrayContaining(['dashboard', 'pipeline', 'support', 'reports', 'administration']));
    expect(Object.keys(ACTION_LABELS)).toEqual(['view', 'create', 'edit', 'delete', 'export', 'configure', 'admin']);
    expect(Object.keys(SCOPE_LABELS)).toEqual(['own', 'team', 'tenant']);
  });

  it('todo papel do sistema tem nome de exibição', () => {
    for (const role of ['admin', 'gestor', 'vendedor', 'marketing', 'suporte', 'leitura']) {
      expect(ROLE_LABEL_FALLBACK[role]).toBeTruthy();
    }
  });

  it('situação de membro e origem de contato têm rótulo', () => {
    expect(STATUS_LABELS.active).toBe('Ativo');
    expect(SOURCE_LABELS.manual).toBe('Cadastro manual');
  });
});
