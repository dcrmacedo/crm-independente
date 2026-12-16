import { useEffect, useState, type FormEvent } from 'react';
import { useTenant } from '../../tenant/TenantContext';
import { supabase } from '../../lib/supabase';
import { friendlyError } from '../../lib/errors';
import { formatDate } from '../../lib/labels';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState, ErrorMessage, Loading, PageHeader, SuccessMessage } from '../../components/States';
import {
  CONSENT_SOURCE_LABELS, ConsentRow, LEGAL_BASIS_LABELS, LgpdContact, LgpdRequestRow, PURPOSE_LABELS, RETENTION_LABELS,
  RetentionRow, anonymizeContact, contactDisplayName, contactLgpdState, deleteContactLogical, exportContactData,
  exportFileName, listConsents, listLgpdRequests, listRetention, recordConsent, runRetention, searchContacts, setRetention,
  validateReason, validateRetentionDays,
} from '../../lib/security/lgpd';

const KIND_LABEL: Record<string, string> = {
  exportacao: 'Exportação de dados',
  exclusao_logica: 'Exclusão lógica',
  anonimizacao: 'Anonimização',
};

function downloadJson(fileName: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function PrivacyPage() {
  const { active, can, membershipsReady } = useTenant();
  const tenantId = active?.tenant.id ?? null;
  // A app só renderiza as páginas com Supabase configurado (ConfigMissing caso contrário).
  const db = supabase as NonNullable<typeof supabase>;
  const isAdmin = can('administration', 'admin');

  const [term, setTerm] = useState('');
  const [results, setResults] = useState<LgpdContact[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<LgpdContact | null>(null);
  const [consents, setConsents] = useState<ConsentRow[]>([]);
  const [requests, setRequests] = useState<LgpdRequestRow[]>([]);
  const [retention, setRetentionRows] = useState<RetentionRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Consentimento
  const [purpose, setPurpose] = useState('comercial');
  const [legalBasis, setLegalBasis] = useState('consentimento');
  const [consentStatus, setConsentStatus] = useState<'granted' | 'revoked'>('granted');
  const [source, setSource] = useState('formulario');

  // Atos sobre o titular
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | 'delete' | 'anonymize'>(null);

  // Retenção
  const [days, setDays] = useState<Record<string, string>>({});

  const state = selected ? contactLgpdState(selected) : null;

  async function refreshRequests() {
    if (!tenantId) return;
    setRequests(await listLgpdRequests(db, tenantId));
  }

  async function loadContact(contact: LgpdContact) {
    if (!tenantId) return;
    setSelected(contact);
    setNotice(null);
    setError(null);
    try {
      setConsents(await listConsents(db, tenantId, contact.id));
    } catch (err) {
      setError(friendlyError(err));
    }
  }

  useEffect(() => {
    if (!tenantId || !membershipsReady || !isAdmin) return;
    let cancelled = false;
    Promise.all([listRetention(db, tenantId), listLgpdRequests(db, tenantId)])
      .then(([r, q]) => {
        if (cancelled) return;
        setRetentionRows(r);
        setRequests(q);
        setDays(Object.fromEntries(r.map((x) => [x.kind, String(x.retention_days)])));
      })
      .catch((err) => { if (!cancelled) setError(friendlyError(err)); });
    return () => { cancelled = true; };
  }, [tenantId, membershipsReady, isAdmin]);

  if (!membershipsReady) return <Loading />;
  if (!isAdmin) {
    return (
      <>
        <PageHeader title="Privacidade (LGPD)" />
        <EmptyState title="Sem permissão">Os direitos do titular são tratados pelo administrador da conta.</EmptyState>
      </>
    );
  }

  async function onSearch(e: FormEvent) {
    e.preventDefault();
    if (!tenantId) return;
    setSearching(true);
    setError(null);
    setNotice(null);
    try {
      setResults(await searchContacts(db, tenantId, term));
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSearching(false);
    }
  }

  async function onRecordConsent(e: FormEvent) {
    e.preventDefault();
    if (!tenantId || !selected) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await recordConsent(db, tenantId, selected.id, { purpose, legalBasis, status: consentStatus, source });
      setConsents(await listConsents(db, tenantId, selected.id));
      setNotice('Consentimento registrado.');
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  function checkReason(): string | null {
    const err = validateReason(reason);
    setReasonError(err);
    return err;
  }

  async function onExport() {
    if (!tenantId || !selected || checkReason()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const data = await exportContactData(db, tenantId, selected.id, reason);
      downloadJson(exportFileName(selected.id), data);
      setNotice('Dados do titular exportados. O ato foi registrado na auditoria.');
      await refreshRequests();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function onDelete() {
    if (!tenantId || !selected || checkReason()) return;
    setBusy(true);
    setError(null);
    try {
      await deleteContactLogical(db, tenantId, selected.id, reason);
      setConfirm(null);
      setNotice('Contato excluído logicamente. O registro foi mantido para auditoria.');
      setReason('');
      await refreshRequests();
      await loadContact({ ...selected, deleted_at: new Date().toISOString(), status: 'inactive' });
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function onAnonymize() {
    if (!tenantId || !selected || checkReason()) return;
    setBusy(true);
    setError(null);
    try {
      const counts = await anonymizeContact(db, tenantId, selected.id, reason);
      setConfirm(null);
      setNotice(`Titular anonimizado: ${counts.mensagens} mensagem(ns) e ${counts.conversas} conversa(s) tratadas.`);
      setReason('');
      await refreshRequests();
      await loadContact({
        ...selected,
        first_name: 'Anonimizado', last_name: null, email: null, status: 'inactive',
        deleted_at: selected.deleted_at ?? new Date().toISOString(), anonymized_at: new Date().toISOString(),
      });
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function onSaveRetention(kind: string) {
    if (!tenantId) return;
    const n = Number(days[kind]);
    const err = validateRetentionDays(n);
    if (err) {
      setError(err);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await setRetention(db, tenantId, kind, n);
      setRetentionRows(await listRetention(db, tenantId));
      setNotice(`Prazo de ${RETENTION_LABELS[kind]} salvo.`);
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  async function onRunRetention(kind: string) {
    if (!tenantId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const r = await runRetention(db, tenantId, kind);
      setNotice(`Expurgo concluído: ${r.rows} registro(s) além de ${r.days} dias em ${RETENTION_LABELS[kind]}.`);
      await refreshRequests();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Privacidade (LGPD)"
        description="Direitos do titular, consentimentos e retenção de dados. Cada ato fica registrado na auditoria sem valores pessoais."
      />
      {error ? <ErrorMessage>{error}</ErrorMessage> : null}
      {notice ? <SuccessMessage>{notice}</SuccessMessage> : null}

      <section className="card" aria-labelledby="lgpd-busca">
        <h2 id="lgpd-busca">1. Localizar titular</h2>
        <form className="toolbar" role="search" onSubmit={onSearch}>
          <div className="field">
            <label htmlFor="lgpd-termo">Nome ou e-mail (mínimo de 2 caracteres)</label>
            <input id="lgpd-termo" value={term} onChange={(e) => setTerm(e.target.value)} />
          </div>
          <div className="field">
            <button type="submit" className="btn" disabled={searching || term.trim().length < 2}>
              {searching ? 'Buscando…' : 'Buscar'}
            </button>
          </div>
        </form>
        {results && results.length === 0 ? <EmptyState title="Nenhum titular encontrado" /> : null}
        {results && results.length > 0 ? (
          <ul className="list" aria-label="Resultados da busca">
            {results.map((c) => (
              <li key={c.id}>
                <button type="button" className="btn btn--ghost" onClick={() => loadContact(c)} aria-pressed={selected?.id === c.id}>
                  {contactDisplayName(c)}
                  {c.anonymized_at ? ' (anonimizado)' : c.deleted_at ? ' (excluído)' : ''}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {selected && state ? (
        <section className="card" aria-labelledby="lgpd-titular">
          <h2 id="lgpd-titular">2. Titular selecionado: {contactDisplayName(selected)}</h2>
          {state.anonymized ? <p className="alert alert--error" role="status">Titular anonimizado: o registro não aceita novos atos.</p> : null}
          {!state.anonymized && state.deleted ? <p className="muted">Contato excluído logicamente. A anonimização ainda pode ser aplicada.</p> : null}

          <h3>Consentimentos e base legal</h3>
          {consents.length === 0 ? <p className="muted">Nenhum consentimento registrado.</p> : (
            <div className="table-wrap">
              <table className="table">
                <caption className="sr-only">Consentimentos do titular</caption>
                <thead>
                  <tr>
                    <th scope="col">Finalidade</th>
                    <th scope="col">Base legal</th>
                    <th scope="col">Situação</th>
                    <th scope="col">Origem</th>
                    <th scope="col">Registrado em</th>
                  </tr>
                </thead>
                <tbody>
                  {consents.map((c) => (
                    <tr key={c.purpose}>
                      <td>{PURPOSE_LABELS[c.purpose] ?? c.purpose}</td>
                      <td>{LEGAL_BASIS_LABELS[c.legal_basis] ?? c.legal_basis}</td>
                      <td>{c.status === 'granted' ? 'Concedido' : 'Revogado'}</td>
                      <td>{CONSENT_SOURCE_LABELS[c.source] ?? c.source}</td>
                      <td>{formatDate(c.recorded_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {!state.anonymized ? (
            <form className="form-grid" onSubmit={onRecordConsent} aria-label="Registrar consentimento">
              <div className="field">
                <label htmlFor="cons-finalidade">Finalidade</label>
                <select id="cons-finalidade" value={purpose} onChange={(e) => setPurpose(e.target.value)}>
                  {Object.entries(PURPOSE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="cons-base">Base legal</label>
                <select id="cons-base" value={legalBasis} onChange={(e) => setLegalBasis(e.target.value)}>
                  {Object.entries(LEGAL_BASIS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="cons-situacao">Situação</label>
                <select id="cons-situacao" value={consentStatus} onChange={(e) => setConsentStatus(e.target.value as 'granted' | 'revoked')}>
                  <option value="granted">Concedido</option>
                  <option value="revoked">Revogado</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="cons-origem">Origem</label>
                <select id="cons-origem" value={source} onChange={(e) => setSource(e.target.value)}>
                  {Object.entries(CONSENT_SOURCE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              <div className="field">
                <button type="submit" className="btn" disabled={busy}>Registrar consentimento</button>
              </div>
            </form>
          ) : null}

          <h3>Atos sobre o titular</h3>
          <div className="field">
            <label htmlFor="lgpd-justificativa">Justificativa (obrigatória, de 10 a 500 caracteres)</label>
            <textarea
              id="lgpd-justificativa"
              rows={3}
              value={reason}
              onChange={(e) => { setReason(e.target.value); setReasonError(null); }}
              aria-invalid={reasonError ? true : undefined}
              aria-describedby={reasonError ? 'lgpd-justificativa-erro' : undefined}
            />
            {reasonError ? <span id="lgpd-justificativa-erro" className="field__error" role="alert">{reasonError}</span> : null}
          </div>
          <div className="page-header__actions">
            <button type="button" className="btn" onClick={onExport} disabled={busy}>Exportar dados (JSON)</button>
            <button type="button" className="btn btn--ghost" onClick={() => { if (!checkReason()) setConfirm('delete'); }} disabled={busy || state.deleted || state.anonymized}>
              Excluir logicamente
            </button>
            <button type="button" className="btn btn--danger" onClick={() => { if (!checkReason()) setConfirm('anonymize'); }} disabled={busy || state.anonymized}>
              Anonimizar
            </button>
          </div>
          <p className="muted small">
            A exclusão lógica mantém o registro e a auditoria. A anonimização apaga dados pessoais e troca o texto das mensagens
            por um aviso. Textos livres de chamados, oportunidades e tarefas não são alterados automaticamente: a exportação os
            inclui para revisão do encarregado.
          </p>
        </section>
      ) : null}

      <ConfirmDialog
        open={confirm === 'delete'}
        title="Excluir o contato logicamente?"
        confirmLabel="Excluir"
        tone="danger"
        busy={busy}
        onConfirm={onDelete}
        onCancel={() => setConfirm(null)}
      >
        O contato deixa de aparecer nas listas e fica inativo. O registro e o histórico são mantidos.
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'anonymize'}
        title="Anonimizar o titular?"
        confirmLabel="Anonimizar"
        tone="danger"
        busy={busy}
        onConfirm={onAnonymize}
        onCancel={() => setConfirm(null)}
      >
        Esta ação não pode ser desfeita. Nome, e-mail, telefone, anotações e textos das mensagens serão removidos.
      </ConfirmDialog>

      <section className="card" aria-labelledby="lgpd-retencao">
        <h2 id="lgpd-retencao">3. Retenção e expurgo</h2>
        <p className="muted">
          Define por quanto tempo dados operacionais são mantidos. A auditoria nunca é expurgada: ela é imutável por desenho.
        </p>
        {(['mensagens_whatsapp', 'uso_api'] as const).map((kind) => {
          const current = retention.find((r) => r.kind === kind);
          return (
            <div key={kind} className="form-grid">
              <div className="field">
                <label htmlFor={`ret-${kind}`}>{RETENTION_LABELS[kind]} (dias)</label>
                <input
                  id={`ret-${kind}`}
                  type="number"
                  min={30}
                  max={3650}
                  value={days[kind] ?? ''}
                  onChange={(e) => setDays({ ...days, [kind]: e.target.value })}
                />
              </div>
              <div className="field">
                <button type="button" className="btn" onClick={() => onSaveRetention(kind)} disabled={busy}>Salvar prazo</button>
              </div>
              <div className="field">
                <button type="button" className="btn btn--ghost" onClick={() => onRunRetention(kind)} disabled={busy || !current}>
                  Expurgar agora
                </button>
              </div>
            </div>
          );
        })}
      </section>

      <section className="card" aria-labelledby="lgpd-historico">
        <h2 id="lgpd-historico">4. Atos registrados</h2>
        {requests.length === 0 ? <p className="muted">Nenhum ato sobre titulares registrado.</p> : (
          <div className="table-wrap">
            <table className="table">
              <caption className="sr-only">Histórico de atos sobre titulares</caption>
              <thead>
                <tr>
                  <th scope="col">Data e hora</th>
                  <th scope="col">Ato</th>
                  <th scope="col">Contagens</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((r, i) => (
                  <tr key={`${r.created_at}-${i}`}>
                    <td>{formatDate(r.created_at)}</td>
                    <td>{KIND_LABEL[r.kind] ?? r.kind}</td>
                    <td>{Object.entries(r.counts ?? {}).map(([k, v]) => `${k}: ${v}`).join(' · ') || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
