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
  const [showPassword, setShowPassword] = useState(false);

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
    login: 'Acesse sua conta',
    cadastro: 'Crie sua conta',
    esqueci: 'Recupere sua senha',
  };
  const subtitles: Record<Mode, string> = {
    login: 'Entre para continuar para o seu CRM.',
    cadastro: 'Comece a organizar as vendas da sua empresa.',
    esqueci: 'Enviaremos um link para você definir uma nova senha.',
  };
  const submitLabels: Record<Mode, string> = {
    login: 'Entrar',
    cadastro: 'Criar conta',
    esqueci: 'Enviar link de recuperação',
  };

  return (
    <main className="auth-page auth-split">
      <section className="auth-panel-form" aria-labelledby="auth-titulo">
        <div className="auth-brand">
          <span className="auth-brand__mark" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/></svg></span>
          <span className="auth-brand__name">CRM Independente</span>
        </div>
        <h1 id="auth-titulo">{titles[mode]}</h1>
        <p className="auth-subtitle">{subtitles[mode]}</p>
        {error ? <ErrorMessage>{error}</ErrorMessage> : null}
        {info ? <SuccessMessage>{info}</SuccessMessage> : null}
        <form onSubmit={onSubmit} noValidate className="form">
          {mode === 'cadastro' ? (
            <Field id="nome" label="Nome completo" error={fieldErrors.fullName}>
              <input id="nome" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </Field>
          ) : null}
          <Field id="email" label="E-mail" error={fieldErrors.email}>
            <input id="email" type="email" autoComplete="email" placeholder="voce@empresa.com.br" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          {mode !== 'esqueci' ? (
            <Field id="senha" label="Senha" error={fieldErrors.password} hint={mode === 'cadastro' ? 'Mínimo de 8 caracteres, com letras e números.' : undefined}>
              <span className="auth-password">
                <input
                  id="senha"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="auth-password__toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  aria-pressed={showPassword}
                >
                  {showPassword ? 'Ocultar' : 'Mostrar'}
                </button>
              </span>
            </Field>
          ) : null}
          <button className="btn btn--primary auth-submit" type="submit" disabled={busy}>
            {busy ? 'Aguarde…' : submitLabels[mode]}
          </button>
        </form>
        <nav className="auth-links">
          {mode !== 'login' ? <Link to={`/entrar?next=${encodeURIComponent(next)}`}>Já tenho conta</Link> : null}
          {mode !== 'cadastro' ? <span>Não tem conta? <Link to={`/criar-conta?next=${encodeURIComponent(next)}`}>Criar conta</Link></span> : null}
          {mode !== 'esqueci' ? <Link to="/esqueci-senha">Esqueci a senha</Link> : null}
        </nav>
      </section>
      <aside className="auth-panel-brand" aria-hidden="true">
        <div className="auth-panel-brand__content">
          <p className="auth-panel-brand__eyebrow">CRM Independente</p>
          <h2>Suas vendas, equipes e clientes sob controle.</h2>
          <p className="auth-panel-brand__text">
            Funil comercial, suporte e relatórios em uma plataforma multiempresa,
            com permissões por equipe e registro de auditoria.
          </p>
          <div className="auth-preview">
            <div className="auth-preview__head">
              <span>Painel comercial</span>
              <span className="auth-preview__badge">Este mês</span>
            </div>
            <div className="auth-preview__kpis">
              <div><strong>R$ 128 mil</strong><small>Em aberto</small></div>
              <div><strong>42</strong><small>Oportunidades</small></div>
              <div><strong>18%</strong><small>Conversão</small></div>
            </div>
            <div className="auth-preview__bars">
              <span style={{ width: '82%' }} /><span style={{ width: '64%' }} />
              <span style={{ width: '47%' }} /><span style={{ width: '31%' }} />
            </div>
            <div className="auth-preview__rows">
              <span>Prospecção</span><span>Qualificação</span><span>Proposta</span><span>Fechamento</span>
            </div>
          </div>
        </div>
      </aside>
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
