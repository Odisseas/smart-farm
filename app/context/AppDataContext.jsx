import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from './auth';
import { useFarm } from './FarmContext';
import { useUserPreferences } from './UserPreferencesContext';
import { getFarmDashboardSnapshot } from '../lib/dashboardApi';
import { fetchWeather } from '../lib/weather';

const emptySnapshot = {
  stations: [],
  fields: [],
  irrigating: [],
  upcoming: [],
  paused: [],
  recent: [],
  alerts: [],
  unknownStations: [],
  systemStateKnown: false,
};

const AppDataContext = createContext({
  ...emptySnapshot,
  weather: null,
  loading: true,
  error: null,
  lastUpdated: null,
  loadAll: async () => {},
  reloadWeather: async () => {},
});

function getFarmCoordinates(stations) {
  const located = stations.filter(station =>
    station.latitude !== null && station.latitude !== undefined
    && station.longitude !== null && station.longitude !== undefined
    && Number.isFinite(Number(station.latitude))
    && Number.isFinite(Number(station.longitude))
  );
  if (!located.length) return null;

  return {
    latitude: located.reduce((sum, station) => sum + Number(station.latitude), 0) / located.length,
    longitude: located.reduce((sum, station) => sum + Number(station.longitude), 0) / located.length,
  };
}

export function AppDataProvider({ children }) {
  const { user } = useAuth();
  const { activeFarm } = useFarm();
  const { preferences } = useUserPreferences();

  const [snapshot, setSnapshot] = useState(emptySnapshot);
  const [weather, setWeather] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const requestId = useRef(0);
  const debounceTimer = useRef(null);

  const loadAll = useCallback(async () => {
    if (!user?.id || !activeFarm?.id) {
      requestId.current += 1;
      setSnapshot(emptySnapshot);
      setWeather(null);
      setError(null);
      setLastUpdated(null);
      setLoading(false);
      return;
    }

    const currentRequest = ++requestId.current;
    setLoading(true);
    setError(null);

    try {
      const data = await getFarmDashboardSnapshot(
        activeFarm.id,
        preferences?.schedule_window_hours ?? 12
      );

      if (currentRequest !== requestId.current) return;
      setSnapshot(data);
      setLastUpdated(new Date());
    } catch (loadError) {
      if (currentRequest !== requestId.current) return;
      setError(loadError?.message ?? 'Unable to load farm status.');
      // A failed refresh must never leave a previous "all clear" state trusted.
      setSnapshot(previous => ({ ...previous, systemStateKnown: false }));
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, [user?.id, activeFarm?.id, preferences?.schedule_window_hours]);

  // Compatibility hooks for detail screens while their write paths are being migrated.
  const reloadIrrigating = loadAll;
  const reloadSchedules = loadAll;
  const reloadRecent = loadAll;
  const reloadAlerts = loadAll;

  const weatherCoordinates = useMemo(
    () => getFarmCoordinates(snapshot.stations),
    [snapshot.stations]
  );

  const reloadWeather = useCallback(async () => {
    if (!preferences?.weather_enabled || !weatherCoordinates || !activeFarm?.timezone) {
      setWeather(null);
      return;
    }

    const data = await fetchWeather(
      weatherCoordinates.latitude,
      weatherCoordinates.longitude,
      activeFarm.timezone,
      {
        windThreshold: preferences?.alert_wind_threshold,
        rainThresholdMm: preferences?.alert_rain_mm,
      }
    );
    setWeather(data);
  }, [
    preferences?.weather_enabled,
    preferences?.alert_wind_threshold,
    preferences?.alert_rain_mm,
    weatherCoordinates?.latitude,
    weatherCoordinates?.longitude,
    activeFarm?.timezone,
  ]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    reloadWeather();
  }, [reloadWeather]);

  useEffect(() => {
    if (!user?.id || !activeFarm?.id) return;

    const refresh = () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      debounceTimer.current = setTimeout(() => loadAll(), 350);
    };

    const channel = supabase.channel(`farm-dashboard-${activeFarm.id}`);
    const tables = [
      'station_operations',
      'field_irrigation_segments',
      'irrigation_schedules',
      'alerts',
      'station_power_state',
      'device_state',
      'actuator_state',
      'station_safety_settings',
      'devices',
      'actuators',
      'pump_stations',
      'fields',
      'station_field_junctions',
    ];

    for (const table of tables) {
      channel.on('postgres_changes', {
        event: '*',
        schema: 'public',
        table,
        filter: `farm_id=eq.${activeFarm.id}`,
      }, refresh);
    }

    channel.subscribe();

    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
      supabase.removeChannel(channel);
    };
  }, [user?.id, activeFarm?.id, loadAll]);

  return (
    <AppDataContext.Provider value={{
      ...snapshot,
      weather,
      loading,
      error,
      lastUpdated,
      loadAll,
      reloadIrrigating,
      reloadSchedules,
      reloadRecent,
      reloadAlerts,
      reloadWeather,
    }}>
      {children}
    </AppDataContext.Provider>
  );
}

export function useAppData() {
  return useContext(AppDataContext);
}
