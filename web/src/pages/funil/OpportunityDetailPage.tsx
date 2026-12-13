import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import {
  getOpportunity, markOutcome, setOpportunityStatus, listStageHistory, listStages, companyNamesById,
  type OpportunityDetail, type Outcome, type StageHistoryRow, type Stage, OPP_SOURCES,
} from '../../lib/crm/funnel';
import { listEntityHistory, actionLabel, fieldsLabel } from '../../lib/crm/audit';
import { listMemberOptions } from '../../lib/crm/users';
import type { AuditEntry, MemberOption } from '../../lib/crm/types';
import { LOST_REASONS, OUTCOME_LABELS, formatBrl, weightedValue } from '../../lib/crm/funnelMath';
import { formatDate } from '../../lib/labels';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState, ErrorMessage, Loading, PageHeader, SuccessMessage } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';

type Pending = { kind: 'won' } | { kind: 'lost' } | { kind: 'reopen' } | { kind: 'deactivate' } | { kind: 'reactivate' };

export function OpportunityDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const [opp, setOpp] = useState<OpportunityDetail | null>(null);
  const [stages, setStages] = useState<Stage[]>([]);
  const [history, setHistory] = useState<StageHistoryRow[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [companyName, setCompanyName] = useState('');
  const [contactName, setContactName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>((location.state as { notice?: string } | null)?.notice ?? null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!supabase || !tenantId) return;
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const o = await getOpportunity(supabase, id);
      setOpp(o);
      if (!o) return;
      const [st, h, a, owners, cn] = await Promise.all([
        listStages(supabase, o.pipeline_id),
        listStageHistory(supabase, tenantId, id),
        listEntityHistory(supabase, tenantId, 'opportunities', id),
        listMemberOptions(supabase, tenantId).catch(() => [] as MemberOption[]),
        o.company_id ? companyNamesById(supabase, [o.company_id]) : Promise.resolve({} as Record<string, string>),
      ]);
      setStages(st);
      setHistory(h);
      setAudit(a);
      setOwnerName(owners.find((m) => m.user_id === o.owner_user_id)?.full_name ?? '');
      setCompanyName(o.company_id ? (cn[o.company_id] ?? '') : '');
      if (o.contact_id) {
        const { data } = await supabase.from('contacts').select('first_name, last_name').eq('id', o.contact_id).maybeSingle();
        const c = data as { first_name: string; last_name: string | null } | null;
        setContactName(c ? [c.first_name, c.last_name].filter(Boolean).join(' ') : '');
      } else {
        setContactName('');
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [id, tenantId]);

  useEffect(() => {
    if (membershipsReady) void load();
  }, [load, membershipsReady]);

  if (!membershipsReady || loading) return <Loading label="Carregando oportunidade…" />;
  if (!can('pipeline', 'view')) {
    return (
      <div className="page">
        <PageHeader title="Oportunidade" />
        <EmptyState title="Sem permissão">Você não tem acesso às oportunidades desta conta.</EmptyState>
      </div>
    );
  }
  if (!opp) {
    return (
      <div className="page">
        <PageHeader title="Oportunidade" />
        <EmptyState title="Oportunidade não encontrada">Ela pode não existir nesta conta ou você não tem acesso a ela.</EmptyState>
        <p><Link to="/crm/oportunidades">Voltar para oportunidades</Link></p>
      </div>
    );
  }

  const canEdit = can('pipeline', 'edit');
  const canDelete = can('pipeline', 'delete');
  const isOpen = opp.outcome === 'open';
  const isActive = opp.status === 'active';
  const stageName = (sid: string | null) => (sid ? stages.find((s) => s.id === sid)?.name ?? '—' : '—');
  const outcomeTone = opp.outcome;

  async function run(action: () => Promise<void>, success: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setPending(null);
      setNotice(success);
      await load(true);
    } catch (err) {
      setError(friendlyError(err));
      setPending(null);
    } finally {
      setBusy(false);
    }
  }

  function submitLost(e: FormEvent) {
    e.preventDefault();
    if (!reason) return setReasonError('Escolha o motivo da perda.');
    setReasonError(null);
    void run(() => markOutcome(supabase!, opp!.id, 'lost', reason, note), 'Oportunidade marcada como perdida.');
    setReason('');
    setNote('');
  }

  return (
    <div className="page">
      <PageHeader
        title={opp.title}
        description={[companyName, contactName].filter(Boolean).join(' · ') || undefined}
        actions={
          <>
            {canEdit && isOpen ? <Link className="btn btn--ghost" to={`/crm/oportunidades/${opp.id}/editar`}>Editar</Link> : null}
            {canEdit && isOpen && isActive ? (
              <>
                <button type="button" className="btn btn--primary" onClick={() => setPending({ kind: 'won' })}>Marcar como ganha</button>
                <button type="button" className="btn btn--ghost" onClick={() => setPending({ kind: 'lost' })}>Marcar como perdida</button>
              </>
            ) : null}
            {canEdit && !isOpen ? <button type="button" className="btn btn--ghost" onClick={() => setPending({ kind: 'reopen' })}>Reabrir</button> : null}
            {canDelete ? (
              <button type="button" className={`btn ${isActive ? 'btn--danger' : 'btn--primary'}`} onClick={() => setPending({ kind: isActive ? 'deactivate' : 'reactivate' })}>
                {isActive ? 'Desativar' : 'Reativar'}
              </button>
            ) : null}
          </>
        }
      />
      {notice ? <SuccessMessage>{notice}</SuccessMessage> : null}
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}

      <section className="card" aria-labelledby="dados-opp">
        <h2 id="dados-opp">Resumo</h2>
        <dl className="detail-list">
          <dt>Resultado</dt><dd><StatusBadge status={outcomeTone} /> {opp.outcome === 'lost' && opp.lost_reason ? `· ${LOST_REASONS.find((r) => r.value === opp.lost_reason)?.label ?? opp.lost_reason}` : ''}</dd>
          <dt>Cadastro</dt><dd><StatusBadge status={opp.status} /></dd>
          <dt>Etapa</dt><dd>{stageName(opp.stage_id)}</dd>
          <dt>Valor</dt><dd>{formatBrl(opp.value)}</dd>
          <dt>Probabilidade</dt><dd>{opp.probability}%</dd>
          <dt>Valor ponderado</dt><dd>{formatBrl(weightedValue(opp.value, opp.probability))}</dd>
          <dt>Previsão de fechamento</dt><dd>{opp.expected_close ? formatDate(opp.expected_close) : '—'}</dd>
          <dt>Empresa</dt><dd>{opp.company_id ? (companyName || 'Sem acesso') : '—'}</dd>
          <dt>Contato</dt><dd>{opp.contact_id ? (contactName || 'Sem acesso') : '—'}</dd>
          <dt>Responsável</dt><dd>{ownerName || '—'}</dd>
          <dt>Origem</dt><dd>{OPP_SOURCES.find((s) => s.value === opp.source)?.label ?? opp.source}</dd>
          <dt>Ganha em</dt><dd>{opp.won_at ? formatDate(opp.won_at) : '—'}</dd>
          <dt>Perdida em</dt><dd>{opp.lost_at ? formatDate(opp.lost_at) : '—'}</dd>
          <dt>Atualizada em</dt><dd>{formatDate(opp.updated_at)}</dd>
        </dl>
        {opp.lost_note ? <p className="notes"><strong>Detalhe da perda:</strong> {opp.lost_note}</p> : null}
        {opp.notes ? <p className="notes">{opp.notes}</p> : null}
      </section>

      <section className="card" aria-labelledby="hist-etapas">
        <h2 id="hist-etapas">Histórico de etapas</h2>
        {history.length === 0 ? (
          <p className="muted">Nenhuma mudança de etapa registrada.</p>
        ) : (
          <ol className="timeline">
            {history.map((h) => (
              <li key={h.id}>
                <strong>{h.from_stage_id ? `${stageName(h.from_stage_id)} → ` : 'Criada em '}{stageName(h.to_stage_id)}</strong>
                {h.from_outcome !== h.to_outcome ? <span> · {OUTCOME_LABELS[h.from_outcome ?? 'open']} → {OUTCOME_LABELS[h.to_outcome]}</span> : null}
                <div className="muted">{formatDate(h.changed_at)}</div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="card" aria-labelledby="hist-opp">
        <h2 id="hist-opp">Histórico de alterações</h2>
        {audit.length === 0 ? (
          <p className="muted">Nenhum registro.</p>
        ) : (
          <ol className="timeline">
            {audit.map((a) => (
              <li key={a.id}>
                <strong>{actionLabel(a.action)}</strong>
                {fieldsLabel(a) ? <span> · campos: {fieldsLabel(a)}</span> : null}
                <div className="muted">{formatDate(a.created_at)}</div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <ConfirmDialog
        open={pending?.kind === 'won'}
        title="Marcar oportunidade como ganha?"
        confirmLabel="Marcar como ganha"
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() => run(() => markOutcome(supabase!, opp.id, 'won'), 'Oportunidade marcada como ganha.')}
      >
        <p>A probabilidade passa a 100% e a data de ganho é registrada.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={pending?.kind === 'reopen'}
        title="Reabrir oportunidade?"
        confirmLabel="Reabrir"
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() => run(() => markOutcome(supabase!, opp.id, 'open' as Outcome), 'Oportunidade reaberta.')}
      >
        <p>A probabilidade volta à da etapa atual. O motivo de perda, se houver, é removido.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={pending?.kind === 'deactivate'}
        title="Desativar oportunidade?"
        confirmLabel="Desativar"
        tone="danger"
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() => run(() => setOpportunityStatus(supabase!, opp.id, 'inactive'), 'Oportunidade desativada. O histórico foi preservado.')}
      >
        <p>A oportunidade sai do quadro e das listas padrão. Nada é apagado e pode ser reativada.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={pending?.kind === 'reactivate'}
        title="Reativar oportunidade?"
        confirmLabel="Reativar"
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() => run(() => setOpportunityStatus(supabase!, opp.id, 'active'), 'Oportunidade reativada.')}
      >
        <p>A oportunidade volta ao quadro e às listas.</p>
      </ConfirmDialog>

      {pending?.kind === 'lost' ? (
        <div className="dialog-backdrop" role="presentation">
          <form className="dialog card" role="dialog" aria-modal="true" aria-labelledby="dlg-perda" onSubmit={submitLost}>
            <h2 id="dlg-perda">Marcar como perdida</h2>
            <div className={`field${reasonError ? ' field--error' : ''}`}>
              <label htmlFor="motivo-perda">Motivo da perda *</label>
              <select id="motivo-perda" value={reason} onChange={(e) => setReason(e.target.value)}>
                <option value="">Escolha…</option>
                {LOST_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
              {reasonError ? <span className="field__error">{reasonError}</span> : null}
            </div>
            <div className="field">
              <label htmlFor="obs-perda">Detalhe (opcional)</label>
              <textarea id="obs-perda" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <div className="dialog__actions">
              <button type="button" className="btn btn--ghost" onClick={() => setPending(null)} disabled={busy}>Cancelar</button>
              <button type="submit" className="btn btn--danger" disabled={busy}>{busy ? 'Salvando…' : 'Marcar como perdida'}</button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
