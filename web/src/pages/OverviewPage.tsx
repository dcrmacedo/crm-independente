import { useTenant } from '../tenant/TenantContext';
import { PageHeader, EmptyState } from '../components/States';
import { ACTION_LABELS, MODULE_LABELS, SCOPE_LABELS } from '../lib/labels';
import { ROLE_LABEL_FALLBACK } from '../lib/roles';

export function OverviewPage() {
  const { active, permissions } = useTenant();
  if (!active) return null;

  const byModule = new Map<string, { action: string; scope: string }[]>();
  for (const p of permissions) {
    const list = byModule.get(p.module) ?? [];
    list.push({ action: p.action, scope: p.scope });
    byModule.set(p.module, list);
  }

  return (
    <div className="page">
      <PageHeader
        title={`Olá, ${active.tenant.name}`}
        description={`Seu papel: ${ROLE_LABEL_FALLBACK[active.role_key] ?? active.role_key}.`}
      />
      <section className="card">
        <h2>Suas permissões</h2>
        <p className="muted">Estas são as ações liberadas para você nesta empresa. A validação real acontece no servidor.</p>
        {byModule.size === 0 ? (
          <EmptyState title="Nenhuma permissão concedida." />
        ) : (
          <div className="perm-grid">
            {[...byModule.entries()].map(([module, items]) => (
              <div key={module} className="perm-card">
                <strong>{MODULE_LABELS[module] ?? module}</strong>
                <ul>
                  {items.map((i) => (
                    <li key={i.action}>
                      {ACTION_LABELS[i.action] ?? i.action} <span className="muted">({SCOPE_LABELS[i.scope] ?? i.scope})</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>
      <section className="card">
        <h2>Indicadores</h2>
        <p className="muted">Painel de indicadores, metas e atividades será entregue na Fase 2, com dados reais do CRM.</p>
      </section>
    </div>
  );
}
