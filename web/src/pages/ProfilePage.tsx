import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { supabase } from '../lib/supabase';
import { friendlyError } from '../lib/errors';
import { getOwnProfile, updateOwnProfile } from '../lib/crm/users';
import { validateRequired } from '../lib/crm/validators';
import { ErrorMessage, Loading, PageHeader, SuccessMessage } from '../components/States';
import { Field } from './AuthPage';

/** Dados do próprio usuário. Não altera papel, situação nem vínculos. */
export function ProfilePage() {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | undefined>();

  useEffect(() => {
    if (!supabase || !userId) return;
    let alive = true;
    getOwnProfile(supabase, userId)
      .then((p) => alive && setName(p?.full_name ?? ''))
      .catch((err) => alive && setError(friendlyError(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [userId]);

  if (loading) return <Loading />;

  async function onSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const err = validateRequired('Nome', name, 2, 120);
    setNameError(err ?? undefined);
    if (err || !supabase || !userId) return;
    setSaving(true);
    try {
      await updateOwnProfile(supabase, userId, name);
      setNotice('Perfil atualizado.');
    } catch (ex) {
      setError(friendlyError(ex));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page page--narrow">
      <PageHeader title="Meu perfil" description="Seus dados pessoais nesta plataforma." />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {notice ? <SuccessMessage>{notice}</SuccessMessage> : null}
      <section className="card">
        <form className="form" onSubmit={onSave} noValidate>
          <Field id="perfil-nome" label="Nome completo" error={nameError}>
            <input id="perfil-nome" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
          </Field>
          <Field id="perfil-email" label="E-mail" hint="Para alterar o e-mail, fale com um administrador da conta.">
            <input id="perfil-email" value={session?.user.email ?? ''} readOnly />
          </Field>
          <div className="form__actions">
            <button className="btn btn--primary" type="submit" disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
          </div>
        </form>
      </section>
    </div>
  );
}
