import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import {
  boardOpportunities, companyNamesById, moveOpportunity, type Opportunity, type Stage,
} from '../../lib/crm/funnel';
import { columnTotals, canMoveTo, formatBrl, groupByStage, weightedValue } from '../../lib/crm/funnelMath';
import { listMemberOptions } from '../../lib/crm/users';
import type { MemberOption } from '../../lib/crm/types';
import { formatDate } from '../../lib/labels';
import { EmptyState, ErrorMessage, Loading, PageHeader } from '../../components/States';
import { PipelineSelect, useFunnel } from './shared';

export function FunnelBoardPage() {
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canView = can('pipeline', 'view');
  const canMove = can('pipeline', 'edit');
  const funnel = useFunnel(tenantId, canView && membershipsReady);
  const [opps, setOpps] = useState<Opportunity[]>([]);
  const [companies, setCompanies] = useState<Record<string, string>>({});
  const [owners, setOwners] = useState<MemberOption[]>([]);
  const [ownerId, setOwnerId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!supabase || !tenantId || !funnel.selectedId) return;
    setError(null);
    try {
      const rows = await boardOpportunities(supabase, tenantId, funnel.selectedId, ownerId);
      setOpps(rows);
      setCompanies(await companyNamesById(supabase, rows.map((o) => o.company_id ?? '')));
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [tenantId, funnel.selectedId, ownerId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!supabase || !tenantId) return;
    listMemberOptions(supabase, tenantId).then(setOwners).catch(() => undefined);
  }, [tenantId]);

  const columns = useMemo(() => groupByStage(opps, funnel.stages as Stage[]), [opps, funnel.stages]);

  /** Move com atualização otimista; em falha, recarrega do banco e mostra o erro. */
  async function move(id: string, stageId: string) {
    if (!supabase) return;
    const target = funnel.stages.find((s) => s.id === stageId);
    const current = opps.find((o) => o.id === id);
    if (!current || current.stage_id === stageId || !canMoveTo(target)) return;
    setError(null);
    setOpps((list) => list.map((o) => (o.id === id ? { ...o, stage_id: stageId } : o)));
    try {
      await moveOpportunity(supabase, id, stageId);
    } catch (err) {
      setError(friendlyError(err));
      await load();
    }
  }

  function onDragStart(e: DragEvent, id: string) {
    if (!canMove) return;
    e.dataTransfer.setData('text/plain', id);
    e.dataTransfer.effectAllowed = 'move';
    setDragId(id);
  }

  function onDrop(e: DragEvent, stageId: string) {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain') || dragId;
    setOverStage(null);
    setDragId(null);
    if (id) void move(id, stageId);
  }

  if (!membershipsReady || funnel.loading) return <Loading />;
  if (!canView) {
    return (
      <div className="page">
        <PageHeader title="Funil de vendas" />
        <EmptyState title="Sem permissão">Você não tem acesso ao funil desta conta.</EmptyState>
      </div>
    );
  }

  const selected = funnel.selected;

  return (
    <div className="page page--wide">
      <PageHeader
        title="Funil de vendas"
        description={selected ? `Arraste as oportunidades entre as etapas do funil "${selected.name}".` : undefined}
        actions={
          <>
            <Link className="btn btn--ghost" to="/crm/oportunidades">Lista</Link>
            {can('pipeline', 'create') ? <Link className="btn btn--primary" to="/crm/oportunidades/novo">Nova oportunidade</Link> : null}
            {can('settings', 'configure') ? <Link className="btn btn--ghost" to="/crm/funis">Configurar funis</Link> : null}
          </>
        }
      />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {funnel.error ? <ErrorMessage>{funnel.error}</ErrorMessage> : null}

      {!selected ? (
        <EmptyState title="Nenhum funil ativo">
          {can('settings', 'configure') ? <>Crie um funil em <Link to="/crm/funis">Configurar funis</Link>.</> : 'Peça a um administrador para configurar um funil.'}
        </EmptyState>
      ) : (
        <>
          <div className="toolbar">
            <PipelineSelect pipelines={funnel.pipelines} value={selected.id} onChange={funnel.setPipeline} />
            <div className="field">
              <label htmlFor="board-responsavel">Responsável</label>
              <select id="board-responsavel" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
                <option value="">Todos</option>
                {owners.map((o) => <option key={o.user_id} value={o.user_id}>{o.full_name || 'Membro sem nome'}</option>)}
              </select>
            </div>
            {!canMove ? <p className="muted toolbar__hint">Você pode visualizar o funil. Mudanças de etapa exigem permissão de edição.</p> : null}
          </div>

          {loading ? <Loading label="Carregando oportunidades…" /> : null}

          {!loading && funnel.stages.filter((s) => s.status === 'active').length === 0 ? (
            <EmptyState title="Este funil não tem etapas ativas" />
          ) : null}

          {!loading && funnel.stages.some((s) => s.status === 'active') ? (
            <div className="board" role="region" aria-label="Quadro de oportunidades, role para os lados para ver todas as etapas">
              {funnel.stages.filter((s) => s.status === 'active').map((stage) => {
                const items = columns.get(stage.id) ?? [];
                const t = columnTotals(items);
                const over = overStage === stage.id;
                return (
                  <section
                    key={stage.id}
                    className={`board__col${over ? ' board__col--over' : ''}`}
                    aria-labelledby={`col-${stage.id}`}
                    onDragOver={(e) => {
                      if (!canMove || !dragId) return;
                      e.preventDefault();
                      setOverStage(stage.id);
                    }}
                    onDragLeave={() => setOverStage((s) => (s === stage.id ? null : s))}
                    onDrop={(e) => canMove && onDrop(e, stage.id)}
                  >
                    <header className="board__head">
                      <h2 id={`col-${stage.id}`}>{stage.name}</h2>
                      <span className="muted">{stage.probability}%</span>
                    </header>
                    <p className="board__totals muted">
                      {t.count} · {formatBrl(t.total)} · ponderado {formatBrl(t.weighted)}
                    </p>
                    <ul className="board__list">
                      {items.map((o) => (
                        <li
                          key={o.id}
                          className={`card-opp${dragId === o.id ? ' card-opp--dragging' : ''}`}
                          draggable={canMove}
                          onDragStart={(e) => onDragStart(e, o.id)}
                          onDragEnd={() => { setDragId(null); setOverStage(null); }}
                        >
                          <Link to={`/crm/oportunidades/${o.id}`} className="card-opp__title">{o.title}</Link>
                          <div className="muted card-opp__meta">{o.company_id ? (companies[o.company_id] ?? 'Sem acesso') : 'Sem empresa'}</div>
                          <div className="card-opp__row">
                            <strong>{formatBrl(o.value)}</strong>
                            <span className="muted">{o.probability}%</span>
                          </div>
                          <div className="muted card-opp__meta">
                            {o.expected_close ? `Previsão: ${formatDate(o.expected_close)}` : 'Sem previsão'}
                            {' · '}ponderado {formatBrl(weightedValue(o.value, o.probability))}
                          </div>
                          {canMove ? (
                            <label className="card-opp__move">
                              <span className="sr-only">Mover "{o.title}" para outra etapa</span>
                              <select value={o.stage_id} onChange={(e) => void move(o.id, e.target.value)}>
                                {funnel.stages.filter((s) => s.status === 'active').map((s) => (
                                  <option key={s.id} value={s.id}>{s.name}</option>
                                ))}
                              </select>
                            </label>
                          ) : null}
                        </li>
                      ))}
                      {items.length === 0 ? <li className="board__empty muted">Nenhuma oportunidade</li> : null}
                    </ul>
                  </section>
                );
              })}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
