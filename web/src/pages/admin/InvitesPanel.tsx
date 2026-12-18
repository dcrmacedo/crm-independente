import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { ErrorMessage, SuccessMessage, EmptyState } from '../../components/States';
import { friendlyError } from '../../lib/errors';
import { validateEmail, normalizeEmail } from '../../lib/validation';
import { formatDate } from '../../lib/labels';
import { Field } from '../AuthPage';
import { appUrl } from '../../lib/config';

interface InviteRow {
  id: string;
  email: string;
  role_key: string;
  expires_at: string;
  created_at: string;
}

interface RoleRow {
  key: string;
  name: string;
}

export function InvitesPanel() {
  const { active, can } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canCreate = can('administration', 'create');
  const canDelete = can('administration', 'delete');
  const [rows, setRows] = useState<InviteRow[]>([]);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('vendedor');
  const [emailError, setEmailError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async () => {
    if (!supabase || !tenantId) return;
    const { data, error: err } = await supabase
      .from('invitations')
      .select('id, email, role_key, expires_at, created_at')
      .eq('tenant_id', tenantId)
      .is('accepted_at', null)
      .order('created_at', { ascending: false })
      .limit(50);
    if (err) return setError(friendlyError(err));
    setRows((data ?? []) as InviteRow[]);
  }, [tenantId]);

  useEffect(() => {
    if (!supabase) return;
    supabase.from('roles').select('key, name').order('name').then(({ data }) => setRoles((data ?? []) as RoleRow[]));
  }, []);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLink(null);
    const err = validateEmail(email);
    setEmailError(err ?? undefined);
    if (err || !supabase || !tenantId) return;
    setBusy(true);
    try {
      const { data, error: rpcErr } = await supabase.rpc('create_invitation', {
        p_tenant: tenantId,
        p_email: normalizeEmail(email),
        p_role: role,
      });
      if (rpcErr) throw rpcErr;
      // O token é exibido UMA vez. O banco guarda apenas o hash.
      setLink(appUrl(`/convite?token=${encodeURIComponent(data as string)}`));
      setNotice('Convite criado. Copie o link agora: ele não será exibido novamente.');
      setEmail('');
      setReloadKey((k) => k + 1);
    } catch (e2) {
      setError(friendlyError(e2));
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setNotice('Link copiado.');
    } catch {
      setError('Não foi possível copiar automaticamente. Selecione e copie o link manualmente.');
    }
  }

  async function revoke(id: string) {
    if (!supabase) return;
    if (!window.confirm('Revogar este convite?')) return;
    const { error: err } = await supabase.from('invitations').delete().eq('id', id);
    if (err) return setError(friendlyError(err));
    setNotice('Convite revogado.');
    setReloadKey((k) => k + 1);
  }

  return (
    <section className="card" aria-labelledby="convites-titulo">
      <h2 id="convites-titulo">Convites</h2>
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {notice ? <SuccessMessage>{notice}</SuccessMessage> : null}
      {link ? (
        <div className="invite-link">
          <label htmlFor="link-convite">Link do convite (válido por 7 dias)</label>
          <div className="invite-link__row">
            <input id="link-convite" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn btn--ghost" onClick={copyLink}>Copiar</button>
          </div>
        </div>
      ) : null}

      {canCreate ? (
        <form className="form form--inline" onSubmit={onCreate} noValidate>
          <Field id="convite-email" label="E-mail do convidado" error={emailError}>
            <input id="convite-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field id="convite-papel" label="Papel">
            <select id="convite-papel" value={role} onChange={(e) => setRole(e.target.value)}>
              {roles.map((r) => (
                <option key={r.key} value={r.key}>{r.name}</option>
              ))}
            </select>
          </Field>
          <button className="btn btn--primary" type="submit" disabled={busy}>
            {busy ? 'Gerando…' : 'Gerar convite'}
          </button>
        </form>
      ) : null}

      {rows.length === 0 ? <EmptyState title="Nenhum convite pendente." /> : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">E-mail</th>
                <th scope="col">Papel</th>
                <th scope="col">Expira em</th>
                {canDelete ? <th scope="col"><span className="sr-only">Ações</span></th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td data-label="E-mail">{r.email}</td>
                  <td data-label="Papel">{roles.find((x) => x.key === r.role_key)?.name ?? r.role_key}</td>
                  <td data-label="Expira em">{formatDate(r.expires_at)}</td>
                  {canDelete ? (
                    <td className="table__actions">
                      <button type="button" className="btn btn--danger btn--small" onClick={() => revoke(r.id)}>Revogar</button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
