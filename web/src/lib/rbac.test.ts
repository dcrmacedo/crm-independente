import { describe, expect, it } from 'vitest';
import { can, scopeOf, type PermissionRow } from './rbac';

const vendedor: PermissionRow[] = [
  { module: 'leads', action: 'view', scope: 'own' },
  { module: 'leads', action: 'view', scope: 'team' },
  { module: 'leads', action: 'create', scope: 'own' },
];

describe('scopeOf', () => {
  it('retorna o maior escopo quando há mais de um para a mesma ação', () => {
    expect(scopeOf(vendedor, 'leads', 'view')).toBe('team');
  });

  it('retorna o único escopo existente', () => {
    expect(scopeOf(vendedor, 'leads', 'create')).toBe('own');
  });

  it('retorna null quando não há permissão', () => {
    expect(scopeOf(vendedor, 'leads', 'delete')).toBeNull();
    expect(scopeOf(vendedor, 'settings', 'configure')).toBeNull();
  });

  it('ignora escopos desconhecidos vindos do banco', () => {
    const rows: PermissionRow[] = [{ module: 'leads', action: 'view', scope: 'mundo' }];
    expect(scopeOf(rows, 'leads', 'view')).toBeNull();
  });
});

describe('can', () => {
  it('é verdadeiro quando há qualquer escopo', () => {
    expect(can(vendedor, 'leads', 'create')).toBe(true);
  });

  it('é falso sem permissões', () => {
    expect(can([], 'leads', 'view')).toBe(false);
  });
});
