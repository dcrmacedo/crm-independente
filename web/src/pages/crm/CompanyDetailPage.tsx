import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { getCompany, setCompanyStatus, countCompanyContacts } from '../../lib/crm/companies';
import { listContactsOfCompany, type ContactListRow } from '../../lib/crm/contacts';
import { listEntityHistory, actionLabel, fieldsLabel } from '../../lib/crm/audit';
import { listMemberOptions } from '../../lib/crm/users';
import type { AuditEntry, Company, MemberOption } from '../../lib/crm/types';
import { formatCnpj } from '../../lib/crm/validators';
import { formatDate } from '../../lib/labels';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState, ErrorMessage, Loading, PageHeader, SuccessMessage } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';

export function CompanyDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const [company, setCompany] = useState<Company | null>(null);
  const [contacts, setContacts] = useState<ContactListRow[]>([]);
  const [history, setHistory] = useState<AuditEntry[]>([]);
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    (location.state as { notice?: string } | null)?.notice ?? null,
  );
  const [confirm, setConfirm] = useState<{ linked: number } | null>(null);
  const [busy, setBusy] = useState(false);

  // quiet: recarga após ação, sem desmontar a página.
  const load = useCallback(async (quiet = false) => {
    if (!supabase || !tenantId) return;
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const c = await getCompany(supabase, id);
      setCompany(c);
      if (!c) return;
      const [cs, h, o] = await Promise.all([
        listContactsOfCompany(supabase, tenantId, id),
        listEntityHistory(supabase, tenantId, 'companies', id),
        listMemberOptions(supabase, tenantId).catch(() => [] as MemberOption[]),
      ]);
      setContacts(cs);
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

  if (!membershipsReady || loading) return <Loading label="Carregando empresa…" />;
  if (!company) {
    return (
      <div className="page">
        <PageHeader title="Empresa" />
        <EmptyState title="Empresa não encontrada">Ela pode não existir nesta conta ou você não tem acesso a ela.</EmptyState>
        <p><Link to="/crm/empresas">Voltar para empresas</Link></p>
      </div>
    );
  }

  const ownerName = owners.find((o) => o.user_id === company.owner_user_id)?.full_name;
  const canEdit = can('companies', 'edit');
  const canStatus = can('companies', 'delete');
  const isActive = company.status === 'active';

  async function toggleStatus() {
    if (!supabase || !company) return;
    setBusy(true);
    setError(null);
    try {
      await setCompanyStatus(supabase, company.id, isActive ? 'inactive' : 'active');
      setConfirm(null);
      setNotice(isActive ? 'Empresa desativada. Os dados e o histórico foram preservados.' : 'Empresa reativada.');
      await load(true);
    } catch (err) {
      setError(friendlyError(err));
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  }

  async function openDeactivate() {
    if (!supabase || !company) return;
    try {
      const linked = await countCompanyContacts(supabase, company.id);
      setConfirm({ linked });
    } catch (err) {
      setError(friendlyError(err));
    }
  }

  return (
    <div className="page">
      <PageHeader
        title={company.trade_name}
        description={company.legal_name}
        actions={
          <>
            {canEdit ? <Link className="btn btn--ghost" to={`/crm/empresas/${company.id}/editar`}>Editar</Link> : null}
            {canStatus ? (
              <button type="button" className={`btn ${isActive ? 'btn--danger' : 'btn--primary'}`} onClick={openDeactivate}>
                {isActive ? 'Desativar' : 'Reativar'}
              </button>
            ) : null}
          </>
        }
      />
      {notice ? <SuccessMessage>{notice}</SuccessMessage> : null}
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}

      <section className="card" aria-labelledby="dados-empresa">
        <h2 id="dados-empresa">Dados da empresa</h2>
        <dl className="detail-list">
          <dt>Situação</dt><dd><StatusBadge status={company.status} /></dd>
          <dt>CNPJ</dt><dd>{company.cnpj ? formatCnpj(company.cnpj) : '—'}</dd>
          <dt>Inscrição estadual</dt><dd>{company.state_registration ?? '—'}</dd>
          <dt>E-mail</dt><dd>{company.email ?? '—'}</dd>
          <dt>Telefone</dt><dd>{company.phone ?? '—'}</dd>
          <dt>Site</dt><dd>{company.website ? <a href={company.website} target="_blank" rel="noreferrer">{company.website}</a> : '—'}</dd>
          <dt>Endereço</dt>
          <dd>
            {[company.address_street, company.address_number, company.address_complement, company.address_district,
              company.address_city, company.address_state, company.address_zip].filter(Boolean).join(', ') || '—'}
          </dd>
          <dt>Responsável</dt><dd>{ownerName || '—'}</dd>
          <dt>Cadastrada em</dt><dd>{formatDate(company.created_at)}</dd>
          <dt>Atualizada em</dt><dd>{formatDate(company.updated_at)}</dd>
        </dl>
        {company.notes ? <p className="notes">{company.notes}</p> : null}
      </section>

      <section className="card" aria-labelledby="contatos-empresa">
        <div className="section-head">
          <h2 id="contatos-empresa">Contatos vinculados ({contacts.length})</h2>
          {can('contacts', 'create') ? <Link className="btn btn--ghost btn--small" to={`/crm/contatos/novo?empresa=${company.id}`}>Novo contato</Link> : null}
        </div>
        {contacts.length === 0 ? (
          <p className="muted">Nenhum contato visível vinculado a esta empresa.</p>
        ) : (
          <ul className="list">
            {contacts.map((c) => (
              <li key={c.id} className="list__item">
                <Link to={`/crm/contatos/${c.id}`}>{[c.first_name, c.last_name].filter(Boolean).join(' ')}</Link>
                {c.job_title ? <span className="muted"> · {c.job_title}</span> : null}
                {' '}<StatusBadge status={c.status} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card" aria-labelledby="historico-empresa">
        <h2 id="historico-empresa">Histórico</h2>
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
        open={confirm !== null}
        title={isActive ? 'Desativar empresa?' : 'Reativar empresa?'}
        confirmLabel={isActive ? 'Desativar' : 'Reativar'}
        tone={isActive ? 'danger' : 'primary'}
        busy={busy}
        onConfirm={toggleStatus}
        onCancel={() => setConfirm(null)}
      >
        {isActive ? (
          <p>
            A empresa deixará de aparecer nas listas padrão e não receberá novos vínculos.
            {confirm && confirm.linked > 0 ? ` Os ${confirm.linked} contato(s) vinculado(s) serão mantidos.` : ''}
            {' '}Nada é excluído e o histórico é preservado.
          </p>
        ) : (
          <p>A empresa voltará a ficar disponível para novos vínculos.</p>
        )}
      </ConfirmDialog>
    </div>
  );
}
