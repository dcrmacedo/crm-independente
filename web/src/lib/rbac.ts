// Permissões efetivas do usuário na empresa ativa (retornadas por my_permissions).
// A interface usa estas funções apenas para EXIBIR ou OCULTAR ações.
// A autorização real é feita no banco (RLS e funções SECURITY DEFINER).

export type Module =
  | 'dashboard' | 'leads' | 'contacts' | 'companies' | 'pipeline' | 'inbox'
  | 'activities' | 'automation' | 'marketing' | 'proposals' | 'support'
  | 'reports' | 'integrations' | 'settings' | 'administration';

export type Action = 'view' | 'create' | 'edit' | 'delete' | 'export' | 'configure' | 'admin';

export type Scope = 'own' | 'team' | 'tenant';

export interface PermissionRow {
  module: string;
  action: string;
  scope: string;
}

const SCOPE_RANK: Record<Scope, number> = { own: 1, team: 2, tenant: 3 };

/** Maior escopo concedido para módulo + ação, ou null se não houver permissão. */
export function scopeOf(perms: PermissionRow[], module: Module, action: Action): Scope | null {
  let best: Scope | null = null;
  for (const p of perms) {
    if (p.module !== module || p.action !== action) continue;
    const scope = p.scope as Scope;
    if (!(scope in SCOPE_RANK)) continue;
    if (best === null || SCOPE_RANK[scope] > SCOPE_RANK[best]) best = scope;
  }
  return best;
}

export function can(perms: PermissionRow[], module: Module, action: Action): boolean {
  return scopeOf(perms, module, action) !== null;
}
