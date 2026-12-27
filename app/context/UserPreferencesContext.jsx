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
  // This is a legacy display preference only. Station safety cooldowns are
  // enforced by station_safety_settings in the database, never by this value.
  cooldown_seconds: 45,
};

const UserPreferencesContext = createContext({
  preferences: defaultPreferences,
  loading: true,
  updatePreference: async () => ({ error: 'Preferences are unavailable' }),
});

function storageKey(userId) {
  return `smart-farm-user-preferences:${userId}`;
}

export function UserPreferencesProvider({ children }) {
  const { user } = useAuth();
  const [preferences, setPreferences] = useState(defaultPreferences);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    setPreferences(defaultPreferences);
    setLoading(true);

    if (!user?.id) {
      setLoading(false);
      return () => { cancelled = true; };
    }

    async function loadPreferences() {
      try {
        const saved = await SecureStore.getItemAsync(storageKey(user.id));
        if (cancelled) return;

        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            setPreferences({ ...defaultPreferences, ...parsed });
          }
        }
      } catch (error) {
        console.log('loadPreferences error:', error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadPreferences();
    return () => { cancelled = true; };
  }, [user?.id]);

  const updatePreference = useCallback(async (key, value) => {
    if (!user?.id || !(key in defaultPreferences)) {
      return { error: 'Preference cannot be saved.' };
    }

    const previous = preferences;
    const next = { ...preferences, [key]: value };
    setPreferences(next);

    try {
      await SecureStore.setItemAsync(storageKey(user.id), JSON.stringify(next));
      return { error: null };
    } catch (error) {
      setPreferences(previous);
      console.log('updatePreference error:', error);
      return { error: error?.message ?? 'Unable to save preference.' };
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
