import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { supabase } from '../lib/supabase';
import { readPref, removePref, writePref } from '../lib/storage';
import { can as canFn, type Action, type Module, type PermissionRow } from '../lib/rbac';
import { useAuth } from '../auth/AuthContext';

const ACTIVE_KEY = 'crm.activeTenant';

export interface TenantInfo {
  id: string;
  name: string;
  slug: string;
  status: string;
}

export interface MembershipInfo {
  tenant: TenantInfo;
  role_key: string;
  status: string;
}

interface TenantValue {
  memberships: MembershipInfo[];
  loading: boolean;
  /** Vínculos do usuário atual já foram carregados (com ou sem erro). */
  membershipsReady: boolean;
  /** Permissões da empresa ativa já foram carregadas (com ou sem erro). */
  permissionsReady: boolean;
  error: string | null;
  active: MembershipInfo | null;
  permissions: PermissionRow[];
  can: (module: Module, action: Action) => boolean;
  selectTenant: (tenantId: string) => void;
  clearActive: () => void;
  refresh: () => Promise<void>;
}

const TenantContext = createContext<TenantValue | null>(null);

interface RawMembership {
  role_key: string;
  status: string;
  tenants: TenantInfo | TenantInfo[] | null;
}

export function TenantProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [memberships, setMemberships] = useState<MembershipInfo[]>([]);
  const [permissions, setPermissions] = useState<PermissionRow[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => readPref(ACTIVE_KEY));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Usuário cujos vínculos foram carregados; evita renderizar antes da primeira resposta.
  const [membershipsUserId, setMembershipsUserId] = useState<string | null>(null);
  // Empresa cujas permissões foram carregadas.
  const [permsTenantId, setPermsTenantId] = useState<string | null>(null);

  const membershipsReady = !userId || membershipsUserId === userId;

  const loadMemberships = useCallback(async () => {
    if (!supabase || !userId) {
      setMemberships([]);
      setMembershipsUserId(null);
      return;
    }
    setLoading(true);
    setError(null);
    const { data, error: err } = await supabase
      .from('memberships')
      .select('role_key, status, tenants(id, name, slug, status)')
      .eq('user_id', userId)
      .eq('status', 'active');
    if (err) {
      setError('Não foi possível carregar suas empresas.');
    } else {
      const rows = ((data ?? []) as RawMembership[])
        .map((r) => {
          const t = Array.isArray(r.tenants) ? r.tenants[0] : r.tenants;
          return t ? { tenant: t, role_key: r.role_key, status: r.status } : null;
        })
        .filter((r): r is MembershipInfo => r !== null);
      setMemberships(rows);
    }
    setMembershipsUserId(userId);
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    void loadMemberships();
  }, [loadMemberships]);

  const active = useMemo(
    () => memberships.find((m) => m.tenant.id === activeId) ?? null,
    [memberships, activeId],
  );

  // Se a empresa salva não pertence mais ao usuário, limpa a seleção.
  useEffect(() => {
    if (membershipsReady && activeId && memberships.length > 0 && !active) {
      setActiveId(null);
      removePref(ACTIVE_KEY);
    }
  }, [membershipsReady, activeId, memberships, active]);

  // Carrega as permissões efetivas da empresa ativa (validadas no banco).
  useEffect(() => {
    let cancelled = false;
    async function loadPerms() {
      if (!supabase || !active) {
        setPermissions([]);
        setPermsTenantId(null);
        return;
      }
      const { data, error: err } = await supabase.rpc('my_permissions', { p_tenant: active.tenant.id });
      if (cancelled) return;
      if (err) {
        setPermissions([]);
        setError('Não foi possível carregar suas permissões.');
      } else {
        setPermissions((data ?? []) as PermissionRow[]);
      }
      setPermsTenantId(active.tenant.id);
    }
    void loadPerms();
    return () => {
      cancelled = true;
    };
  }, [active]);

  const selectTenant = useCallback((tenantId: string) => {
    setActiveId(tenantId);
    writePref(ACTIVE_KEY, tenantId);
  }, []);

  const clearActive = useCallback(() => {
    setActiveId(null);
    removePref(ACTIVE_KEY);
  }, []);

  const permissionsReady = !active || permsTenantId === active.tenant.id;

  const value = useMemo<TenantValue>(
    () => ({
      memberships,
      loading: loading || !membershipsReady,
      membershipsReady,
      permissionsReady,
      error,
      active,
      permissions,
      can: (module, action) => canFn(permissions, module, action),
      selectTenant,
      clearActive,
      refresh: loadMemberships,
    }),
    [memberships, loading, membershipsReady, permissionsReady, error, active, permissions, selectTenant, clearActive, loadMemberships],
  );

  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>;
}

export function useTenant(): TenantValue {
  const ctx = useContext(TenantContext);
  if (!ctx) throw new Error('useTenant deve ser usado dentro de TenantProvider');
  return ctx;
}
