import { useEffect, useRef } from 'react';
import { createIdleTracker, SESSION_IDLE_MS } from '../lib/security/session';

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;
const CHECK_EVERY_MS = 15_000;

/**
 * Encerra a sessão local após um período sem atividade. Atividade é detectada por eventos de
 * usuário; a verificação roda a cada 15 s. Ao expirar, chama onIdle (que faz o sign-out).
 */
export function useIdleSignOut(onIdle: () => void, timeoutMs: number = SESSION_IDLE_MS, enabled = true) {
  const callback = useRef(onIdle);
  callback.current = onIdle;

  useEffect(() => {
    if (!enabled) return;
    const tracker = createIdleTracker(timeoutMs, Date.now());
    let fired = false;

    const touch = () => tracker.touch(Date.now());
    const onVisible = () => {
      if (document.visibilityState === 'visible') touch();
    };

    for (const ev of ACTIVITY_EVENTS) window.addEventListener(ev, touch, { passive: true });
    document.addEventListener('visibilitychange', onVisible);

    const timer = window.setInterval(() => {
      if (!fired && tracker.expired(Date.now())) {
        fired = true;
        callback.current();
      }
    }, CHECK_EVERY_MS);

    return () => {
      for (const ev of ACTIVITY_EVENTS) window.removeEventListener(ev, touch);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [timeoutMs, enabled]);
}
