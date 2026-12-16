import { afterEach, describe, expect, it, vi } from 'vitest';
import { readPref, removePref, writePref } from './storage';

// Ambiente node: simulamos o window com um sessionStorage em memória.
function fakeWindow(store: Record<string, string>) {
  return {
    sessionStorage: {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => { store[k] = v; },
      removeItem: (k: string) => { delete store[k]; },
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('preferências de sessão', () => {
  it('grava, lê e remove', () => {
    const store: Record<string, string> = {};
    vi.stubGlobal('window', fakeWindow(store));
    writePref('crm.activeTenant', 'abc');
    expect(readPref('crm.activeTenant')).toBe('abc');
    removePref('crm.activeTenant');
    expect(readPref('crm.activeTenant')).toBeNull();
  });

  it('não lança erro quando o armazenamento está bloqueado (janela privada)', () => {
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: () => { throw new Error('SecurityError'); },
        setItem: () => { throw new Error('QuotaExceededError'); },
        removeItem: () => { throw new Error('SecurityError'); },
      },
    });
    expect(() => writePref('k', 'v')).not.toThrow();
    expect(readPref('k')).toBeNull();
    expect(() => removePref('k')).not.toThrow();
  });

  it('funciona sem window (ambiente sem navegador) devolvendo nulo', () => {
    vi.stubGlobal('window', undefined);
    expect(readPref('k')).toBeNull();
    expect(() => writePref('k', 'v')).not.toThrow();
  });
});
