import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { formatDate } from '../../lib/labels';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState, ErrorMessage, Loading, PageHeader } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';
import {
  ACTION_TYPES, duplicateFlow, ExecutionRow, FIELD_LABELS, flowStatusLabel, getFlow, listExecutions, parseSimulationPayload,
  setFlowActive, setFlowStatus, simulateFlow, triggerLabel, type Flow, type SimulationResult,
} from '../../lib/automation/flows';

export function AutomationDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const notice = (location.state as { notice?: string } | null)?.notice ?? null;
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canView = can('automation', 'view');
  const canConfigure = can('automation', 'configure');
  const [flow, setFlow] = useState<Flow | null>(null);
  const [executions, setExecutions] = useState<ExecutionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<null | 'deactivate' | 'activate'>(null);
  const [sample, setSample] = useState('{}');
  const [simError, setSimError] = useState<string | null>(null);
  const [simResult, setSimResult] = useState<SimulationResult | null>(null);
  const [simBusy, setSimBusy] = useState(false);

  const load = useCallback(async () => {
    if (!supabase || !canView) return;
    try {
      const [f, ex] = await Promise.all([getFlow(supabase, id), listExecutions(supabase, id)]);
      setFlow(f);
      setExecutions(ex);
      setError(null);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [id, canView]);

  useEffect(() => {
    if (!membershipsReady || !tenantId) return;
    setLoading(true);
    void load();
  }, [membershipsReady, tenantId, load]);

  if (!membershipsReady) return <Loading />;
  if (!canView) {
    return (
      <div className="page">
        <PageHeader title="Automação" />
        <EmptyState title="Sem permissão">Você não tem acesso às automações desta conta.</EmptyState>
      </div>
    );
  }
  if (loading) return <Loading />;
  if (!flow) {
    return (
      <div className="page">
        <PageHeader title="Automação" />
        <EmptyState title="Automação não encontrada">Ela pode não existir nesta conta.</EmptyState>
        <p><Link to="/crm/automacoes">Voltar para automações</Link></p>
      </div>
    );
  }

  async function run(fn: () => Promise<void>) {
    if (!supabase) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  async function onSimulate() {
    if (!supabase) return;
    const parsed = parseSimulationPayload(sample);
    if (!parsed.ok) return setSimError(parsed.error);
    setSimError(null);
    setSimBusy(true);
    try {
      setSimResult(await simulateFlow(supabase, id, parsed.value));
    } catch (err) {
      setSimError(friendlyError(err));
    } finally {
      setSimBusy(false);
    }
  }

  async function onDuplicate() {
    if (!supabase) return;
    setBusy(true);
    try {
      const newId = await duplicateFlow(supabase, id);
      navigate(`/crm/automacoes/${newId}`, { state: { notice: 'Cópia criada em rascunho.' } });
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  const isActive = flow.flow_status === 'ativo';
  const isInactive = flow.status === 'inactive';
  const typeLabel = (t: string) => ACTION_TYPES.find((a) => a.value === t)?.label ?? t;

  return (
    <div className="page">
      <PageHeader
        title={flow.name}
        description={flow.description ?? undefined}
        actions={
          <div className="form-actions">
            <Link className="btn btn--ghost" to="/crm/automacoes">Voltar</Link>
            {canConfigure && !isInactive ? <Link className="btn btn--ghost" to={`/crm/automacoes/${id}/editar`}>Editar</Link> : null}
            {canConfigure && !isInactive ? <button type="button" className="btn btn--ghost" disabled={busy} onClick={onDuplicate}>Duplicar</button> : null}
          </div>
        }
      />

      {notice ? <p className="notice" role="status">{notice}</p> : null}
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}

      <section className="card detail-grid" aria-label="Resumo">
        <div><strong>Situação</strong><div><span className={`badge badge--${isActive ? 'resolvido' : flow.flow_status === 'pausado' ? 'em_andamento' : 'fechado'}`}>{flowStatusLabel(flow.flow_status)}</span> {isInactive ? <StatusBadge status="inactive" /> : null}</div></div>
        <div><strong>Gatilho</strong><div>{triggerLabel(flow.trigger_type)}</div></div>
        <div><strong>Versão</strong><div>v{flow.version}</div></div>
        <div><strong>Atualizada</strong><div>{formatDate(flow.updated_at)}</div></div>
        <div className="form-grid__full">
          <strong>Condições</strong>
          {flow.conditions.length === 0 ? <div className="muted">Nenhuma: vale para todo evento do gatilho.</div> : (
            <ul>{flow.conditions.map((c, i) => <li key={i}>{FIELD_LABELS[c.field] ?? c.field} {c.op} {c.op === 'empty' || c.op === 'filled' ? '' : `“${c.value}”`}</li>)}</ul>
          )}
        </div>
        <div className="form-grid__full">
          <strong>Ações (em ordem)</strong>
          <ol>{flow.actions.map((a, i) => <li key={i}>{typeLabel(a.type)}{a.type === 'create_task' ? `: “${a.title ?? ''}”` : ''}</li>)}</ol>
        </div>
      </section>

      {canConfigure && !isInactive ? (
        <section className="card" aria-labelledby="sec-ativacao">
          <h2 id="sec-ativacao">Situação do fluxo</h2>
          <p className="muted">Só automações ativas executam. Rascunhos e pausadas são ignorados nos eventos.</p>
          <div className="form-actions">
            {flow.flow_status !== 'ativo' ? <button type="button" className="btn btn--primary" disabled={busy} onClick={() => setConfirm('activate')}>Ativar</button> : null}
            {flow.flow_status === 'ativo' ? <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => run(() => setFlowStatus(supabase!, id, 'pausado'))}>Pausar</button> : null}
            {flow.flow_status === 'pausado' ? <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => run(() => setFlowStatus(supabase!, id, 'ativo'))}>Retomar</button> : null}
            {flow.flow_status !== 'rascunho' ? <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => run(() => setFlowStatus(supabase!, id, 'rascunho'))}>Voltar para rascunho</button> : null}
            <button type="button" className="btn btn--danger" disabled={busy} onClick={() => setConfirm('deactivate')}>Desativar</button>
          </div>
        </section>
      ) : null}
      {canConfigure && isInactive ? (
        <section className="card">
          <h2>Automação desativada</h2>
          <p className="muted">Ela não executa. Reative para voltar a usar; a situação será rascunho.</p>
          <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => run(() => setFlowActive(supabase!, id, 'active'))}>Reativar</button>
        </section>
      ) : null}

      <section className="card" aria-labelledby="sec-sim">
        <h2 id="sec-sim">Simular</h2>
        <p className="muted">A simulação só mostra o que a automação faria com este exemplo. Nada é gravado, criado nem enviado.</p>
        <div className="field">
          <label htmlFor="sim-payload">Exemplo de evento (JSON de objeto)</label>
          <textarea id="sim-payload" rows={4} value={sample} onChange={(e) => setSample(e.target.value)} />
          {simError ? <span className="field-error" role="alert">{simError}</span> : null}
        </div>
        <div style={{ marginTop: '0.5rem' }}>
          <button type="button" className="btn btn--ghost" disabled={simBusy} onClick={onSimulate}>{simBusy ? 'Simulando…' : 'Simular'}</button>
        </div>
        {simResult ? (
          <div className="notice" role="status" style={{ marginTop: '0.75rem' }}>
            {simResult.matched
              ? <p>As condições seriam atendidas. Ações planejadas: {simResult.planned_actions.length === 0 ? 'nenhuma' : simResult.planned_actions.map((a) => typeLabel(a.type)).join(', ')}.</p>
              : <p>As condições não seriam atendidas com este exemplo; nenhuma ação seria executada.</p>}
            <p className="muted">Versão simulada: v{simResult.version}. Nada foi gravado.</p>
          </div>
        ) : null}
      </section>

      <section className="card" aria-labelledby="sec-exec">
        <h2 id="sec-exec">Execuções recentes</h2>
        {executions.length === 0 ? <EmptyState title="Sem execuções">A automação ainda não rodou em nenhum evento.</EmptyState> : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th scope="col">Quando</th><th scope="col">Versão</th><th scope="col">Resultado</th><th scope="col">Registro</th><th scope="col">Detalhe</th></tr>
              </thead>
              <tbody>
                {executions.map((e) => (
                  <tr key={e.id}>
                    <td data-label="Quando">{formatDate(e.started_at)}</td>
                    <td data-label="Versão">v{e.flow_version}</td>
                    <td data-label="Resultado"><StatusBadge status={e.status} /></td>
                    <td data-label="Registro">{e.record_table}</td>
                    <td data-label="Detalhe">{e.error_code ?? (e.status === 'skipped' ? 'Condições não atendidas' : 'OK')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirm === 'activate'}
        title="Ativar automação?"
        confirmLabel="Ativar"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => run(() => setFlowStatus(supabase!, id, 'ativo'))}
      >
        A partir de agora, os próximos eventos do gatilho serão executados. Eventos passados não são reprocessados.
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'deactivate'}
        title="Desativar automação?"
        confirmLabel="Desativar"
        tone="danger"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => run(() => setFlowActive(supabase!, id, 'inactive'))}
      >
        A automação deixa de executar. O histórico de execuções é mantido.
      </ConfirmDialog>
    </div>
  );
}
