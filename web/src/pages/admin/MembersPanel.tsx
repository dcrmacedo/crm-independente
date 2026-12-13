import { useCallback, useEffect, useState } from 'react';
import { useTenant } from '../../tenant/TenantContext';
import { useAuth } from '../../auth/AuthContext';
import { supabase } from '../../lib/supabase';
import { ErrorMessage, Pagination, PAGE_SIZE, SuccessMessage, EmptyState } from '../../components/States';
import { friendlyError } from '../../lib/errors';
import { formatDate, STATUS_LABELS } from '../../lib/labels';

interface MemberRow {
  user_id: string;
  role_key: string;
  status: string;
  created_at: string;
}

interface RoleRow {
  key: string;
  name: string;
}

export function MembersPanel() {
  const { active, can } = useTenant();
  const { session } = useAuth();
  const tenantId = active?.tenant.id ?? null;
  const canEdit = can('administration', 'edit');
  const canDelete = can('administration', 'delete');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<MemberRow[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async () => {
    if (!supabase || !tenantId) return;
    setLoading(true);
    setError(null);
    const from = (page - 1) * PAGE_SIZE;
    const { data, error: err, count } = await supabase
      .from('memberships')
      .select('user_id, role_key, status, created_at', { count: 'exact' })
      .eq('tenant_id', tenantId)
      .order('created_at', { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (err) {
      setError(friendlyError(err));
      setLoading(false);
      return;
    }
    const members = (data ?? []) as MemberRow[];
    setRows(members);
    setTotal(count ?? 0);
    if (members.length) {
      const { data: profiles } = await supabase
        .from('profiles')
        .select('user_id, full_name')
        .in('user_id', members.map((m) => m.user_id));
      const map: Record<string, string> = {};
      for (const p of (profiles ?? []) as { user_id: string; full_name: string }[]) {
        map[p.user_id] = p.full_name || 'Sem nome';
      }
      setNames(map);
    }
    setLoading(false);
  }, [tenantId, page]);

  useEffect(() => {
    if (!supabase) return;
    supabase.from('roles').select('key, name').order('name').then(({ data }) => setRoles((data ?? []) as RoleRow[]));
  }, []);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  async function changeRole(userId: string, roleKey: string) {
    if (!supabase || !tenantId) return;
    setError(null);
    setNotice(null);
    const { error: err } = await supabase
      .from('memberships')
      .update({ role_key: roleKey })
      .eq('tenant_id', tenantId)
      .eq('user_id', userId);
    if (err) return setError(friendlyError(err));
    setNotice('Papel atualizado.');
    setReloadKey((k) => k + 1);
  }

  async function toggleStatus(userId: string, status: string) {
    if (!supabase || !tenantId) return;
    setError(null);
    setNotice(null);
    const next = status === 'active' ? 'suspended' : 'active';
    const { error: err } = await supabase
      .from('memberships')
      .update({ status: next })
      .eq('tenant_id', tenantId)
      .eq('user_id', userId);
    if (err) return setError(friendlyError(err));
    setNotice(next === 'active' ? 'Acesso reativado.' : 'Acesso suspenso.');
    setReloadKey((k) => k + 1);
  }

  async function remove(userId: string) {
    if (!supabase || !tenantId) return;
    if (!window.confirm('Remover este usuário da empresa? Ele perderá o acesso imediatamente.')) return;
    setError(null);
    setNotice(null);
    const { error: err } = await supabase
      .from('memberships')
      .delete()
      .eq('tenant_id', tenantId)
      .eq('user_id', userId);
    if (err) return setError(friendlyError(err));
    setNotice('Usuário removido da empresa.');
    setReloadKey((k) => k + 1);
  }

  return (
    <section className="card" aria-labelledby="membros-titulo">
      <h2 id="membros-titulo">Usuários da empresa</h2>
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {notice ? <SuccessMessage>{notice}</SuccessMessage> : null}
      {loading ? <p className="muted">Carregando…</p> : null}
      {!loading && rows.length === 0 ? <EmptyState title="Nenhum usuário encontrado." /> : null}
      {rows.length > 0 ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Nome</th>
                <th scope="col">Papel</th>
                <th scope="col">Situação</th>
                <th scope="col">Desde</th>
                {canEdit || canDelete ? <th scope="col"><span className="sr-only">Ações</span></th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => {
                const isSelf = m.user_id === session?.user.id;
                return (
                  <tr key={m.user_id}>
                    <td data-label="Nome">{names[m.user_id] ?? '—'}</td>
                    <td data-label="Papel">
                      {canEdit ? (
                        <>
                          <label className="sr-only" htmlFor={`papel-${m.user_id}`}>Papel de {names[m.user_id] ?? 'usuário'}</label>
                          <select id={`papel-${m.user_id}`} value={m.role_key} onChange={(e) => changeRole(m.user_id, e.target.value)}>
                            {roles.map((r) => (
                              <option key={r.key} value={r.key}>{r.name}</option>
                            ))}
                          </select>
                        </>
                      ) : (
                        roles.find((r) => r.key === m.role_key)?.name ?? m.role_key
                      )}
                    </td>
                    <td data-label="Situação">{STATUS_LABELS[m.status] ?? m.status}</td>
                    <td data-label="Desde">{formatDate(m.created_at)}</td>
                    {canEdit || canDelete ? (
                      <td className="table__actions">
                        {canEdit ? (
                          <button type="button" className="btn btn--ghost btn--small" onClick={() => toggleStatus(m.user_id, m.status)}>
                            {m.status === 'active' ? 'Suspender' : 'Reativar'}
                          </button>
                        ) : null}
                        {canDelete && !isSelf ? (
                          <button type="button" className="btn btn--danger btn--small" onClick={() => remove(m.user_id)}>
                            Remover
                          </button>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {total > PAGE_SIZE ? <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} /> : null}
    </section>
  );
}
