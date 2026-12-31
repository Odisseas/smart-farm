import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Colors } from '../constants/colors';
import { useAuth } from '../context/auth';
import { useAppDialog } from '../context/DialogContext';
import { supabase } from '../lib/supabase';
import { registerPushDevice, sendTestPush, updatePushPreference } from '../lib/pushNotifications';

const CATEGORIES = [
  { key: 'power', label: 'Τροφοδοσία' },
  { key: 'irrigation', label: 'Άρδευση' },
  { key: 'safety', label: 'Ασφάλεια' },
  { key: 'connectivity', label: 'Συνδεσιμότητα' },
  { key: 'device_health', label: 'Υγεία συσκευών' },
  { key: 'administration', label: 'Διαχείριση' },
];

export default function PushNotificationSettings() {
  const { user } = useAuth();
  const { showDialog } = useAppDialog();
  const [devices, setDevices] = useState([]);
  const [preferences, setPreferences] = useState({});
  const [loading, setLoading] = useState(true);
  const [registering, setRegistering] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(null);

  const load = useCallback(async () => {
    if (!user?.id) return;
    const [deviceResult, preferenceResult] = await Promise.all([
      supabase.from('user_push_devices').select('id,platform,last_seen_at')
        .eq('user_id', user.id).eq('enabled', true),
      supabase.from('user_notification_preferences').select('category,enabled')
        .eq('user_id', user.id).eq('channel', 'push'),
    ]);
    if (deviceResult.error || preferenceResult.error) {
      throw deviceResult.error || preferenceResult.error;
    }
    setDevices(deviceResult.data ?? []);
    const next = {};
    for (const row of preferenceResult.data ?? []) next[row.category] = row.enabled;
    setPreferences(next);
  }, [user?.id]);

  useEffect(() => {
    let active = true;
    load().catch(error => {
      if (active) showDialog({ title: 'Δεν φορτώθηκαν οι ρυθμίσεις push', message: error.message || 'Δοκιμάστε ξανά.' });
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [load, showDialog]);

  const enable = async () => {
    if (!user?.id || registering) return;
    setRegistering(true);
    try {
      await registerPushDevice(user.id);
      await load();
      showDialog({ title: 'Οι ειδοποιήσεις push ενεργοποιήθηκαν', message: 'Η συσκευή καταχωρίστηκε και οι κατηγορίες ειδοποιήσεων ενεργοποιήθηκαν.' });
    } catch (error) {
      showDialog({ title: 'Δεν ενεργοποιήθηκαν οι ειδοποιήσεις push', message: error.message || 'Δοκιμάστε ξανά.' });
    } finally {
      setRegistering(false);
    }
  };

  const changePreference = async (category, enabled) => {
    if (!user?.id || saving) return;
    const previous = preferences[category] ?? false;
    setSaving(category);
    setPreferences(current => ({ ...current, [category]: enabled }));
    try {
      await updatePushPreference(user.id, category, enabled);
    } catch (error) {
      setPreferences(current => ({ ...current, [category]: previous }));
      showDialog({ title: 'Δεν αποθηκεύτηκε η ρύθμιση', message: error.message || 'Δοκιμάστε ξανά.' });
    } finally {
      setSaving(null);
    }
  };

  const test = async () => {
    if (testing) return;
    setTesting(true);
    try {
      const result = await sendTestPush();
      showDialog({ title: 'Το αίτημα δοκιμής στάλθηκε', message: `Το Expo αποδέχτηκε ${result.accepted} από ${result.total} ειδοποιήσεις. Ελέγξτε τη συσκευή.` });
    } catch (error) {
      showDialog({ title: 'Αποτυχία δοκιμής push', message: error.message || 'Δοκιμάστε ξανά.' });
    } finally {
      setTesting(false);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.description}>Λάβε ειδοποιήσεις στο κινητό ακόμη κι όταν η εφαρμογή δεν είναι ανοιχτή.</Text>
      <Text style={styles.status}>{loading ? 'Έλεγχος συσκευών…' : devices.length ? `Συνδεδεμένες συσκευές: ${devices.length}` : 'Δεν έχει συνδεθεί συσκευή για push.'}</Text>
      <Pressable onPress={enable} disabled={registering || loading} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed, (registering || loading) && styles.disabled]}>
        {registering ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.primaryButtonText}>{devices.length ? 'Ενημέρωση συσκευής και αδειών' : 'Ενεργοποίηση push στο κινητό'}</Text>}
      </Pressable>
      {devices.length ? (
        <>
          <Text style={styles.sectionLabel}>Κατηγορίες push</Text>
          {CATEGORIES.map((category, index) => (
            <View key={category.key} style={[styles.preferenceRow, index < CATEGORIES.length - 1 && styles.rowBorder]}>
              <Text style={styles.preferenceLabel}>{category.label}</Text>
              <Switch
                value={preferences[category.key] ?? false}
                onValueChange={value => changePreference(category.key, value)}
                disabled={Boolean(saving)}
                trackColor={{ false: Colors.offline, true: Colors.primary }}
                thumbColor={Colors.white}
              />
            </View>
          ))}
          <Pressable onPress={test} disabled={testing} style={({ pressed }) => [styles.testButton, pressed && styles.pressed, testing && styles.disabled]}>
            {testing ? <ActivityIndicator color={Colors.primary} /> : <Text style={styles.testButtonText}>Αποστολή δοκιμαστικής ειδοποίησης</Text>}
          </Pressable>
        </>
      ) : null}
      <Text style={styles.footnote}>Απαιτείται άδεια ειδοποιήσεων από τη συσκευή. Η αποδοχή από το Expo επιβεβαιώνει την παραλαβή του αιτήματος, όχι την εμφάνιση στην οθόνη.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: Colors.white, borderRadius: 14, padding: 14, marginBottom: 16, elevation: 1 },
  description: { color: Colors.subtle, fontSize: 11, lineHeight: 16 },
  status: { color: Colors.text, fontSize: 13, fontWeight: '800', marginTop: 9 },
  primaryButton: { backgroundColor: Colors.primary, borderRadius: 10, paddingVertical: 13, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  primaryButtonText: { color: Colors.white, fontSize: 12, fontWeight: '800' },
  sectionLabel: { color: Colors.text, fontSize: 12, fontWeight: '800', marginTop: 16, marginBottom: 3 },
  preferenceRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 9 },
  preferenceLabel: { color: Colors.text, fontSize: 12, fontWeight: '700' },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: Colors.background },
  testButton: { borderWidth: 1, borderColor: Colors.primary, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 12, alignItems: 'center', marginTop: 12 },
  testButtonText: { color: Colors.primary, fontSize: 12, fontWeight: '800' },
  footnote: { color: Colors.subtle, fontSize: 10, lineHeight: 15, marginTop: 10 },
  pressed: { opacity: 0.76 },
  disabled: { opacity: 0.55 },
});
