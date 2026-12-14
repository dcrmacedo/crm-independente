import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { formatDate } from '../../lib/labels';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState, ErrorMessage, Loading, PageHeader, Pagination, PAGE_SIZE } from '../../components/States';
import { StatusBadge } from '../../components/StatusBadge';
import { Toolbar } from '../../components/Toolbar';
import {
  ApiKeyRow, ApiUsageRow, InboundRow, WebhookRow, listApiKeys, listApiUsage, listInboundSources, listWebhooks,
  outcomeLabel, revokeApiKey, scopeLabel, setInboundStatus, shortHost,
} from '../../lib/integrations/integrations';

export function IntegrationsPage() {
  const location = useLocation();
  const notice = (location.state as { notice?: string } | null)?.notice ?? null;
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  const canView = can('integrations', 'view');
  const canConfigure = can('integrations', 'configure');

  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [usage, setUsage] = useState<ApiUsageRow[]>([]);
  const [sources, setSources] = useState<InboundRow[]>([]);
  const [endpoints, setEndpoints] = useState<WebhookRow[]>([]);
  const [endpointTotal, setEndpointTotal] = useState(0);
  const [search, setSearch] = useState('');
  const debounced = useDebouncedValue(search);
  const [status, setStatus] = useState<'' | 'active' | 'disabled'>('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ApiKeyRow | null>(null);
  const [sourceTarget, setSourceTarget] = useState<InboundRow | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => setPage(1), [debounced, status]);

  const load = useCallback(async () => {
    if (!supabase || !tenantId || !canView) return;
    try {
      const [k, u, s, w] = await Promise.all([
        listApiKeys(supabase, tenantId),
        listApiUsage(supabase, tenantId, 20),
        listInboundSources(supabase, tenantId),
        listWebhooks(supabase, { tenantId, search: debounced, status, page, pageSize: PAGE_SIZE }),
      ]);
      setKeys(k);
      setUsage(u);
      setSources(s);
      setEndpoints(w.rows);
      setEndpointTotal(w.total);
      setError(null);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [tenantId, canView, debounced, status, page]);

  useEffect(() => {
    if (!membershipsReady) return;
    setLoading(true);
    void load();
  }, [membershipsReady, load]);

  if (!membershipsReady) return <Loading />;
  if (!canView) {
    return (
      <div className="page">
        <PageHeader title="Integrações" />
        <EmptyState title="Sem permissão">Apenas administradores acessam chaves de API e webhooks.</EmptyState>
      </div>
    );
  }

  async function onRevoke() {
    if (!supabase || !tenantId || !revokeTarget) return;
    setBusy(true);
    try {
      await revokeApiKey(supabase, tenantId, revokeTarget.id);
      setRevokeTarget(null);
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function onSourceStatus(src: InboundRow, next: 'active' | 'disabled') {
    if (!supabase || !tenantId) return;
    setBusy(true);
    try {
      await setInboundStatus(supabase, tenantId, src.id, next);
      setSourceTarget(null);
      await load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <PageHeader
        title="Integrações"
        description="Chaves de API para ler dados, webhooks de saída para avisar sistemas externos e webhooks de entrada para receber eventos."
      />
      {notice ? <p className="notice" role="status">{notice}</p> : null}
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {loading ? <Loading label="Carregando integrações…" /> : null}

      <section className="card" aria-labelledby="sec-chaves">
        <div className="form-actions">
          <h2 id="sec-chaves">Chaves de API</h2>
          {canConfigure ? <Link className="btn btn--primary" to="/crm/integracoes/chaves/nova">Nova chave de API</Link> : null}
        </div>
        <p className="muted">A chave completa aparece uma única vez, na criação. Depois só o prefixo fica visível.</p>
        {!loading && keys.length === 0 ? <EmptyState title="Nenhuma chave de API">Crie uma chave para ler dados pela API pública.</EmptyState> : null}
        {keys.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Nome</th><th scope="col">Prefixo</th><th scope="col">Escopos</th>
                  <th scope="col">Limite/min</th><th scope="col">Situação</th><th scope="col">Último uso</th>
                  {canConfigure ? <th scope="col">Ações</th> : null}
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => (
                  <tr key={k.id}>
                    <td data-label="Nome">{k.name}</td>
                    <td data-label="Prefixo"><code>{k.key_prefix}…</code></td>
                    <td data-label="Escopos">{k.scopes.map(scopeLabel).join(', ')}</td>
                    <td data-label="Limite/min">{k.rate_limit_per_minute}</td>
                    <td data-label="Situação">{k.status === 'revoked' ? 'Revogada' : k.expires_at && new Date(k.expires_at) <= new Date() ? 'Expirada' : 'Ativa'}</td>
                    <td data-label="Último uso">{k.last_used_at ? formatDate(k.last_used_at) : 'Nunca'}</td>
                    {canConfigure ? (
                      <td data-label="Ações">
                        {k.status === 'active' ? <button type="button" className="btn btn--ghost" onClick={() => setRevokeTarget(k)}>Revogar</button> : null}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <section className="card" aria-labelledby="sec-webhooks">
        <div className="form-actions">
          <h2 id="sec-webhooks">Webhooks de saída</h2>
          {canConfigure ? <Link className="btn btn--primary" to="/crm/integracoes/webhooks/novo">Novo webhook</Link> : null}
        </div>
        <Toolbar label="Pesquisar e filtrar webhooks">
          <div className="field toolbar__search">
            <label htmlFor="busca-webhooks">Pesquisar por nome</label>
            <input id="busca-webhooks" type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="f-webhook-status">Situação</label>
            <select id="f-webhook-status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="">Todas</option>
              <option value="active">Ativos</option>
              <option value="disabled">Desativados</option>
            </select>
          </div>
        </Toolbar>
        {!loading && endpoints.length === 0 ? <EmptyState title="Nenhum webhook encontrado">{debounced || status ? 'Ajuste a busca ou os filtros.' : 'Crie um webhook para avisar outro sistema quando algo acontecer.'}</EmptyState> : null}
        {endpoints.length > 0 ? (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th scope="col">Nome</th><th scope="col">Destino</th><th scope="col">Eventos</th><th scope="col">Situação</th><th scope="col">Falhas seguidas</th></tr>
                </thead>
                <tbody>
                  {endpoints.map((w) => (
                    <tr key={w.id}>
                      <td data-label="Nome"><Link to={`/crm/integracoes/webhooks/${w.id}`}>{w.name}</Link></td>
                      <td data-label="Destino">{shortHost(w.url)}</td>
                      <td data-label="Eventos">{w.events.length}</td>
                      <td data-label="Situação">{w.status === 'active' ? <StatusBadge status="active" /> : <span>Desativado{w.disabled_reason === 'failures' ? ' por falhas' : ''}</span>}</td>
                      <td data-label="Falhas seguidas">{w.consecutive_failures}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={PAGE_SIZE} total={endpointTotal} onPageChange={setPage} />
          </>
        ) : null}
      </section>

      <section className="card" aria-labelledby="sec-entrada">
        <div className="form-actions">
          <h2 id="sec-entrada">Webhooks de entrada</h2>
          {canConfigure ? <Link className="btn btn--primary" to="/crm/integracoes/entrada/nova">Nova fonte de entrada</Link> : null}
        </div>
        <p className="muted">Recebem eventos de outros sistemas com assinatura. O segredo aparece uma única vez, na criação ou na troca.</p>
        {!loading && sources.length === 0 ? <EmptyState title="Nenhuma fonte de entrada">Cadastre uma fonte para receber eventos assinados.</EmptyState> : null}
        {sources.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Nome</th><th scope="col">Chave</th><th scope="col">Situação</th>{canConfigure ? <th scope="col">Ações</th> : null}</tr></thead>
              <tbody>
                {sources.map((s) => (
                  <tr key={s.id}>
                    <td data-label="Nome">{s.name}</td>
                    <td data-label="Chave"><code>{s.source_key}</code></td>
                    <td data-label="Situação">{s.status === 'active' ? <StatusBadge status="active" /> : 'Desativada'}</td>
                    {canConfigure ? (
                      <td data-label="Ações">
                        {s.status === 'active'
                          ? <button type="button" className="btn btn--ghost" onClick={() => setSourceTarget(s)}>Desativar</button>
                          : <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => onSourceStatus(s, 'active')}>Reativar</button>}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <section className="card" aria-labelledby="sec-uso">
        <h2 id="sec-uso">Uso recente da API</h2>
        {!loading && usage.length === 0 ? <EmptyState title="Sem chamadas">Nenhuma chamada autenticada foi registrada.</EmptyState> : null}
        {usage.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Quando</th><th scope="col">Recurso</th><th scope="col">Resultado</th></tr></thead>
              <tbody>
                {usage.map((u) => (
                  <tr key={u.id}>
                    <td data-label="Quando">{formatDate(u.created_at)}</td>
                    <td data-label="Recurso">{u.resource}</td>
                    <td data-label="Resultado">{outcomeLabel(u.outcome)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <ConfirmDialog open={revokeTarget !== null} title="Revogar chave de API?" confirmLabel="Revogar" tone="danger" busy={busy}
        onCancel={() => setRevokeTarget(null)} onConfirm={onRevoke}>
        A chave “{revokeTarget?.name}” deixa de funcionar imediatamente. Esta ação não pode ser desfeita; crie outra chave se precisar.
      </ConfirmDialog>
      <ConfirmDialog open={sourceTarget !== null} title="Desativar fonte de entrada?" confirmLabel="Desativar" tone="danger" busy={busy}
        onCancel={() => setSourceTarget(null)} onConfirm={() => sourceTarget && onSourceStatus(sourceTarget, 'disabled')}>
        Eventos da fonte “{sourceTarget?.name}” passam a ser recusados até ser reativada.
      </ConfirmDialog>
    </div>
  );
}
