import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { formatDate } from '../../lib/labels';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { OneTimeSecret } from '../../components/OneTimeSecret';
import { EmptyState, ErrorMessage, Loading, PageHeader, Pagination, PAGE_SIZE } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';
import {
  DELIVERY_STATUSES, DeliveryRow, DeliveryStatus, WebhookRow, deliveryStatusLabel, eventLabel, getWebhook, listDeliveries,
  requeueDelivery, rotateWebhookSecret, setWebhookStatus, shortHost,
} from '../../lib/integrations/integrations';

export function WebhookDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const notice = (location.state as { notice?: string } | null)?.notice ?? null;
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canView = can('integrations', 'view');
  const canConfigure = can('integrations', 'configure');

  const [webhook, setWebhook] = useState<WebhookRow | null>(null);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState<'' | DeliveryStatus>('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<null | 'disable' | 'rotate'>(null);
  const [newSecret, setNewSecret] = useState<string | null>(null);

  useEffect(() => setPage(1), [statusFilter]);

  const load = useCallback(async () => {
    if (!supabase || !canView) return;
    try {
      const [w, d] = await Promise.all([
        getWebhook(supabase, id),
        listDeliveries(supabase, id, { status: statusFilter, page, pageSize: PAGE_SIZE }),
      ]);
      setWebhook(w);
      setDeliveries(d.rows);
      setTotal(d.total);
      setError(null);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [id, canView, statusFilter, page]);

  useEffect(() => {
    if (!membershipsReady || !tenantId) return;
    setLoading(true);
    void load();
  }, [membershipsReady, tenantId, load]);

  if (!membershipsReady) return <Loading />;
  if (!canView) {
    return (
      <div className="page">
        <PageHeader title="Webhook" />
        <EmptyState title="Sem permissão">Apenas administradores acessam webhooks.</EmptyState>
      </div>
    );
  }
  if (loading) return <Loading />;
  if (!webhook) {
    return (
      <div className="page">
        <PageHeader title="Webhook" />
        <EmptyState title="Webhook não encontrado">Ele pode não existir nesta conta.</EmptyState>
        <p><Link to="/crm/integracoes">Voltar para integrações</Link></p>
      </div>
    );
  }

  const isActive = webhook.status === 'active';

  async function run(fn: () => Promise<void>) {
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

  return (
    <div className="page">
      <PageHeader
        title={webhook.name}
        description={`Destino: ${shortHost(webhook.url)}`}
        actions={
          <div className="form-actions">
            <Link className="btn btn--ghost" to="/crm/integracoes">Voltar</Link>
            {canConfigure ? <Link className="btn btn--ghost" to={`/crm/integracoes/webhooks/${id}/editar`}>Editar</Link> : null}
          </div>
        }
      />
      {notice ? <p className="notice" role="status">{notice}</p> : null}
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}

      <section className="card detail-grid" aria-label="Resumo">
        <div><strong>Situação</strong><div>{isActive ? <StatusBadge status="active" /> : `Desativado${webhook.disabled_reason === 'failures' ? ' automaticamente por falhas' : ' manualmente'}`}</div></div>
        <div><strong>Falhas seguidas</strong><div>{webhook.consecutive_failures}</div></div>
        <div className="form-grid__full"><strong>Eventos</strong><ul>{webhook.events.map((e) => <li key={e}>{eventLabel(e)}</li>)}</ul></div>
        <div><strong>Criado em</strong><div>{formatDate(webhook.created_at)}</div></div>
      </section>

      {canConfigure ? (
        <section className="card" aria-labelledby="sec-acoes-wh">
          <h2 id="sec-acoes-wh">Ações</h2>
          <div className="form-actions">
            {isActive
              ? <button type="button" className="btn btn--danger" disabled={busy} onClick={() => setConfirm('disable')}>Desativar</button>
              : <button type="button" className="btn btn--primary" disabled={busy} onClick={() => run(() => setWebhookStatus(supabase!, tenantId!, id, 'active'))}>Reativar</button>}
            <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => setConfirm('rotate')}>Girar segredo</button>
          </div>
          <p className="muted">Ao desativar, as entregas pendentes são canceladas. Ao reativar, o contador de falhas volta a zero.</p>
          {newSecret ? <OneTimeSecret label="Novo segredo de assinatura" value={newSecret} note="O segredo anterior deixa de validar as próximas entregas." /> : null}
        </section>
      ) : null}

      <section className="card" aria-labelledby="sec-entregas">
        <h2 id="sec-entregas">Entregas</h2>
        <p className="muted">As entregas aparecem aqui quando o evento acontece. O envio é feito pelo despachante; sem ele, as entregas ficam pendentes.</p>
        <div className="field" style={{ maxWidth: '16rem' }}>
          <label htmlFor="dl-status">Situação</label>
          <select id="dl-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
            <option value="">Todas</option>
            {DELIVERY_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </div>
        {deliveries.length === 0 ? <EmptyState title="Nenhuma entrega">{statusFilter ? 'Nenhuma entrega com esta situação.' : 'Nenhum evento foi enviado para este webhook ainda.'}</EmptyState> : null}
        {deliveries.length > 0 ? (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Quando</th><th scope="col">Evento</th><th scope="col">Situação</th>
                    <th scope="col">Tentativas</th><th scope="col">Último resultado</th>{canConfigure ? <th scope="col">Ações</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {deliveries.map((d) => (
                    <tr key={d.id}>
                      <td data-label="Quando">{formatDate(d.created_at)}</td>
                      <td data-label="Evento">{eventLabel(d.event_type)}</td>
                      <td data-label="Situação">{deliveryStatusLabel(d.status)}</td>
                      <td data-label="Tentativas">{d.attempts}</td>
                      <td data-label="Último resultado">{d.last_error_code ?? (d.status === 'succeeded' ? `HTTP ${d.last_status_code}` : '—')}</td>
                      {canConfigure ? (
                        <td data-label="Ações">
                          {d.status === 'dead' || d.status === 'cancelled'
                            ? <button type="button" className="btn btn--ghost" disabled={busy || !isActive} onClick={() => run(() => requeueDelivery(supabase!, tenantId!, d.id))}>Reenviar</button>
                            : null}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
          </>
        ) : null}
      </section>

      <ConfirmDialog open={confirm === 'disable'} title="Desativar webhook?" confirmLabel="Desativar" tone="danger" busy={busy}
        onCancel={() => setConfirm(null)} onConfirm={() => run(() => setWebhookStatus(supabase!, tenantId!, id, 'disabled'))}>
        Nenhum evento novo será enviado para este destino até ser reativado. As entregas pendentes serão canceladas.
      </ConfirmDialog>
      <ConfirmDialog open={confirm === 'rotate'} title="Girar segredo de assinatura?" confirmLabel="Girar segredo" tone="danger" busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => run(async () => { setNewSecret(await rotateWebhookSecret(supabase!, tenantId!, id)); })}>
        O segredo atual deixa de valer imediatamente. Atualize o sistema de destino com o novo segredo.
      </ConfirmDialog>
    </div>
  );
}
