import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { ErrorMessage, SuccessMessage } from '../components/States';
import { friendlyError } from '../lib/errors';
import { validatePassword } from '../lib/validation';
import { Field } from './AuthPage';

export function ResetPasswordPage() {
  const { updatePassword } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const pwErr = validatePassword(password);
    if (pwErr) return setError(pwErr);
    if (password !== confirm) return setError('As senhas não coincidem.');
    setBusy(true);
    try {
      await updatePassword(password);
      setDone(true);
      setTimeout(() => navigate('/', { replace: true }), 1500);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="card card--narrow">
        <h1>Nova senha</h1>
        {error ? <ErrorMessage>{error}</ErrorMessage> : null}
        {done ? <SuccessMessage>Senha atualizada. Redirecionando…</SuccessMessage> : null}
        <form className="form" onSubmit={onSubmit} noValidate>
          <Field id="nova" label="Nova senha" hint="Mínimo de 8 caracteres.">
            <input id="nova" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Field id="confirma" label="Confirmar senha">
            <input id="confirma" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </Field>
          <button className="btn btn--primary" type="submit" disabled={busy || done}>
            {busy ? 'Salvando…' : 'Salvar senha'}
          </button>
        </form>
      </section>
    </main>
  );
}
