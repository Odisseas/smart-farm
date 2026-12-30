import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useFarm } from './FarmContext';
import { useUserPreferences } from './UserPreferencesContext';
import { getFarmDashboardData } from '../lib/farmApi';
import { refreshFarmReadModelFreshness } from '../lib/farmReadModel.mjs';
import { fetchWeather } from '../lib/weather';

const emptyDashboard = {
  farmId: null,
  fields: [],
  stations: [],
  alerts: [],
  upcomingSchedules: [],
  overdueSchedules: [],
  heldSchedules: [],
  pausedSchedules: [],
  recentOperations: [],
  summary: {
    fieldCount: 0, stationCount: 0, freshSensorCount: 0,
    attentionSensorCount: 0, missingSensorCount: 0,
    openAlertCount: 0, criticalAlertCount: 0, upcomingScheduleCount: 0,
  },
};

const AppDataContext = createContext({
  dashboard: emptyDashboard,
  weather: null,
  loading: true,
  error: null,
  lastUpdated: null,
  loadAll: async () => {},
  reloadWeather: async () => {},
});

export function AppDataProvider({ children }) {
  const { activeFarm, loading: farmLoading } = useFarm();
  const { preferences } = useUserPreferences();
  const farmId = activeFarm?.id ?? null;

  const [dashboard, setDashboard] = useState(emptyDashboard);
  const [weather, setWeather] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [clockNow, setClockNow] = useState(Date.now());
  const requestVersion = useRef(0);
  const loadedRef = useRef(false);
  const loadedFarmId = useRef(null);
  const inFlightRef = useRef(null);
  const lastUpdatedAtRef = useRef(0);
  const loadedWindowHoursRef = useRef(null);

  const loadAll = useCallback(({ force = false } = {}) => {
    const scheduleWindowHours = preferences?.schedule_window_hours ?? 12;
    const inFlight = inFlightRef.current;
    if (inFlight?.farmId === farmId && inFlight.scheduleWindowHours === scheduleWindowHours) {
      if (force && !inFlight.forceAfter) {
        inFlight.forceAfter = true;
        return inFlight.promise.then(() => loadAll({ force: true }));
      }
      return inFlight.promise;
    }
    if (!force && loadedRef.current && loadedFarmId.current === farmId && loadedWindowHoursRef.current === scheduleWindowHours && Date.now() - lastUpdatedAtRef.current < 5000) {
      return Promise.resolve();
    }
    if (!farmId) {
      loadedRef.current = false;
      loadedFarmId.current = null;
      inFlightRef.current = null;
      lastUpdatedAtRef.current = 0;
      loadedWindowHoursRef.current = null;
      setDashboard(emptyDashboard);
      setError(null);
      setLastUpdated(null);
      setLoading(false);
      return Promise.resolve();
    }

    const version = ++requestVersion.current;
    if (loadedFarmId.current !== farmId) {
      loadedFarmId.current = farmId;
      loadedRef.current = false;
      setDashboard(emptyDashboard);
      setLastUpdated(null);
    }
    if (!loadedRef.current) setLoading(true);
    setError(null);

    const request = (async () => {
      try {
        const result = await getFarmDashboardData(
          farmId,
          scheduleWindowHours,
        );
        if (version === requestVersion.current) {
          setDashboard(result);
          setLastUpdated(new Date());
          lastUpdatedAtRef.current = Date.now();
          loadedWindowHoursRef.current = scheduleWindowHours;
          loadedRef.current = true;
        }
      } catch (loadError) {
        if (version === requestVersion.current) {
          setError(loadError?.message || 'Unable to load farm dashboard.');
        }
      } finally {
        if (version === requestVersion.current) setLoading(false);
      }
    })();

    inFlightRef.current = { farmId, scheduleWindowHours, promise: request, forceAfter: false };
    request.finally(() => {
      if (inFlightRef.current?.promise === request) inFlightRef.current = null;
    });
    return request;
  }, [farmId, preferences?.schedule_window_hours]);

  const reloadWeather = useCallback(async () => {
    if (!preferences?.weather_enabled) {
      setWeather(null);
      return;
    }
    const result = await fetchWeather();
    setWeather(result ?? null);
  }, [preferences?.weather_enabled]);

  useEffect(() => {
    loadAll();
    return () => { requestVersion.current += 1; };
  }, [loadAll]);

  useEffect(() => {
    reloadWeather();
  }, [reloadWeather]);

  useEffect(() => {
    const interval = setInterval(() => setClockNow(Date.now()), 10_000);
    return () => clearInterval(interval);
  }, []);

  const displayDashboard = useMemo(() => {
    if (!farmId || dashboard.farmId !== farmId) return emptyDashboard;
    const refreshed = refreshFarmReadModelFreshness({
      farmId: dashboard.farmId,
      fields: dashboard.fields,
      stations: dashboard.stations,
    }, clockNow);
    const sensors = refreshed.fields.flatMap(field => field.sensors ?? []);
    return {
      ...dashboard,
      fields: refreshed.fields,
      stations: refreshed.stations,
      summary: {
        ...dashboard.summary,
        freshSensorCount: sensors.filter(sensor => sensor.freshness === 'fresh').length,
        attentionSensorCount: sensors.filter(sensor => ['stale', 'suspect', 'clock_skew'].includes(sensor.freshness)).length,
        missingSensorCount: sensors.filter(sensor => sensor.freshness === 'missing').length,
      },
    };
  }, [dashboard, clockNow, farmId]);

  return (
    <AppDataContext.Provider value={{
      dashboard: displayDashboard,
      weather,
      loading: loading || farmLoading,
      error,
      lastUpdated,
      loadAll,
      reloadWeather,
    }}>
      {children}
    </AppDataContext.Provider>
  );
}

export function useAppData() {
  return useContext(AppDataContext);
}
