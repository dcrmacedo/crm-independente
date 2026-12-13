import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { getDuplicateRules, saveDuplicateRule } from '../lib/crm/contacts';
import { ErrorMessage, SuccessMessage } from './States';

const RULES: { key: 'email' | 'whatsapp' | 'phone'; label: string; hint: string }[] = [
  { key: 'email', label: 'E-mail', hint: 'Impede dois contatos ativos com o mesmo e-mail.' },
  { key: 'whatsapp', label: 'WhatsApp', hint: 'Impede dois contatos ativos com o mesmo WhatsApp.' },
  { key: 'phone', label: 'Telefone', hint: 'Impede dois contatos ativos com o mesmo telefone. Pode bloquear números compartilhados (ex.: recepção).' },
];

/** Critérios de duplicidade de contatos, por conta. Nunca fundem registros automaticamente. */
export function DuplicateRulesCard({ tenantId }: { tenantId: string }) {
  const [rules, setRules] = useState<Record<string, boolean> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    let alive = true;
    getDuplicateRules(supabase, tenantId)
      .then((r) => alive && setRules(r))
      .catch((err) => alive && setError(friendlyError(err)));
    return () => {
      alive = false;
    };
  }, [tenantId]);

  async function toggle(key: string, enabled: boolean) {
    if (!supabase || !rules) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await saveDuplicateRule(supabase, tenantId, key, enabled);
      setRules({ ...rules, [key]: enabled });
      setNotice('Critério de duplicidade atualizado. Não há fusão automática de contatos.');
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="duplicidade-titulo">
      <h2 id="duplicidade-titulo">Duplicidade de contatos</h2>
      <p className="muted">Escolha quais dados não podem se repetir entre contatos ativos desta conta.</p>
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {notice ? <SuccessMessage>{notice}</SuccessMessage> : null}
      {rules === null ? <p className="muted">Carregando…</p> : (
        <ul className="list">
          {RULES.map((r) => (
            <li key={r.key} className="list__item">
              <label className="check">
                <input type="checkbox" checked={!!rules[r.key]} disabled={busy} onChange={(e) => toggle(r.key, e.target.checked)} />
                {r.label}
              </label>
              <span className="muted small"> {r.hint}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
