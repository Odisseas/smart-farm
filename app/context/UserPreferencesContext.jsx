import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { supabase } from '../lib/supabase';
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
    if (!user?.id) return;
    loadPreferences();
  }, [user]);

  async function loadPreferences() {
    const { data, error } = await supabase
      .from('user_preferences')
      .select('*')
      .eq('user_id', user.id)
      .maybeSingle();

    if (data) {
      setPreferences({ ...defaultPreferences, ...data });
    }
    setLoading(false);
  }

  const updatePreference = useCallback(async (key, value) => {
    // Update locally immediately
    setPreferences(prev => ({ ...prev, [key]: value }));

    // Save to Supabase
    const { error } = await supabase
      .from('user_preferences')
      .upsert({
        user_id: user.id,
        ...preferences,
        [key]: value,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });

    if (error) {
      console.log('updatePreference error:', JSON.stringify(error));
      // Revert on error
      setPreferences(prev => ({ ...prev, [key]: preferences[key] }));
    }
  }, [user, preferences]);

  return (
    <UserPreferencesContext.Provider value={{ preferences, loading, updatePreference }}>
      {children}
    </UserPreferencesContext.Provider>
  );
}

export function useUserPreferences() {
  return useContext(UserPreferencesContext);
}