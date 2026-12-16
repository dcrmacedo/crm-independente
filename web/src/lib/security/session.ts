// Controle de inatividade da sessão no navegador. A expiração real do token é configurada no projeto
// Supabase (JWT expiry); aqui o frontend encerra a sessão local depois de um período sem uso.

export const SESSION_IDLE_MS = 30 * 60 * 1000;
export const SESSION_IDLE_WARNING_MS = 5 * 60 * 1000;

export interface IdleTracker {
  /** Registra atividade do usuário no instante informado. */
  touch(at: number): void;
  /** true quando o tempo sem atividade chegou ao limite. */
  expired(at: number): boolean;
  /** true quando faltam menos que o aviso para o encerramento. */
  warning(at: number): boolean;
  /** Milissegundos restantes até o encerramento. */
  remaining(at: number): number;
}

/** Função pura: recebe o relógio de fora, o que permite testar sem timers. */
export function createIdleTracker(timeoutMs: number = SESSION_IDLE_MS, startedAt: number = 0): IdleTracker {
  let last = startedAt;
  return {
    touch(at) {
      if (at > last) last = at;
    },
    expired(at) {
      return at - last >= timeoutMs;
    },
    warning(at) {
      const left = timeoutMs - (at - last);
      return left > 0 && left <= SESSION_IDLE_WARNING_MS;
    },
    remaining(at) {
      return Math.max(0, timeoutMs - (at - last));
    },
  };
}
