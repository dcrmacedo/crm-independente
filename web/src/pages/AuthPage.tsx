import { useState, type FormEvent, type ReactElement } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { ErrorMessage, SuccessMessage } from '../components/States';
import { friendlyError } from '../lib/errors';
import { validateEmail, validatePassword, normalizeEmail } from '../lib/validation';

type Mode = 'login' | 'cadastro' | 'esqueci';

export function AuthPage({ mode }: { mode: Mode }) {
  const { signIn, signUp, requestPasswordReset } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get('next') || '/';
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchParams] = useSearchParams();
  const [info, setInfo] = useState<string | null>(
    searchParams.get('motivo') === 'inatividade' ? 'Sua sessão foi encerrada por inatividade. Entre novamente para continuar.' : null,
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function validate(): boolean {
    const errs: Record<string, string> = {};
    const emailErr = validateEmail(email);
    if (emailErr) errs.email = emailErr;
    if (mode !== 'esqueci') {
      const pwErr = validatePassword(password, mode === 'cadastro' ? email : undefined);
      if (pwErr) errs.password = pwErr;
    }
    if (mode === 'cadastro' && fullName.trim().length < 2) {
      errs.fullName = 'Informe seu nome.';
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!validate()) return;
    setBusy(true);
    try {
      if (mode === 'login') {
        await signIn(normalizeEmail(email), password);
        navigate(next, { replace: true });
      } else if (mode === 'cadastro') {
        const { needsConfirmation } = await signUp(normalizeEmail(email), password, fullName.trim());
        if (needsConfirmation) {
          setInfo('Enviamos um e-mail de confirmação. Confirme para entrar.');
        } else {
          navigate(next, { replace: true });
        }
      } else {
        await requestPasswordReset(normalizeEmail(email));
        setInfo('Se o e-mail estiver cadastrado, você receberá um link para redefinir a senha.');
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  const titles: Record<Mode, string> = {
    login: 'Entrar',
    cadastro: 'Criar conta',
    esqueci: 'Recuperar senha',
  };

  return (
    <main className="auth-page">
      <section className="card card--narrow">
        <h1>{titles[mode]}</h1>
        {error ? <ErrorMessage>{error}</ErrorMessage> : null}
        {info ? <SuccessMessage>{info}</SuccessMessage> : null}
        <form onSubmit={onSubmit} noValidate className="form">
          {mode === 'cadastro' ? (
            <Field id="nome" label="Nome completo" error={fieldErrors.fullName}>
              <input id="nome" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </Field>
          ) : null}
          <Field id="email" label="E-mail" error={fieldErrors.email}>
            <input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          {mode !== 'esqueci' ? (
            <Field id="senha" label="Senha" error={fieldErrors.password} hint={mode === 'cadastro' ? 'Mínimo de 8 caracteres.' : undefined}>
              <input
                id="senha"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
          ) : null}
          <button className="btn btn--primary" type="submit" disabled={busy}>
            {busy ? 'Aguarde…' : titles[mode]}
          </button>
        </form>
        <nav className="auth-links">
          {mode !== 'login' ? <Link to={`/entrar?next=${encodeURIComponent(next)}`}>Já tenho conta</Link> : null}
          {mode !== 'cadastro' ? <Link to={`/criar-conta?next=${encodeURIComponent(next)}`}>Criar conta</Link> : null}
          {mode !== 'esqueci' ? <Link to="/esqueci-senha">Esqueci a senha</Link> : null}
        </nav>
      </section>
    </main>
  );
}

function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: ReactElement;
}) {
  return (
    <div className={`field${error ? ' field--error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {hint ? <small className="muted">{hint}</small> : null}
      {error ? <small className="field__error" id={`${id}-erro`}>{error}</small> : null}
    </div>
  );
}

export { Field };
