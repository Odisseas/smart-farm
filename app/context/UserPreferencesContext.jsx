import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { useAuth } from './auth';

const defaultPreferences = {
  show_temperature: true,
  show_humidity: true,
  show_wind: true,
  show_rain: true,
  schedule_window_hours: 12,
  weather_enabled: true,
};

function storageKey(userId) {
  return `smart-farm-preferences:${userId}`;
}

function readStoredPreferences(key) {
  if (Platform.OS === 'web') {
    return Promise.resolve(typeof localStorage === 'undefined' ? null : localStorage.getItem(key));
  }
  return SecureStore.getItemAsync(key);
}

function writeStoredPreferences(key, value) {
  if (Platform.OS === 'web') {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
    return Promise.resolve();
  }
  return SecureStore.setItemAsync(key, value);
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
        const stored = await readStoredPreferences(storageKey(user.id));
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
      await writeStoredPreferences(storageKey(user.id), JSON.stringify(next));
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
