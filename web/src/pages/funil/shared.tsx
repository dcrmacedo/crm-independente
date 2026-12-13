import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { listPipelines, listStages, type Pipeline, type Stage } from '../../lib/crm/funnel';

/** Carrega os funis da conta e as etapas do funil escolhido (?funil=, ou o padrão). */
export function useFunnel(tenantId: string | null, enabled: boolean) {
  const [params, setParams] = useSearchParams();
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [stages, setStages] = useState<Stage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requested = params.get('funil') ?? '';

  const loadPipelines = useCallback(async () => {
    if (!supabase || !tenantId || !enabled) return [] as Pipeline[];
    setError(null);
    try {
      const list = await listPipelines(supabase, tenantId);
      setPipelines(list);
      return list;
    } catch (err) {
      setError(friendlyError(err));
      return [] as Pipeline[];
    } finally {
      setLoading(false);
    }
  }, [tenantId, enabled]);

  useEffect(() => {
    void loadPipelines();
  }, [loadPipelines]);

  const selected =
    pipelines.find((p) => p.id === requested && p.status === 'active') ??
    pipelines.find((p) => p.is_default && p.status === 'active') ??
    pipelines.find((p) => p.status === 'active') ??
    null;
  const selectedId = selected?.id ?? null;

  useEffect(() => {
    if (!supabase || !selectedId) {
      setStages([]);
      return;
    }
    let alive = true;
    listStages(supabase, selectedId)
      .then((s) => alive && setStages(s))
      .catch((err) => alive && setError(friendlyError(err)));
    return () => {
      alive = false;
    };
  }, [selectedId]);

  function setPipeline(id: string) {
    const next = new URLSearchParams(params);
    next.set('funil', id);
    setParams(next, { replace: true });
  }

  // Sem permissão para carregar (enabled=false), não há o que aguardar.
  return { pipelines, stages, selected, selectedId, setPipeline, loading: enabled && loading, error, reloadPipelines: loadPipelines };
}

/** Seletor de funil, usado nas telas do funil e da lista. */
export function PipelineSelect({ pipelines, value, onChange }: { pipelines: Pipeline[]; value: string | null; onChange: (id: string) => void }) {
  const active = pipelines.filter((p) => p.status === 'active');
  if (active.length <= 1) return null;
  return (
    <div className="field">
      <label htmlFor="funil-select">Funil</label>
      <select id="funil-select" value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        {active.map((p) => (
          <option key={p.id} value={p.id}>{p.name}{p.is_default ? ' (padrão)' : ''}</option>
        ))}
      </select>
    </div>
  );
}
