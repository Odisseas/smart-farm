import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { supabase } from './supabase';

const PUSH_CATEGORIES = ['power', 'irrigation', 'safety', 'connectivity', 'device_health', 'administration'];

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function registerPushDevice(userId) {
  if (!userId) throw new Error('Δεν υπάρχει συνδεδεμένος χρήστης.');
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') {
    throw new Error('Οι ειδοποιήσεις push είναι διαθέσιμες μόνο σε iOS και Android.');
  }

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('smart-farm-alerts', {
      name: 'Ειδοποιήσεις Smart Farm',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#2E7D32',
    });
  }

  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) permission = await Notifications.requestPermissionsAsync();
  if (!permission.granted) {
    throw new Error('Δεν δόθηκε άδεια ειδοποιήσεων. Ενεργοποιήστε την από τις ρυθμίσεις της συσκευής.');
  }

  const projectId = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) throw new Error('Λείπει το EAS project ID από τη ρύθμιση της εφαρμογής.');

  const tokenResult = await Notifications.getExpoPushTokenAsync({ projectId });
  const expoPushToken = tokenResult.data;
  if (!expoPushToken) throw new Error('Δεν ήταν δυνατή η δημιουργία push token.');

  const { error: deviceError } = await supabase.from('user_push_devices').upsert({
    user_id: userId,
    expo_push_token: expoPushToken,
    platform: Platform.OS,
    enabled: true,
    last_seen_at: new Date().toISOString(),
  }, { onConflict: 'expo_push_token' });
  if (deviceError) throw deviceError;

  const preferences = PUSH_CATEGORIES.map(category => ({
    user_id: userId,
    category,
    channel: 'push',
    enabled: true,
  }));
  const { error: preferenceError } = await supabase.from('user_notification_preferences')
    .upsert(preferences, { onConflict: 'user_id,category,channel' });
  if (preferenceError) throw preferenceError;

  return { token: expoPushToken, platform: Platform.OS };
}

export async function updatePushPreference(userId, category, enabled) {
  const { error } = await supabase.from('user_notification_preferences').upsert({
    user_id: userId,
    category,
    channel: 'push',
    enabled,
  }, { onConflict: 'user_id,category,channel' });
  if (error) throw error;
}

export async function sendTestPush() {
  const { data, error } = await supabase.functions.invoke('send-test-push', { body: {} });
  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  return data;
}
