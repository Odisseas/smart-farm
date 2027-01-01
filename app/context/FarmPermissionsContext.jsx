import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useFarm } from './FarmContext';

const FarmPermissionsContext = createContext({
  permissions: {},
  loading: true,
  error: null,
  hasPermission: () => false,
  refreshPermissions: async () => ({ data: null, error: null }),
});

export function FarmPermissionsProvider({ children }) {
  const { activeFarm, loading: farmLoading } = useFarm();
  const farmId = activeFarm?.id ?? null;
  const [snapshot, setSnapshot] = useState({ farmId: null, permissions: {} });
  const [loadingFarmId, setLoadingFarmId] = useState(null);
  const [errorState, setErrorState] = useState({ farmId: null, error: null });
  const requestVersion = useRef(0);

  const refreshPermissions = useCallback(async () => {
    if (!farmId) {
      setSnapshot({ farmId: null, permissions: {} });
      setLoadingFarmId(null);
      setErrorState({ farmId: null, error: null });
      return { data: {}, error: null };
    }

    const version = ++requestVersion.current;
    setLoadingFarmId(farmId);
    setErrorState({ farmId, error: null });

    const { data, error: requestError } = await supabase.rpc('get_farm_permissions', {
      p_farm_id: farmId,
    });

    if (version !== requestVersion.current) {
      return { data: null, error: requestError ?? null };
    }

    if (requestError || !data || typeof data !== 'object' || Array.isArray(data)) {
      const message = requestError?.message || 'The farm permissions response was invalid.';
      setSnapshot({ farmId, permissions: {} });
      setErrorState({ farmId, error: message });
      setLoadingFarmId(null);
      return { data: null, error: message };
    }

    const normalized = Object.fromEntries(
      Object.entries(data).map(([permission, allowed]) => [permission, allowed === true])
    );
    setSnapshot({ farmId, permissions: normalized });
    setErrorState({ farmId, error: null });
    setLoadingFarmId(null);
    return { data: normalized, error: null };
  }, [farmId]);

  useEffect(() => {
    if (farmLoading) return;
    if (!farmId) {
      requestVersion.current += 1;
      setSnapshot({ farmId: null, permissions: {} });
      setLoadingFarmId(null);
      setErrorState({ farmId: null, error: null });
      return;
    }
    void refreshPermissions();
    return () => { requestVersion.current += 1; };
  }, [farmId, farmLoading, refreshPermissions]);

  const permissions = snapshot.farmId === farmId ? snapshot.permissions : {};
  const loading = Boolean(farmId) && (loadingFarmId === farmId || snapshot.farmId !== farmId);
  const error = errorState.farmId === farmId ? errorState.error : null;
  const hasPermission = useCallback(
    permission => permissions[permission] === true,
    [permissions]
  );

  const value = useMemo(() => ({
    farmId,
    permissions,
    loading,
    error,
    hasPermission,
    refreshPermissions,
  }), [farmId, permissions, loading, error, hasPermission, refreshPermissions]);

  return (
    <FarmPermissionsContext.Provider value={value}>
      {children}
    </FarmPermissionsContext.Provider>
  );
}

export function useFarmPermissions() {
  return useContext(FarmPermissionsContext);
}
