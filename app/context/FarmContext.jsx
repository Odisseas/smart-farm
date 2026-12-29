import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { supabase } from '../lib/supabase';
import { useAuth } from './auth';

const FarmContext = createContext({
  farms: [],
  activeFarm: null,
  loading: true,
  error: null,
  refreshFarms: async () => [],
  selectFarm: async () => ({ error: 'Farm context is unavailable' }),
  createFarm: async () => ({ error: 'Farm context is unavailable' }),
});

function storageKey(userId) {
  return `smart-farm-active-farm:${userId}`;
}

export function FarmProvider({ children }) {
  const { user } = useAuth();
  const [farms, setFarms] = useState([]);
  const [activeFarmId, setActiveFarmId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const refreshFarms = useCallback(async (preferredFarmId = null) => {
    if (!user?.id) {
      setFarms([]);
      setActiveFarmId(null);
      setError(null);
      setLoading(false);
      return [];
    }

    setLoading(true);
    setError(null);

    const { data, error: queryError } = await supabase
      .from('farms')
      .select('id, name, timezone, country_code, is_demo, created_at')
      .is('archived_at', null)
      .order('name', { ascending: true });

    if (queryError) {
      setError(queryError.message);
      setLoading(false);
      return null;
    }

    const availableFarms = data ?? [];
    let savedFarmId = preferredFarmId;

    if (!savedFarmId) {
      try {
        savedFarmId = await SecureStore.getItemAsync(storageKey(user.id));
      } catch {
        savedFarmId = null;
      }
    }

    const selectedFarm = availableFarms.find(farm => farm.id === savedFarmId)
      ?? availableFarms[0]
      ?? null;

    setFarms(availableFarms);
    setActiveFarmId(selectedFarm?.id ?? null);
    setLoading(false);

    try {
      if (selectedFarm) {
        await SecureStore.setItemAsync(storageKey(user.id), selectedFarm.id);
      } else {
        await SecureStore.deleteItemAsync(storageKey(user.id));
      }
    } catch {
      // Selection remains valid in memory if secure storage is unavailable.
    }

    return availableFarms;
  }, [user?.id]);

  useEffect(() => {
    setFarms([]);
    setActiveFarmId(null);
    refreshFarms();
  }, [refreshFarms]);

  const selectFarm = useCallback(async (farmId) => {
    const farm = farms.find(item => item.id === farmId);
    if (!farm) {
      return { data: null, error: 'That farm is not available to this account.' };
    }

    setActiveFarmId(farm.id);

    try {
      if (user?.id) {
        await SecureStore.setItemAsync(storageKey(user.id), farm.id);
      }
    } catch {
      // Keep the selection for the current session.
    }

    return { data: farm, error: null };
  }, [farms, user?.id]);

  const createFarm = useCallback(async ({ name, timezone, countryCode = null }) => {
    const cleanName = name?.trim();
    const cleanTimezone = timezone?.trim();

    if (!cleanName) return { data: null, error: 'Enter a farm name.' };
    if (!cleanTimezone) return { data: null, error: 'Enter a time zone.' };

    const normalizedCountryCode = countryCode?.trim().toUpperCase() || null;
    if (normalizedCountryCode && !/^[A-Z]{2}$/.test(normalizedCountryCode)) {
      return { data: null, error: 'Country code must be two letters, such as GR.' };
    }

    const { data: farmId, error: createError } = await supabase.rpc('create_farm', {
      p_name: cleanName,
      p_timezone: cleanTimezone,
      p_country_code: normalizedCountryCode,
    });

    if (createError) return { data: null, error: createError.message };

    const refreshed = await refreshFarms(farmId);
    if (!refreshed) {
      return { data: null, error: 'Farm was created, but the farm list could not be refreshed. Please retry.' };
    }

    const createdFarm = refreshed.find(farm => farm.id === farmId) ?? null;
    if (!createdFarm) {
      return { data: null, error: 'Farm was created, but it is not visible to this account.' };
    }

    return { data: createdFarm, error: null };
  }, [refreshFarms]);

  const activeFarm = useMemo(
    () => farms.find(farm => farm.id === activeFarmId) ?? null,
    [farms, activeFarmId]
  );

  const value = useMemo(() => ({
    farms,
    activeFarm,
    loading,
    error,
    refreshFarms,
    selectFarm,
    createFarm,
  }), [farms, activeFarm, loading, error, refreshFarms, selectFarm, createFarm]);

  return <FarmContext.Provider value={value}>{children}</FarmContext.Provider>;
}

export function useFarm() {
  return useContext(FarmContext);
}
