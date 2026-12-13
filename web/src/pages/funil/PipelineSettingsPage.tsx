import { useEffect, useState, type FormEvent } from 'react';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import {
  createPipeline, createStage, reorderStages, setDefaultPipeline, setStageStatus, updatePipeline, updateStage,
  listStages, type Pipeline, type Stage,
} from '../../lib/crm/funnel';
import { moveItem, validateStageName } from '../../lib/crm/funnelMath';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState, ErrorMessage, Loading, PageHeader, SuccessMessage } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';
import { useFunnel } from './shared';

export function PipelineSettingsPage() {
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const allowed = can('settings', 'configure');
  const funnel = useFunnel(tenantId, allowed && membershipsReady);
  const [stages, setStages] = useState<Stage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState('');
  const [newProb, setNewProb] = useState('10');
  const [newPipeline, setNewPipeline] = useState('');
  const [newPipelineDesc, setNewPipelineDesc] = useState('');
  const [confirm, setConfirm] = useState<{ kind: 'deactivate' | 'reactivate'; pipeline: Pipeline } | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { name: string; probability: string }>>({});

  const selected = funnel.selected;

  async function reloadStages() {
    if (!supabase || !selected) return;
    const st = await listStages(supabase, selected.id);
    setStages(st);
    setDrafts(Object.fromEntries(st.map((s) => [s.id, { name: s.name, probability: String(s.probability) }])));
  }

  useEffect(() => {
    setStages([]);
    void reloadStages().catch((err) => setError(friendlyError(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  if (!membershipsReady || funnel.loading) return <Loading />;
  if (!allowed) {
    return (
      <div className="page">
        <PageHeader title="Funis de vendas" />
        <EmptyState title="Sem permissão">Somente administradores podem configurar os funis.</EmptyState>
      </div>
    );
  }

  async function act(fn: () => Promise<string | void>, success: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const createdId = await fn();
      setNotice(success);
      await funnel.reloadPipelines();
      // Um funil recém-criado passa a ser o selecionado, para receber as etapas.
      if (typeof createdId === 'string') funnel.setPipeline(createdId);
      await reloadStages();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  async function onCreatePipeline(e: FormEvent) {
    e.preventDefault();
    const n = newPipeline.trim().length;
    if (n < 2 || n > 80) return setError('O nome do funil deve ter de 2 a 80 caracteres.');
    if (!supabase || !tenantId) return;
    await act(async () => {
      const id = await createPipeline(supabase!, tenantId, newPipeline, newPipelineDesc);
      setNewPipeline('');
      setNewPipelineDesc('');
      return id;
    }, 'Funil criado.');
  }

  async function onAddStage(e: FormEvent) {
    e.preventDefault();
    if (!supabase || !tenantId || !selected) return;
    const err = validateStageName(newName);
    if (err) return setError(err);
    const prob = Number(newProb);
    if (!Number.isInteger(prob) || prob < 0 || prob > 100) return setError('A probabilidade deve estar entre 0 e 100.');
    await act(async () => {
      await createStage(supabase!, tenantId, selected.id, newName, prob);
      setNewName('');
      setNewProb('10');
    }, 'Etapa criada.');
  }

  async function saveStage(s: Stage) {
    const d = drafts[s.id];
    if (!d) return;
    const err = validateStageName(d.name);
    if (err) return setError(err);
    const prob = Number(d.probability);
    if (!Number.isInteger(prob) || prob < 0 || prob > 100) return setError('A probabilidade deve estar entre 0 e 100.');
    await act(() => updateStage(supabase!, s.id, { name: d.name.trim(), probability: prob }), 'Etapa atualizada.');
  }

  async function move(index: number, delta: -1 | 1) {
    if (!supabase || !selected) return;
    const next = moveItem(stages, index, delta);
    if (next === stages) return;
    await act(() => reorderStages(supabase!, selected.id, next.map((s) => s.id)), 'Ordem das etapas atualizada.');
  }

  const activeStages = stages.filter((s) => s.status === 'active');
  const pipelineDialog = confirm;

  return (
    <div className="page">
      <PageHeader title="Funis de vendas" description="Configure os funis da conta, suas etapas e a ordem em que aparecem no quadro." />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {notice ? <SuccessMessage>{notice}</SuccessMessage> : null}

      <section className="card" aria-labelledby="funis-lista">
        <h2 id="funis-lista">Funis</h2>
        {funnel.pipelines.length === 0 ? <p className="muted">Nenhum funil cadastrado.</p> : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Nome</th>
                  <th scope="col">Padrão</th>
                  <th scope="col">Situação</th>
                  <th scope="col"><span className="sr-only">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {funnel.pipelines.map((p) => (
                  <tr key={p.id}>
                    <td data-label="Nome">
                      <button type="button" className="link-btn" onClick={() => funnel.setPipeline(p.id)} aria-pressed={selected?.id === p.id}>
                        {p.name}
                      </button>
                    </td>
                    <td data-label="Padrão">{p.is_default ? 'Sim' : '—'}</td>
                    <td data-label="Situação"><StatusBadge status={p.status} /></td>
                    <td data-label="Ações" className="table__actions">
                      {!p.is_default && p.status === 'active' ? (
                        <button type="button" className="btn btn--ghost btn--small" disabled={busy}
                          onClick={() => act(() => setDefaultPipeline(supabase!, p.id), `"${p.name}" é o funil padrão.`)}>
                          Definir como padrão
                        </button>
                      ) : null}
                      {!p.is_default ? (
                        <button type="button" className={`btn btn--small ${p.status === 'active' ? 'btn--danger' : 'btn--ghost'}`} disabled={busy}
                          onClick={() => setConfirm({ kind: p.status === 'active' ? 'deactivate' : 'reactivate', pipeline: p })}>
                          {p.status === 'active' ? 'Desativar' : 'Reativar'}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <form className="form-grid form-grid--compact" onSubmit={onCreatePipeline} noValidate>
          <div className="field">
            <label htmlFor="novo-funil">Novo funil *</label>
            <input id="novo-funil" value={newPipeline} onChange={(e) => setNewPipeline(e.target.value)} maxLength={80} />
          </div>
          <div className="field">
            <label htmlFor="novo-funil-desc">Descrição</label>
            <input id="novo-funil-desc" value={newPipelineDesc} onChange={(e) => setNewPipelineDesc(e.target.value)} maxLength={200} />
          </div>
          <div className="form-actions">
            <button type="submit" className="btn btn--primary" disabled={busy}>Criar funil</button>
          </div>
        </form>
        <p className="muted">Um funil novo começa sem etapas. Selecione-o acima e adicione as etapas.</p>
      </section>

      {selected ? (
        <section className="card" aria-labelledby="etapas-funil">
          <h2 id="etapas-funil">Etapas de "{selected.name}"</h2>
          <p className="muted">A ordem define as colunas do quadro. A probabilidade da etapa é aplicada às oportunidades que entram nela, salvo ajuste manual.</p>
          {activeStages.length === 0 ? <p className="muted">Este funil ainda não tem etapas ativas.</p> : null}
          <ol className="stage-list">
            {stages.map((s) => {
              const idx = activeStages.findIndex((a) => a.id === s.id);
              const d = drafts[s.id] ?? { name: s.name, probability: String(s.probability) };
              return (
                <li key={s.id} className="stage-row">
                  <div className="field">
                    <label htmlFor={`st-name-${s.id}`}>Nome</label>
                    <input id={`st-name-${s.id}`} value={d.name} maxLength={60}
                      onChange={(e) => setDrafts((all) => ({ ...all, [s.id]: { ...d, name: e.target.value } }))} />
                  </div>
                  <div className="field">
                    <label htmlFor={`st-prob-${s.id}`}>Probabilidade (%)</label>
                    <input id={`st-prob-${s.id}`} inputMode="numeric" value={d.probability}
                      onChange={(e) => setDrafts((all) => ({ ...all, [s.id]: { ...d, probability: e.target.value } }))} />
                  </div>
                  <div className="stage-row__actions">
                    <StatusBadge status={s.status} />
                    <button type="button" className="btn btn--ghost btn--small" disabled={busy || idx <= 0 || s.status !== 'active'}
                      onClick={() => move(idx, -1)} aria-label={`Mover ${s.name} para cima`}>↑</button>
                    <button type="button" className="btn btn--ghost btn--small" disabled={busy || s.status !== 'active' || idx >= activeStages.length - 1}
                      onClick={() => move(idx, 1)} aria-label={`Mover ${s.name} para baixo`}>↓</button>
                    <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={() => saveStage(s)}>Salvar</button>
                    <button type="button" className="btn btn--ghost btn--small" disabled={busy}
                      onClick={() => act(() => setStageStatus(supabase!, s.id, s.status === 'active' ? 'inactive' : 'active'), s.status === 'active' ? 'Etapa desativada.' : 'Etapa reativada.')}>
                      {s.status === 'active' ? 'Desativar' : 'Reativar'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>

          <form className="form-grid form-grid--compact" onSubmit={onAddStage} noValidate>
            <div className="field">
              <label htmlFor="nova-etapa">Nova etapa *</label>
              <input id="nova-etapa" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={60} />
            </div>
            <div className="field">
              <label htmlFor="nova-etapa-prob">Probabilidade (%)</label>
              <input id="nova-etapa-prob" inputMode="numeric" value={newProb} onChange={(e) => setNewProb(e.target.value)} />
            </div>
            <div className="form-actions">
              <button type="submit" className="btn btn--primary" disabled={busy}>Adicionar etapa</button>
            </div>
          </form>
        </section>
      ) : null}

      <ConfirmDialog
        open={!!pipelineDialog}
        title={pipelineDialog?.kind === 'deactivate' ? 'Desativar funil?' : 'Reativar funil?'}
        confirmLabel={pipelineDialog?.kind === 'deactivate' ? 'Desativar' : 'Reativar'}
        tone={pipelineDialog?.kind === 'deactivate' ? 'danger' : 'primary'}
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => pipelineDialog && act(
          () => updatePipeline(supabase!, pipelineDialog.pipeline.id, { status: pipelineDialog.kind === 'deactivate' ? 'inactive' : 'active' }),
          pipelineDialog.kind === 'deactivate' ? 'Funil desativado. Os dados foram preservados.' : 'Funil reativado.',
        )}
      >
        <p>{pipelineDialog?.kind === 'deactivate' ? 'O funil some do seletor, mas as oportunidades e o histórico são preservados.' : 'O funil volta a aparecer no seletor.'}</p>
      </ConfirmDialog>
    </div>
  );
}
