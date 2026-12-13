import { useEffect, useState, type FormEvent } from 'react';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState, ErrorMessage, Loading, PageHeader } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';
import { Field } from '../AuthPage';
import { createAccount, listAccounts, setAccountStatus, type WhatsappAccount } from '../../lib/whatsapp/conversations';

/** Cadastro das contas de WhatsApp. Guarda só identificadores públicos; segredos ficam em variáveis de ambiente. */
export function WhatsappAccountsPage() {
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canView = can('integrations', 'view');
  const canConfigure = can('integrations', 'configure');
  const [rows, setRows] = useState<WhatsappAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [provider, setProvider] = useState('');
  const [label, setLabel] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [toToggle, setToToggle] = useState<WhatsappAccount | null>(null);

  async function reload() {
    if (!supabase || !tenantId || !canView) return;
    try {
      setRows(await listAccounts(supabase, tenantId));
      setError(null);
    } catch (err) {
      setError(friendlyError(err));
    }
  }

  useEffect(() => {
    if (!membershipsReady || !canView) return;
    setLoading(true);
    reload().finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [membershipsReady, canView, tenantId]);

  if (!membershipsReady) return <Loading />;
  if (!canView) {
    return (
      <div className="page">
        <PageHeader title="Contas de WhatsApp" />
        <EmptyState title="Sem permissão">Apenas quem configura integrações pode ver as contas de WhatsApp.</EmptyState>
      </div>
    );
  }
  if (loading) return <Loading />;

  async function onCreate(ev: FormEvent) {
    ev.preventDefault();
    if (!supabase || !tenantId) return;
    const e: Record<string, string> = {};
    if (!/^[a-z0-9_]{2,40}$/.test(provider)) e.provider = 'Use 2 a 40 caracteres: minúsculas, números ou _.';
    if (label.trim().length < 2 || label.trim().length > 80) e.label = 'Use entre 2 e 80 caracteres.';
    if (phoneNumberId.trim().length < 3 || phoneNumberId.trim().length > 64) e.phone = 'Identificador entre 3 e 64 caracteres.';
    setErrors(e);
    if (Object.keys(e).length) return;
    try {
      await createAccount(supabase, tenantId, provider, label.trim(), phoneNumberId.trim());
      setProvider('');
      setLabel('');
      setPhoneNumberId('');
      setNotice('Conta cadastrada. O envio e o recebimento dependem da integração com o provedor.');
      await reload();
    } catch (err) {
      setError(friendlyError(err));
    }
  }

  return (
    <div className="page">
      <PageHeader title="Contas de WhatsApp" description="Cadastro das contas usadas no atendimento. Nenhuma credencial é armazenada aqui." />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {notice ? <p className="notice" role="status">{notice}</p> : null}

      {rows.length === 0 ? <EmptyState title="Nenhuma conta cadastrada">Cadastre uma conta para começar a atender por WhatsApp.</EmptyState> : (
        <div className="table-wrap">
          <table className="table">
            <caption className="sr-only">Contas de WhatsApp</caption>
            <thead><tr><th scope="col">Nome</th><th scope="col">Provedor</th><th scope="col">Identificador público</th><th scope="col">Situação</th>{canConfigure ? <th scope="col">Ações</th> : null}</tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td data-label="Nome">{a.label}</td>
                  <td data-label="Provedor">{a.provider}</td>
                  <td data-label="Identificador"><code>{a.phone_number_id}</code></td>
                  <td data-label="Situação"><StatusBadge status={a.status} /></td>
                  {canConfigure ? (
                    <td data-label="Ações">
                      <button type="button" className="btn btn--ghost" onClick={() => setToToggle(a)}>{a.status === 'active' ? 'Desativar' : 'Ativar'}</button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canConfigure ? (
        <form className="card form-grid" onSubmit={onCreate} noValidate>
          <h2 className="form-grid__full">Nova conta</h2>
          <Field id="wa-provider" label="Provedor *" error={errors.provider} hint="Ex.: provedor_oficial. Definido pela decisão de provedor pendente.">
            <input id="wa-provider" value={provider} onChange={(e) => setProvider(e.target.value)} maxLength={40} />
          </Field>
          <Field id="wa-label" label="Nome interno *" error={errors.label}>
            <input id="wa-label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} />
          </Field>
          <div className="form-grid__full">
            <Field id="wa-pnid" label="Identificador público do número *" error={errors.phone} hint="Identificador do número no provedor (não é segredo). Tokens nunca são digitados aqui.">
              <input id="wa-pnid" value={phoneNumberId} onChange={(e) => setPhoneNumberId(e.target.value)} maxLength={64} />
            </Field>
          </div>
          <div className="form-actions form-grid__full">
            <button type="submit" className="btn btn--primary">Cadastrar conta</button>
          </div>
        </form>
      ) : null}

      <ConfirmDialog
        open={toToggle !== null}
        title={toToggle?.status === 'active' ? 'Desativar conta?' : 'Ativar conta?'}
        confirmLabel={toToggle?.status === 'active' ? 'Desativar' : 'Ativar'}
        tone={toToggle?.status === 'active' ? 'danger' : 'primary'}
        onCancel={() => setToToggle(null)}
        onConfirm={async () => {
          const acc = toToggle;
          setToToggle(null);
          if (!acc || !supabase) return;
          try {
            await setAccountStatus(supabase, acc.id, acc.status === 'active' ? 'inactive' : 'active');
            setNotice('Situação da conta atualizada.');
            await reload();
          } catch (err) {
            setError(friendlyError(err));
          }
        }}
      >
        {toToggle?.status === 'active' ? 'Com a conta desativada, nenhuma nova mensagem é aceita por ela.' : 'A conta volta a aceitar mensagens.'}
      </ConfirmDialog>
    </div>
  );
}
