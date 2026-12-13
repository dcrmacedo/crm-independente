import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { listMembersDetail, listPendingInvites, resendInvite, listRoles, type PendingInvite } from '../../lib/crm/users';
import type { MemberDetail } from '../../lib/crm/types';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { EmptyState, ErrorMessage, Loading, PageHeader, Pagination, PAGE_SIZE, SuccessMessage } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';
import { Toolbar } from '../../components/Toolbar';
import { formatDate } from '../../lib/labels';
import { ROLE_LABEL_FALLBACK } from '../../lib/roles';

export function UsersPage() {
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canEdit = can('administration', 'edit');
  const allowed = can('administration', 'view');
  const [members, setMembers] = useState<MemberDetail[]>([]);
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [roles, setRoles] = useState<Record<string, string>>(ROLE_LABEL_FALLBACK);
  const [search, setSearch] = useState('');
  const debounced = useDebouncedValue(search);
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);

  useEffect(() => setPage(1), [debounced, roleFilter, statusFilter]);

  const load = useCallback(async (quiet = false) => {
    if (!supabase || !tenantId || !allowed) return;
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const [m, inv, r] = await Promise.all([
        listMembersDetail(supabase, tenantId),
        listPendingInvites(supabase, tenantId),
        listRoles(supabase),
      ]);
      setMembers(m);
      setInvites(inv);
      setRoles(Object.fromEntries([...r.map((x) => [x.key, x.name] as const), ...Object.entries(ROLE_LABEL_FALLBACK)]));
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [tenantId, allowed]);

  useEffect(() => {
    if (membershipsReady) void load();
  }, [load, membershipsReady]);

  const filtered = useMemo(() => {
    const term = debounced.trim().toLowerCase();
    return members.filter((m) =>
      (!term || m.full_name.toLowerCase().includes(term) || m.email.toLowerCase().includes(term)) &&
      (!roleFilter || m.role_key === roleFilter) &&
      (!statusFilter || m.status === statusFilter),
    );
  }, [members, debounced, roleFilter, statusFilter]);

  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  async function onResend(inv: PendingInvite) {
    if (!supabase || !tenantId) return;
    setError(null);
    setNotice(null);
    setInviteLink(null);
    try {
      const token = await resendInvite(supabase, tenantId, inv.email, inv.role_key);
      setInviteLink(`${window.location.origin}/convite?token=${encodeURIComponent(token)}`);
      setNotice(`Novo convite gerado para ${inv.email}. O link é exibido uma única vez.`);
      await load(true);
    } catch (err) {
      setError(friendlyError(err));
    }
  }

  if (!membershipsReady) return <Loading label="Carregando usuários…" />;
  if (!allowed) {
    return (
      <div className="page">
        <PageHeader title="Usuários" />
        <EmptyState title="Sem permissão">Somente administradores da conta gerenciam usuários.</EmptyState>
      </div>
    );
  }
  if (loading) return <Loading label="Carregando usuários…" />;

  return (
    <div className="page">
      <PageHeader
        title="Usuários"
        description="Pessoas com acesso a esta conta. A identidade é compartilhada entre contas; remover o vínculo não exclui o usuário."
        actions={canEdit ? <Link className="btn btn--ghost" to="/administracao">Convidar usuário</Link> : null}
      />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {notice ? <SuccessMessage>{notice}</SuccessMessage> : null}
      {inviteLink ? (
        <div className="invite-link">
          <label htmlFor="link-reenvio">Link do convite (válido por 7 dias)</label>
          <div className="invite-link__row">
            <input id="link-reenvio" readOnly value={inviteLink} onFocus={(e) => e.currentTarget.select()} />
          </div>
        </div>
      ) : null}

      <Toolbar label="Pesquisar e filtrar usuários">
        <div className="field toolbar__search">
          <label htmlFor="busca-usuarios">Pesquisar por nome ou e-mail</label>
          <input id="busca-usuarios" type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="f-papel">Papel</label>
          <select id="f-papel" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
            <option value="">Todos</option>
            {Object.entries(roles).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-situacao">Situação</label>
          <select id="f-situacao" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">Todas</option>
            <option value="active">Ativo</option>
            <option value="suspended">Suspenso</option>
          </select>
        </div>
      </Toolbar>

      {filtered.length === 0 ? (
        <EmptyState title="Nenhum usuário encontrado">Ajuste a busca ou os filtros.</EmptyState>
      ) : (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Nome</th>
                  <th scope="col">E-mail</th>
                  <th scope="col">Papel</th>
                  <th scope="col">Equipes</th>
                  <th scope="col">Situação</th>
                  <th scope="col">Entrada</th>
                  <th scope="col">Último acesso</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((m) => (
                  <tr key={m.user_id}>
                    <td data-label="Nome"><Link to={`/usuarios/${m.user_id}`}>{m.full_name || 'Sem nome'}</Link></td>
                    <td data-label="E-mail">{m.email}</td>
                    <td data-label="Papel">{roles[m.role_key] ?? m.role_key}</td>
                    <td data-label="Equipes">{m.team_names.length ? m.team_names.join(', ') : '—'}</td>
                    <td data-label="Situação"><StatusBadge status={m.status} /></td>
                    <td data-label="Entrada">{formatDate(m.joined_at)}</td>
                    <td data-label="Último acesso">{m.last_sign_in_at ? formatDate(m.last_sign_in_at) : 'Nunca'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageSize={PAGE_SIZE} total={filtered.length} onPageChange={setPage} />
        </>
      )}

      <section className="card" aria-labelledby="convites-pendentes">
        <h2 id="convites-pendentes">Convites pendentes ({invites.length})</h2>
        {invites.length === 0 ? (
          <p className="muted">Nenhum convite pendente.</p>
        ) : (
          <ul className="list">
            {invites.map((inv) => (
              <li key={inv.id} className="list__item">
                <span>{inv.email}</span>
                <span className="muted"> · {roles[inv.role_key] ?? inv.role_key} · expira em {formatDate(inv.expires_at)}</span>
                {canEdit ? (
                  <button type="button" className="btn btn--ghost btn--small" onClick={() => onResend(inv)}>
                    Reenviar convite
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
