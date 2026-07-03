import { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from './auth';
import { useUserPreferences } from './UserPreferencesContext';
import {
  getIrrigatingStations,
  getUpcomingSchedulesAllStations,
  getRecentIrrigationsAllStations,
  getAllStationsWithReadings,
  getPausedSchedulesAllStations,
} from '../lib/api';
import { fetchWeather } from '../lib/weather';

const AppDataContext = createContext({});

export function AppDataProvider({ children }) {
  const { user } = useAuth();
  const { preferences } = useUserPreferences();

  const [irrigating, setIrrigating] = useState([]);
  const [upcoming, setUpcoming] = useState([]);
  const [paused, setPaused] = useState([]);
  const [recent, setRecent] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [weather, setWeather] = useState(null);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState(null);

  const debounceRef = useRef({});

  function debounce(key, fn, delay = 300) {
    clearTimeout(debounceRef.current[key]);
    debounceRef.current[key] = setTimeout(fn, delay);
  }

  // Individual reload functions
  const reloadIrrigating = useCallback(async () => {
    const data = await getIrrigatingStations();
    setIrrigating(data);
  }, []);

  const reloadSchedules = useCallback(async () => {
    const [upcomingData, pausedData] = await Promise.all([
      getUpcomingSchedulesAllStations(preferences?.schedule_window_hours ?? 12),
      getPausedSchedulesAllStations(),
    ]);
    setUpcoming(upcomingData);
    setPaused(pausedData);
  }, [preferences?.schedule_window_hours]);

  const reloadRecent = useCallback(async () => {
    const data = await getRecentIrrigationsAllStations(5);
    setRecent(data);
  }, []);

  const reloadAlerts = useCallback(async () => {
    const data = await getAllStationsWithReadings();
    const newAlerts = [];
    for (const station of data) {
      const reading = station.latestReading;
      if (!reading) continue;
      if (!reading.power_status) {
        newAlerts.push({ message: `Διακοπή ρεύματος!`, severity: 'danger', stationId: station.id, stationName: station.name });
      }
      if (reading.water_pressure_bar < (preferences?.alert_pressure_low ?? 1.5)) {
        newAlerts.push({ message: `Χαμηλή πίεση (${reading.water_pressure_bar} bar)`, severity: 'danger', stationId: station.id, stationName: station.name });
      }
      if (reading.wind_speed_kmh > (preferences?.alert_wind_threshold ?? 25)) {
        newAlerts.push({ message: `Ισχυροί άνεμοι (${reading.wind_speed_kmh} km/h)`, severity: 'warning', stationId: station.id, stationName: station.name });
      }
      if (reading.rain_detected && reading.rain_mm > (preferences?.alert_rain_mm ?? 2)) {
        newAlerts.push({ message: `Βροχόπτωση (${reading.rain_mm}mm)`, severity: 'warning', stationId: station.id, stationName: station.name });
      }
    }
    setAlerts(newAlerts);
  }, [preferences]);

  const reloadWeather = useCallback(async () => {
    if (!preferences?.weather_enabled) return;
    const data = await fetchWeather();
    setWeather(data);
  }, [preferences?.weather_enabled]);

  // Full reload
  const loadAll = useCallback(async () => {
    await Promise.all([
      reloadIrrigating(),
      reloadSchedules(),
      reloadRecent(),
      reloadAlerts(),
    ]);
    setLastUpdated(new Date());
    setLoading(false);
  }, [reloadIrrigating, reloadSchedules, reloadRecent, reloadAlerts]);

  // Initial load
  useEffect(() => {
    if (!user) return;
    loadAll();
    reloadWeather();
  }, [user]);

  // Realtime subscription
  useEffect(() => {
    if (!user) return;

    const channel = supabase
      .channel('app_data_global')
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'device_status' },
        () => {
          debounce('irrigating', reloadIrrigating, 300);
          debounce('schedules', reloadSchedules, 300);
          setLastUpdated(new Date());
        }
      )
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'irrigation_schedules' },
        () => {
          debounce('schedules', reloadSchedules, 300);
          setLastUpdated(new Date());
        }
      )
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'irrigation_events' },
        () => {
          debounce('irrigating', reloadIrrigating, 300);
          debounce('recent', reloadRecent, 500);
          setLastUpdated(new Date());
        }
      )
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'sensor_readings' },
        () => {
          debounce('alerts', reloadAlerts, 500);
          setLastUpdated(new Date());
        }
      )
      .subscribe((status) => {
        console.log('AppData Realtime:', status);
        if (status === 'SUBSCRIBED') loadAll();
      });

    return () => supabase.removeChannel(channel);
  }, [user]);

  return (
    <AppDataContext.Provider value={{
      irrigating,
      upcoming,
      paused,
      recent,
      alerts,
      weather,
      loading,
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