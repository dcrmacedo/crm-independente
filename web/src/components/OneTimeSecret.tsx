import { useState } from 'react';

/**
 * Mostra um segredo recém-criado ou girado. O valor vive só no estado deste componente: ao sair da tela
 * ele some e não há como recuperá-lo (o banco guarda apenas hash ou valor protegido por permissão).
 */
export function OneTimeSecret({ label, value, note }: { label: string; value: string; note?: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="card" aria-labelledby="one-time-secret-title">
      <h2 id="one-time-secret-title">{label}</h2>
      <p className="notice" role="alert">Copie agora. Por segurança, este valor não será mostrado novamente.</p>
      <code className="secret-value" aria-label={label}>{value}</code>
      <div className="form-actions">
        <button type="button" className="btn btn--ghost" onClick={copy}>{copied ? 'Copiado' : 'Copiar'}</button>
      </div>
      {note ? <p className="muted">{note}</p> : null}
    </section>
  );
}
