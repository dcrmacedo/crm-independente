import { useEffect, useState, type FormEvent } from 'react';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { formatDate } from '../../lib/labels';
import { listMemberOptions } from '../../lib/crm/users';
import type { MemberOption } from '../../lib/crm/types';
import { downloadCsv, toCsv } from '../../lib/reports/reports';
import {
  AUDIT_ENTITIES, AUDIT_PAGE_SIZE, AuditFilters, AuditRow, auditActionLabel, auditCsvRows, auditFileName,
  defaultAuditFilters, describeFields, exportAudit, listAuditActions, searchAudit,
} from '../../lib/security/audit';
import { EmptyState, ErrorMessage, Loading, PageHeader, Pagination, SuccessMessage } from '../../components/States';

const CSV_COLUMNS = [
  { key: 'data', label: 'Data e hora' },
  { key: 'acao', label: 'Ação' },
  { key: 'codigo', label: 'Código da ação' },
  { key: 'entidade', label: 'Entidade' },
  { key: 'identificador', label: 'Identificador' },
  { key: 'responsavel', label: 'Responsável' },
  { key: 'detalhes', label: 'Campos e contagens' },
];

export function AuditPage() {
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  // A app só renderiza as páginas com Supabase configurado (ConfigMissing caso contrário).
  const db = supabase as NonNullable<typeof supabase>;
  const isAdmin = can('administration', 'admin');

  const [filters, setFilters] = useState<AuditFilters>(() => defaultAuditFilters());
  const [applied, setApplied] = useState<AuditFilters>(() => defaultAuditFilters());
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [total, setTotal] = useState(0);
  const [actions, setActions] = useState<string[]>([]);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!tenantId || !membershipsReady || !isAdmin) return;
    let cancelled = false;
    Promise.all([listAuditActions(db, tenantId), listMemberOptions(db, tenantId)])
      .then(([a, m]) => {
        if (cancelled) return;
        setActions(a);
        setMembers(m);
      })
      .catch((err) => { if (!cancelled) setError(friendlyError(err)); });
    return () => { cancelled = true; };
  }, [tenantId, membershipsReady, isAdmin]);

  useEffect(() => {
    if (!tenantId || !membershipsReady || !isAdmin) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    searchAudit(db, tenantId, applied, page)
      .then((res) => {
        if (cancelled) return;
        setRows(res.rows);
        setTotal(res.total);
      })
      .catch((err) => { if (!cancelled) setError(friendlyError(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [tenantId, membershipsReady, isAdmin, applied, page]);

  if (!membershipsReady) return <Loading />;
  if (!isAdmin) {
    return (
      <>
        <PageHeader title="Auditoria" />
        <EmptyState title="Sem permissão">A trilha de auditoria é restrita ao administrador da conta.</EmptyState>
      </>
    );
  }

  function apply(e?: FormEvent) {
    e?.preventDefault();
    setNotice(null);
    setPage(1);
    setApplied({ ...filters });
  }

  async function onExport() {
    if (!tenantId) return;
    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      // A exportação grava na auditoria (tipo e quantidade) antes do download.
      const result = await exportAudit(db, tenantId, applied);
      downloadCsv(auditFileName(applied), toCsv(CSV_COLUMNS, auditCsvRows(result.rows)));
      setNotice(
        result.truncated
          ? `Exportadas ${result.rows.length} linhas (limite da exportação). Refine o período para obter o restante.`
          : `Exportadas ${result.rows.length} linha(s).`,
      );
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Auditoria"
        description="Trilha de alterações da conta. Mostra ações, campos alterados e contagens, nunca valores anteriores ou novos."
        actions={
          <button type="button" className="btn" onClick={onExport} disabled={exporting || loading || total === 0}>
            {exporting ? 'Exportando…' : 'Exportar CSV'}
          </button>
        }
      />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {notice ? <SuccessMessage>{notice}</SuccessMessage> : null}

      <form className="toolbar" role="search" aria-label="Filtros da auditoria" onSubmit={apply}>
        <div className="field">
          <label htmlFor="aud-de">De</label>
          <input id="aud-de" type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="aud-ate">Até</label>
          <input id="aud-ate" type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="aud-acao">Ação</label>
          <select id="aud-acao" value={filters.action} onChange={(e) => setFilters({ ...filters, action: e.target.value })}>
            <option value="">Todas</option>
            {actions.map((a) => <option key={a} value={a}>{auditActionLabel(a)}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="aud-entidade">Entidade</label>
          <select id="aud-entidade" value={filters.entity} onChange={(e) => setFilters({ ...filters, entity: e.target.value })}>
            <option value="">Todas</option>
            {AUDIT_ENTITIES.map((en) => <option key={en.value} value={en.value}>{en.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="aud-resp">Responsável</label>
          <select id="aud-resp" value={filters.actor} onChange={(e) => setFilters({ ...filters, actor: e.target.value })}>
            <option value="">Todos</option>
            {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.full_name}</option>)}
          </select>
        </div>
        <div className="field">
          <button type="submit" className="btn">Aplicar filtros</button>
        </div>
      </form>

      {loading ? <Loading label="Carregando auditoria…" /> : null}
      {!loading && rows.length === 0 ? (
        <EmptyState title="Nenhum evento neste filtro">Ajuste o período ou os filtros.</EmptyState>
      ) : null}
      {!loading && rows.length > 0 ? (
        <>
          <div className="table-wrap">
            <table className="table">
              <caption className="sr-only">Eventos de auditoria, página {page}</caption>
              <thead>
                <tr>
                  <th scope="col">Data e hora</th>
                  <th scope="col">Ação</th>
                  <th scope="col">Entidade</th>
                  <th scope="col">Responsável</th>
                  <th scope="col">Campos e contagens</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{formatDate(r.created_at)}</td>
                    <td>
                      {auditActionLabel(r.action)}
                      <div className="muted small"><code>{r.action}</code></div>
                    </td>
                    <td>{AUDIT_ENTITIES.find((e) => e.value === r.entity)?.label ?? r.entity}</td>
                    <td>{r.actor_name ?? 'Sistema'}</td>
                    <td>{describeFields(r.metadata) || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageSize={AUDIT_PAGE_SIZE} total={total} onPageChange={setPage} />
        </>
      ) : null}
    </>
  );
}
