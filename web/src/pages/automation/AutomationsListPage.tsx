import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { formatDate } from '../../lib/labels';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { EmptyState, ErrorMessage, Loading, PageHeader, Pagination, PAGE_SIZE } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';
import { SortControl, Toolbar } from '../../components/Toolbar';
import { FLOW_SORTS, FLOW_STATUSES, flowStatusLabel, listFlows, triggerLabel, TRIGGERS, type Flow, type FlowSort } from '../../lib/automation/flows';

export function AutomationsListPage() {
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canView = can('automation', 'view');
  const canConfigure = can('automation', 'configure');
  const [search, setSearch] = useState('');
  const debounced = useDebouncedValue(search);
  const [flowStatus, setFlowStatus] = useState<'' | 'rascunho' | 'ativo' | 'pausado'>('');
  const [trigger, setTrigger] = useState('');
  const [sort, setSort] = useState<FlowSort>('updated_at');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Flow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setPage(1), [debounced, flowStatus, trigger, sort, dir]);

  useEffect(() => {
    if (!supabase || !tenantId || !canView) return;
    let alive = true;
    setLoading(true);
    setError(null);
    listFlows(supabase, { tenantId, search: debounced, flowStatus, trigger, sort, dir, page, pageSize: PAGE_SIZE })
      .then((res) => alive && (setRows(res.rows), setTotal(res.total)))
      .catch((err) => alive && setError(friendlyError(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [tenantId, canView, debounced, flowStatus, trigger, sort, dir, page]);

  if (!membershipsReady) return <Loading />;
  if (!canView) {
    return (
      <div className="page">
        <PageHeader title="Automações" />
        <EmptyState title="Sem permissão">Você não tem acesso às automações desta conta.</EmptyState>
      </div>
    );
  }

  const anyFilter = debounced || flowStatus || trigger;

  return (
    <div className="page">
      <PageHeader
        title="Automações"
        description="Regras que agem sozinhas quando algo acontece: gatilho, condições e ações. Fluxos novos começam em rascunho."
        actions={canConfigure ? <Link className="btn btn--primary" to="/crm/automacoes/novo">Nova automação</Link> : null}
      />
      <Toolbar label="Pesquisar e filtrar automações">
        <div className="field toolbar__search">
          <label htmlFor="busca-fluxos">Pesquisar por nome</label>
          <input id="busca-fluxos" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Ex.: proposta" />
        </div>
        <div className="field">
          <label htmlFor="f-status-fluxo">Situação</label>
          <select id="f-status-fluxo" value={flowStatus} onChange={(e) => setFlowStatus(e.target.value as typeof flowStatus)}>
            <option value="">Todas</option>
            {FLOW_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="f-gatilho">Gatilho</label>
          <select id="f-gatilho" value={trigger} onChange={(e) => setTrigger(e.target.value)}>
            <option value="">Todos</option>
            {TRIGGERS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </div>
        <SortControl sort={sort} dir={dir} options={FLOW_SORTS} onSort={(s, d) => { setSort(s as FlowSort); setDir(d); }} />
      </Toolbar>

      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {loading ? <Loading label="Carregando automações…" /> : null}
      {!loading && !error && rows.length === 0 ? (
        <EmptyState title="Nenhuma automação encontrada">
          {anyFilter ? 'Ajuste a busca ou os filtros.' : 'Crie uma automação para, por exemplo, criar uma tarefa quando um negócio mudar de etapa.'}
        </EmptyState>
      ) : null}

      {rows.length > 0 ? (
        <>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Nome</th>
                  <th scope="col">Gatilho</th>
                  <th scope="col">Situação</th>
                  <th scope="col">Versão</th>
                  <th scope="col">Atualizada</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((f) => (
                  <tr key={f.id}>
                    <td data-label="Nome"><Link to={`/crm/automacoes/${f.id}`}>{f.name}</Link>{f.status === 'inactive' ? <> <StatusBadge status="inactive" /></> : null}</td>
                    <td data-label="Gatilho">{triggerLabel(f.trigger_type)}</td>
                    <td data-label="Situação"><span className={`badge badge--${f.flow_status === 'ativo' ? 'resolvido' : f.flow_status === 'pausado' ? 'em_andamento' : 'fechado'}`}>{flowStatusLabel(f.flow_status)}</span></td>
                    <td data-label="Versão">v{f.version}</td>
                    <td data-label="Atualizada">{formatDate(f.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
        </>
      ) : null}
    </div>
  );
}
