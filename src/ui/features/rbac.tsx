import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { RRbacEffectiveAccess } from '@/core';
import { useAuthUser, waCall } from './waapi';

export interface RbacContextValue {
  ready: boolean;
  access: RRbacEffectiveAccess | null;
  hasFeature: (code: string) => boolean;
  hasPermission: (code: string) => boolean;
  hasAnyPermission: (codes: string[]) => boolean;
  refresh: () => Promise<void>;
}

const RbacContext = createContext<RbacContextValue>({
  ready: false,
  access: null,
  hasFeature: () => true,
  hasPermission: () => true,
  hasAnyPermission: () => true,
  refresh: async () => {},
});

/**
 * Provedor centralizado de funcionalidades e permissões (RBAC).
 * Revalida automaticamente ao focar a janela e a cada 30 s para refletir revogações sem logout.
 */
export function RbacProvider({ children }: { children: ReactNode }) {
  const me = useAuthUser();
  const [access, setAccess] = useState<RRbacEffectiveAccess | null>(null);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    if (!me) {
      setAccess(null);
      setReady(true);
      return;
    }
    try {
      const res = await waCall<RRbacEffectiveAccess>('data', { op: 'rbacMyAccess' });
      setAccess(res);
    } catch {
      // mantém estado anterior em caso de oscilação momentânea de rede
    } finally {
      setReady(true);
    }
  }, [me]);

  useEffect(() => {
    setReady(false);
    void refresh();
    if (!me) return;
    const t = window.setInterval(() => { void refresh(); }, 30_000);
    const onFocus = () => { void refresh(); };
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('focus', onFocus);
    };
  }, [me?.id, refresh]);

  const value = useMemo<RbacContextValue>(() => {
    const featureSet = new Set(access?.features.filter((f) => f.effective).map((f) => f.feature.code) ?? []);
    const permSet = new Set(access?.permissions ?? []);
    return {
      ready,
      access,
      refresh,
      hasFeature: (code: string) => {
        if (!access) return true;
        if (access.role === 'admin') return true;
        return featureSet.has(code);
      },
      hasPermission: (code: string) => {
        if (!access) return true;
        if (access.role === 'admin') return true;
        return permSet.has(code);
      },
      hasAnyPermission: (codes: string[]) => {
        if (!access || access.role === 'admin') return true;
        return codes.some((c) => permSet.has(c));
      },
    };
  }, [access, ready, refresh]);

  return <RbacContext.Provider value={value}>{children}</RbacContext.Provider>;
}

export function useRbac() {
  return useContext(RbacContext);
}

/** Exibe o conteúdo somente quando o usuário possui a funcionalidade e/ou permissão exigida. */
export function Can({
  feature,
  permission,
  fallback = null,
  children,
}: {
  feature?: string;
  permission?: string;
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const { hasFeature, hasPermission } = useRbac();
  if (feature && !hasFeature(feature)) return <>{fallback}</>;
  if (permission && !hasPermission(permission)) return <>{fallback}</>;
  return <>{children}</>;
}
