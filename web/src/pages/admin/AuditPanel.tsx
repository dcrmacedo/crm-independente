import { useCallback, useEffect, useState } from 'react';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { ErrorMessage, EmptyState, Pagination, PAGE_SIZE } from '../../components/States';
import { friendlyError } from '../../lib/errors';
import { formatDate } from '../../lib/labels';

interface AuditRow {
  id: number;
  action: string;
  entity: string;
  entity_id: string | null;
  actor_id: string | null;
  created_at: string;
}

export function AuditPanel() {
  const { active } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!supabase || !tenantId) return;
    setLoading(true);
    setError(null);
    const from = (page - 1) * PAGE_SIZE;
    const { data, error: err, count } = await supabase
      .from('audit_logs')
      .select('id, action, entity, entity_id, actor_id, created_at', { count: 'exact' })
      .eq('tenant_id', tenantId)
      .order('created_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (err) setError(friendlyError(err));
    else {
      setRows((data ?? []) as AuditRow[]);
      setTotal(count ?? 0);
    }
    setLoading(false);
  }, [tenantId, page]);

  useEffect(() => { void load(); }, [load]);

  return (
    <section className="card" aria-labelledby="auditoria-titulo">
      <h2 id="auditoria-titulo">Auditoria</h2>
      <p className="muted">Registro somente leitura de alterações importantes na empresa.</p>
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {loading ? <p className="muted">Carregando…</p> : null}
      {!loading && rows.length === 0 && !error ? <EmptyState title="Nenhum registro de auditoria." /> : null}
      {rows.length > 0 ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Quando</th>
                <th scope="col">Ação</th>
                <th scope="col">Entidade</th>
                <th scope="col">Ator</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td data-label="Quando">{formatDate(r.created_at)}</td>
                  <td data-label="Ação"><code>{r.action}</code></td>
                  <td data-label="Entidade">{r.entity}{r.entity_id ? <span className="muted"> · {r.entity_id.slice(0, 8)}</span> : null}</td>
                  <td data-label="Ator">{r.actor_id ? r.actor_id.slice(0, 8) : 'sistema'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {total > PAGE_SIZE ? <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} /> : null}
    </section>
  );
}
