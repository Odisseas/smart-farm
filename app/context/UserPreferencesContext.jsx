import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import * as SecureStore from 'expo-secure-store';
import { useAuth } from './auth';

const defaultPreferences = {
  show_temperature: true,
  show_humidity: true,
  show_wind: true,
  show_water_pressure: true,
  show_soil_moisture: true,
  show_rain: true,
  show_atmospheric_pressure: true,
  schedule_window_hours: 12,
  weather_enabled: true,
  alert_wind_threshold: 25,
  alert_pressure_low: 1.5,
  alert_rain_mm: 2,
  cooldown_seconds: 45,
};

function storageKey(userId) {
  return `smart-farm-preferences:${userId}`;
}

const UserPreferencesContext = createContext({
  preferences: defaultPreferences,
  loading: true,
  updatePreference: async () => {},
});

export function UserPreferencesProvider({ children }) {
  const { user } = useAuth();
  const [preferences, setPreferences] = useState(defaultPreferences);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!user?.id) {
        setPreferences(defaultPreferences);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const stored = await SecureStore.getItemAsync(storageKey(user.id));
        if (!cancelled) {
          const parsed = stored ? JSON.parse(stored) : {};
          setPreferences({ ...defaultPreferences, ...(parsed && typeof parsed === 'object' ? parsed : {}) });
        }
      } catch {
        if (!cancelled) setPreferences(defaultPreferences);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [user?.id]);

  const updatePreference = useCallback(async (key, value) => {
    const next = { ...preferences, [key]: value };
    setPreferences(next);
    if (!user?.id) return;
    try {
      await SecureStore.setItemAsync(storageKey(user.id), JSON.stringify(next));
    } catch (error) {
      console.warn('Unable to persist this device preference:', error?.message);
    }
  }, [preferences, user?.id]);

  return (
    <UserPreferencesContext.Provider value={{ preferences, loading, updatePreference }}>
      {children}
    </UserPreferencesContext.Provider>
  );
}

export function useUserPreferences() {
  return useContext(UserPreferencesContext);
}
