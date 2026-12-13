import { useState } from 'react';
import { useTenant } from '../tenant/TenantContext';
import { PageHeader, EmptyState } from '../components/States';
import { MembersPanel } from './admin/MembersPanel';
import { InvitesPanel } from './admin/InvitesPanel';
import { TeamsPanel } from './admin/TeamsPanel';
import { AuditPanel } from './admin/AuditPanel';

type Tab = 'membros' | 'convites' | 'equipes' | 'auditoria';

export function AdminPage() {
  const { can, active } = useTenant();
  const tabs: { id: Tab; label: string; visible: boolean }[] = [
    { id: 'membros', label: 'Usuários', visible: can('administration', 'view') },
    { id: 'convites', label: 'Convites', visible: can('administration', 'view') },
    { id: 'equipes', label: 'Equipes', visible: can('administration', 'view') },
    { id: 'auditoria', label: 'Auditoria', visible: can('administration', 'admin') },
  ];
  const visible = tabs.filter((t) => t.visible);
  const [tab, setTab] = useState<Tab>('membros');
  const current = visible.find((t) => t.id === tab) ? tab : visible[0]?.id;

  if (!active) return null;
  if (visible.length === 0) {
    return (
      <div className="page">
        <PageHeader title="Administração" />
        <EmptyState title="Você não tem acesso a esta área." />
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader title="Administração" description={`Gerencie usuários, convites, equipes e auditoria de ${active.tenant.name}.`} />
      <div role="tablist" aria-label="Seções de administração" className="tabs">
        {visible.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            id={`tab-${t.id}`}
            aria-selected={current === t.id}
            aria-controls={`panel-${t.id}`}
            className={`tab${current === t.id ? ' is-active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${current}`} aria-labelledby={`tab-${current}`}>
        {current === 'membros' ? <MembersPanel /> : null}
        {current === 'convites' ? <InvitesPanel /> : null}
        {current === 'equipes' ? <TeamsPanel /> : null}
        {current === 'auditoria' ? <AuditPanel /> : null}
      </div>
    </div>
  );
}
