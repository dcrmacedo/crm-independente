import { describe, expect, it } from 'vitest';
import { SESSION_IDLE_MS, SESSION_IDLE_WARNING_MS, createIdleTracker } from './session';

describe('createIdleTracker', () => {
  it('expira somente após o período sem atividade', () => {
    const t = createIdleTracker(1000, 0);
    expect(t.expired(999)).toBe(false);
    expect(t.expired(1000)).toBe(true);
  });

  it('atividade renova o prazo e nunca retrocede', () => {
    const t = createIdleTracker(1000, 0);
    t.touch(800);
    expect(t.expired(1500)).toBe(false);
    t.touch(100);
    expect(t.expired(1500)).toBe(false);
    expect(t.expired(1800)).toBe(true);
  });

  it('avisa nos últimos minutos e informa o tempo restante', () => {
    const t = createIdleTracker(SESSION_IDLE_MS, 0);
    expect(t.warning(SESSION_IDLE_MS - SESSION_IDLE_WARNING_MS - 1)).toBe(false);
    expect(t.warning(SESSION_IDLE_MS - SESSION_IDLE_WARNING_MS)).toBe(true);
    expect(t.remaining(SESSION_IDLE_MS + 5000)).toBe(0);
  });

  it('usa 30 minutos como padrão', () => {
    expect(SESSION_IDLE_MS).toBe(30 * 60 * 1000);
    expect(createIdleTracker().expired(SESSION_IDLE_MS)).toBe(true);
  });
});
