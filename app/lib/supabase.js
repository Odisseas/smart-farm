import { createClient } from '@supabase/supabase-js';
import { getStoredItem, setStoredItem, removeStoredItem } from './storage';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables');
}

const SupabaseStorageAdapter = {
  getItem: getStoredItem,
  setItem: setStoredItem,
  removeItem: removeStoredItem,
};

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: SupabaseStorageAdapter,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    storageKey: 'smartfarm-auth',
  },
});
