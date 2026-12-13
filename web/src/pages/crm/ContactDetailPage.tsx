import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { getContact, setContactStatus } from '../../lib/crm/contacts';
import { getCompany } from '../../lib/crm/companies';
import { listEntityHistory, actionLabel, fieldsLabel } from '../../lib/crm/audit';
import { listMemberOptions } from '../../lib/crm/users';
import type { AuditEntry, Company, Contact, MemberOption } from '../../lib/crm/types';
import { formatDate, SOURCE_LABELS } from '../../lib/labels';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState, ErrorMessage, Loading, PageHeader, SuccessMessage } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';

export function ContactDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const [contact, setContact] = useState<Contact | null>(null);
  const [company, setCompany] = useState<Company | null | 'denied'>(null);
  const [history, setHistory] = useState<AuditEntry[]>([]);
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>((location.state as { notice?: string } | null)?.notice ?? null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!supabase || !tenantId) return;
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const c = await getContact(supabase, id);
      setContact(c);
      if (!c) return;
      const [co, h, o] = await Promise.all([
        c.company_id ? getCompany(supabase, c.company_id) : Promise.resolve(null),
        listEntityHistory(supabase, tenantId, 'contacts', id),
        listMemberOptions(supabase, tenantId).catch(() => [] as MemberOption[]),
      ]);
      setCompany(c.company_id && !co ? 'denied' : co);
      setHistory(h);
      setOwners(o);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [id, tenantId]);

  useEffect(() => {
    if (membershipsReady) void load();
  }, [load, membershipsReady]);

  if (!membershipsReady || loading) return <Loading label="Carregando contato…" />;
  if (!contact) {
    return (
      <div className="page">
        <EmptyState title="Contato não encontrado">Ele pode não existir nesta conta ou você não tem acesso.</EmptyState>
        <p><Link to="/crm/contatos">Voltar para contatos</Link></p>
      </div>
    );
  }

  const isActive = contact.status === 'active';
  const ownerName = owners.find((o) => o.user_id === contact.owner_user_id)?.full_name;
  const fullName = [contact.first_name, contact.last_name].filter(Boolean).join(' ');

  async function toggleStatus() {
    if (!supabase || !contact) return;
    setBusy(true);
    setError(null);
    try {
      await setContactStatus(supabase, contact.id, isActive ? 'inactive' : 'active');
      setConfirmOpen(false);
      setNotice(isActive ? 'Contato desativado. O histórico foi preservado.' : 'Contato reativado.');
      await load(true);
    } catch (err) {
      setError(friendlyError(err));
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <PageHeader
        title={fullName}
        description={contact.job_title ?? undefined}
        actions={
          <>
            {can('contacts', 'edit') ? <Link className="btn btn--ghost" to={`/crm/contatos/${contact.id}/editar`}>Editar</Link> : null}
            {can('contacts', 'delete') ? (
              <button type="button" className={`btn ${isActive ? 'btn--danger' : 'btn--primary'}`} onClick={() => setConfirmOpen(true)}>
                {isActive ? 'Desativar' : 'Reativar'}
              </button>
            ) : null}
          </>
        }
      />
      {notice ? <SuccessMessage>{notice}</SuccessMessage> : null}
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}

      <section className="card" aria-labelledby="dados-contato">
        <h2 id="dados-contato">Dados do contato</h2>
        <dl className="detail-list">
          <dt>Situação</dt><dd><StatusBadge status={contact.status} /></dd>
          <dt>E-mail</dt><dd>{contact.email ?? '—'}</dd>
          <dt>Telefone</dt><dd>{contact.phone ?? '—'}</dd>
          <dt>WhatsApp</dt><dd>{contact.whatsapp ?? '—'}</dd>
          <dt>Empresa</dt>
          <dd>
            {!contact.company_id ? '—'
              : company === 'denied' || company === null ? 'Sem acesso à empresa vinculada'
              : <Link to={`/crm/empresas/${company.id}`}>{company.trade_name}</Link>}
          </dd>
          <dt>Departamento</dt><dd>{contact.department ?? '—'}</dd>
          <dt>Origem</dt><dd>{SOURCE_LABELS[contact.source] ?? contact.source}</dd>
          <dt>Responsável</dt><dd>{ownerName || '—'}</dd>
          <dt>Tags</dt>
          <dd>
            {contact.tags.length ? <span className="tag-list">{contact.tags.map((t) => <span key={t} className="tag">{t}</span>)}</span> : '—'}
          </dd>
          <dt>Cadastrado em</dt><dd>{formatDate(contact.created_at)}</dd>
          <dt>Atualizado em</dt><dd>{formatDate(contact.updated_at)}</dd>
        </dl>
        {contact.notes ? <p className="notes">{contact.notes}</p> : null}
      </section>

      <section className="card" aria-labelledby="historico-contato">
        <h2 id="historico-contato">Histórico</h2>
        {history.length === 0 ? (
          <p className="muted">Nenhum evento visível para o seu perfil.</p>
        ) : (
          <ol className="timeline">
            {history.map((h) => (
              <li key={h.id}>
                <strong>{actionLabel(h.action)}</strong>
                {fieldsLabel(h) ? <span className="muted"> · campos: {fieldsLabel(h)}</span> : null}
                <div className="muted small">{formatDate(h.created_at)}</div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <ConfirmDialog
        open={confirmOpen}
        title={isActive ? 'Desativar contato?' : 'Reativar contato?'}
        confirmLabel={isActive ? 'Desativar' : 'Reativar'}
        tone={isActive ? 'danger' : 'primary'}
        busy={busy}
        onConfirm={toggleStatus}
        onCancel={() => setConfirmOpen(false)}
      >
        <p>
          {isActive
            ? 'O contato deixará de aparecer nas listas padrão. Nada é excluído e o histórico é preservado.'
            : 'O contato voltará às listas padrão e poderá ser comparado nas regras de duplicidade.'}
        </p>
      </ConfirmDialog>
    </div>
  );
}
