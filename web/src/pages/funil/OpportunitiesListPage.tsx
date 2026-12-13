import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { listOpportunities, OPP_SOURCES, OPP_SORTS, companyNamesById, type Opportunity, type OppSort } from '../../lib/crm/funnel';
import { listActiveCompanyOptions } from '../../lib/crm/companies';
import { listMemberOptions } from '../../lib/crm/users';
import type { MemberOption } from '../../lib/crm/types';
import { formatBrl } from '../../lib/crm/funnelMath';
import { formatDate } from '../../lib/labels';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { EmptyState, ErrorMessage, Loading, PageHeader, Pagination, PAGE_SIZE } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';
import { SortControl, Toolbar } from '../../components/Toolbar';
import { PipelineSelect, useFunnel } from './shared';

export function OpportunitiesListPage() {
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canView = can('pipeline', 'view');
  const funnel = useFunnel(tenantId, canView && membershipsReady);
  const [search, setSearch] = useState('');
  const debounced = useDebouncedValue(search);
  const [stageId, setStageId] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [outcome, setOutcome] = useState<'' | 'open' | 'won' | 'lost'>('');
  const [status, setStatus] = useState<'' | 'active' | 'inactive'>('');
  const [companyId, setCompanyId] = useState('');
  const [source, setSource] = useState('');
  const [closeFrom, setCloseFrom] = useState('');
  const [closeTo, setCloseTo] = useState('');
  const [sort, setSort] = useState<OppSort>('updated_at');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Opportunity[]>([]);
  const [total, setTotal] = useState(0);
  const [companyNames, setCompanyNames] = useState<Record<string, string>>({});
  const [companies, setCompanies] = useState<{ id: string; trade_name: string }[]>([]);
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedId = funnel.selectedId;
  useEffect(() => setPage(1), [debounced, stageId, ownerId, outcome, status, companyId, source, closeFrom, closeTo, sort, dir, selectedId]);
  useEffect(() => setStageId(''), [selectedId]);

  useEffect(() => {
    if (!supabase || !tenantId) return;
    listActiveCompanyOptions(supabase, tenantId).then(setCompanies).catch(() => undefined);
    listMemberOptions(supabase, tenantId).then(setOwners).catch(() => undefined);
  }, [tenantId]);

  useEffect(() => {
    if (!supabase || !tenantId || !selectedId || !canView) return;
    let alive = true;
    setLoading(true);
    setError(null);
    listOpportunities(supabase, {
      tenantId, pipelineId: selectedId, search: debounced, stageId, ownerId, outcome, status, companyId, source,
      closeFrom, closeTo, sort, dir, page, pageSize: PAGE_SIZE,
    })
      .then(async (res) => {
        if (!alive) return;
        setRows(res.rows);
        setTotal(res.total);
        setCompanyNames(await companyNamesById(supabase!, res.rows.map((r) => r.company_id ?? '')));
      })
      .catch((err) => alive && setError(friendlyError(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [tenantId, selectedId, canView, debounced, stageId, ownerId, outcome, status, companyId, source, closeFrom, closeTo, sort, dir, page]);

  if (!membershipsReady || funnel.loading) return <Loading />;
  if (!canView) {
    return (
      <div className="page">
        <PageHeader title="Oportunidades" />
        <EmptyState title="Sem permissão">Você não tem acesso às oportunidades desta conta.</EmptyState>
      </div>
    );
  }

  const stageName = (id: string) => funnel.stages.find((s) => s.id === id)?.name ?? '—';
  const anyFilter = debounced || stageId || ownerId || outcome || status || companyId || source || closeFrom || closeTo;

  return (
    <div className="page">
      <PageHeader
        title="Oportunidades"
        description="Lista completa do funil, com busca, filtros e ordenação."
        actions={
          <>
            <Link className="btn btn--ghost" to="/crm/funil">Quadro (Kanban)</Link>
            {can('pipeline', 'create') ? <Link className="btn btn--primary" to="/crm/oportunidades/novo">Nova oportunidade</Link> : null}
          </>
        }
      />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {funnel.error ? <ErrorMessage>{funnel.error}</ErrorMessage> : null}

      {!selectedId ? (
        <EmptyState title="Nenhum funil ativo">Peça a um administrador para configurar um funil.</EmptyState>
      ) : (
        <>
          <Toolbar label="Pesquisar e filtrar oportunidades">
            <PipelineSelect pipelines={funnel.pipelines} value={selectedId} onChange={funnel.setPipeline} />
            <div className="field toolbar__search">
              <label htmlFor="busca-opp">Pesquisar por título</label>
              <input id="busca-opp" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Ex.: Renovação anual" />
            </div>
            <div className="field">
              <label htmlFor="f-etapa">Etapa</label>
              <select id="f-etapa" value={stageId} onChange={(e) => setStageId(e.target.value)}>
                <option value="">Todas</option>
                {funnel.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="f-situacao-opp">Resultado</label>
              <select id="f-situacao-opp" value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}>
                <option value="">Todos</option>
                <option value="open">Em aberto</option>
                <option value="won">Ganhas</option>
                <option value="lost">Perdidas</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="f-ativo-opp">Cadastro</label>
              <select id="f-ativo-opp" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                <option value="">Todos</option>
                <option value="active">Ativas</option>
                <option value="inactive">Desativadas</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="f-resp-opp">Responsável</label>
              <select id="f-resp-opp" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
                <option value="">Todos</option>
                {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Membro sem nome'}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="f-empresa-opp">Empresa</label>
              <select id="f-empresa-opp" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
                <option value="">Todas</option>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.trade_name}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="f-origem-opp">Origem</label>
              <select id="f-origem-opp" value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="">Todas</option>
                {OPP_SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="f-prev-de">Previsão de/até</label>
              <div className="field-pair">
                <input id="f-prev-de" type="date" value={closeFrom} onChange={(e) => setCloseFrom(e.target.value)} aria-label="Previsão a partir de" />
                <input type="date" value={closeTo} onChange={(e) => setCloseTo(e.target.value)} aria-label="Previsão até" />
              </div>
            </div>
            <SortControl sort={sort} dir={dir} options={OPP_SORTS} onSort={(s, d) => { setSort(s as OppSort); setDir(d); }} />
          </Toolbar>

          {loading ? <Loading label="Carregando oportunidades…" /> : null}

          {!loading && !error && rows.length === 0 ? (
            <EmptyState title="Nenhuma oportunidade encontrada">
              {anyFilter ? 'Ajuste a busca ou os filtros.' : 'Crie a primeira oportunidade deste funil.'}
            </EmptyState>
          ) : null}

          {rows.length > 0 ? (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">Título</th>
                      <th scope="col">Empresa</th>
                      <th scope="col">Etapa</th>
                      <th scope="col">Valor</th>
                      <th scope="col">Prob.</th>
                      <th scope="col">Previsão</th>
                      <th scope="col">Resultado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((o) => (
                      <tr key={o.id}>
                        <td data-label="Título"><Link to={`/crm/oportunidades/${o.id}`}>{o.title}</Link>{o.status === 'inactive' ? <> <StatusBadge status="inactive" /></> : null}</td>
                        <td data-label="Empresa">{o.company_id ? (companyNames[o.company_id] ?? 'Sem acesso') : '—'}</td>
                        <td data-label="Etapa">{stageName(o.stage_id)}</td>
                        <td data-label="Valor">{formatBrl(o.value)}</td>
                        <td data-label="Prob.">{o.probability}%</td>
                        <td data-label="Previsão">{o.expected_close ? formatDate(o.expected_close) : '—'}</td>
                        <td data-label="Resultado"><StatusBadge status={o.outcome} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
