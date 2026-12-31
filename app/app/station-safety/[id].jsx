import { useCallback, useState } from 'react';
import {
  ActivityIndicator,,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useAppAlert } from '../../context/DialogContext';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { useFarm } from '../../context/FarmContext';
import { supabase } from '../../lib/supabase';

const SETTING_FIELDS = [
  { key: 'maximum_runtime_seconds', label: 'Μέγιστη συνεχόμενη διάρκεια λειτουργίας', suffix: 'δευτ.', allowZero: false },
  { key: 'cooldown_seconds', label: 'Χρόνος αναμονής μεταξύ λειτουργιών', suffix: 'δευτ.', allowZero: true },
  { key: 'power_stable_seconds', label: 'Χρόνος σταθεροποίησης τροφοδοσίας', suffix: 'δευτ.', allowZero: false },
  { key: 'telemetry_max_age_seconds', label: 'Μέγιστη ηλικία τηλεμετρίας', suffix: 'δευτ.', allowZero: false },
];

function NumberField({ label, suffix, value, onChangeText }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.inputRow}>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          keyboardType="number-pad"
          placeholder="Υποχρεωτικό"
          placeholderTextColor={Colors.subtle}
          style={styles.input}
        />
        <Text style={styles.suffix}>{suffix}</Text>
      </View>
    </View>
  );
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('el-GR', { dateStyle: 'medium', timeStyle: 'short' })
    : 'Άγνωστη ώρα';
}

export default function StationSafetyScreen() {
  const appAlert = useAppAlert();
  const { id } = useLocalSearchParams();
  const stationId = Array.isArray(id) ? id[0] : id;
  const router = useRouter();
  const { activeFarm } = useFarm();
  const [stationName, setStationName] = useState('');
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [settings, setSettings] = useState({
    maximum_runtime_seconds: '',
    cooldown_seconds: '',
    power_stable_seconds: '',
    telemetry_max_age_seconds: '',
  });
  const [reason, setReason] = useState('');
  const [history, setHistory] = useState([]);
  const [hasSettings, setHasSettings] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!activeFarm?.id || !stationId) {
      setLoading(false);
      return;
    }
    setError('');
    const [permission, stationResult, settingsResult, historyResult] = await Promise.all([
      supabase.rpc('has_farm_permission', {
        p_farm_id: activeFarm.id,
        p_permission: 'farm.safety.manage',
      }),
      supabase.from('pump_stations')
        .select('id,name')
        .eq('farm_id', activeFarm.id)
        .eq('id', stationId)
        .is('archived_at', null)
        .maybeSingle(),
      supabase.from('station_safety_settings')
        .select('maximum_runtime_seconds,cooldown_seconds,power_stable_seconds,telemetry_max_age_seconds')
        .eq('farm_id', activeFarm.id)
        .eq('station_id', stationId)
        .maybeSingle(),
      supabase.from('station_safety_settings_history')
        .select('id,event_type,maximum_runtime_seconds,cooldown_seconds,power_stable_seconds,telemetry_max_age_seconds,reason,created_at')
        .eq('farm_id', activeFarm.id)
        .eq('station_id', stationId)
        .order('created_at', { ascending: false })
        .limit(8),
    ]);
    if (permission.error) throw permission.error;
    if (stationResult.error) throw stationResult.error;
    if (settingsResult.error) throw settingsResult.error;
    if (historyResult.error) throw historyResult.error;
    if (!stationResult.data) throw new Error('Η πομόνα δεν βρέθηκε στην ενεργή εκμετάλλευση.');
    setCanManage(Boolean(permission.data));
    setStationName(stationResult.data.name);
    setHasSettings(Boolean(settingsResult.data));
    if (settingsResult.data) {
      setSettings({
        maximum_runtime_seconds: String(settingsResult.data.maximum_runtime_seconds),
        cooldown_seconds: String(settingsResult.data.cooldown_seconds),
        power_stable_seconds: String(settingsResult.data.power_stable_seconds),
        telemetry_max_age_seconds: String(settingsResult.data.telemetry_max_age_seconds),
      });
    } else {
      setSettings({
        maximum_runtime_seconds: '',
        cooldown_seconds: '',
        power_stable_seconds: '',
        telemetry_max_age_seconds: '',
      });
    }
    setHistory(historyResult.data ?? []);
  }, [activeFarm?.id, stationId]);

  useFocusEffect(useCallback(() => {
    let cancelled = false;
    setLoading(true);
    load().catch(loadError => {
      if (!cancelled) setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση των ρυθμίσεων ασφαλείας της πομόνας.');
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [load]));

  const save = async () => {
    if (!activeFarm?.id || !stationId || !canManage || saving) return;
    const parsed = {};
    for (const field of SETTING_FIELDS) {
      const raw = settings[field.key].trim();
      if (!/^[0-9]+$/.test(raw)) {
        appAlert('Μη έγκυρη τιμή', `${field.label} πρέπει να είναι ακέραιος αριθμός δευτερολέπτων.`);
        return;
      }
      const value = Number(raw);
      if (!Number.isSafeInteger(value) || (field.allowZero ? value < 0 : value <= 0)) {
        appAlert('Μη έγκυρη τιμή', `${field.label} must be ${field.allowZero ? 'μηδέν ή μεγαλύτερη τιμή' : 'μεγαλύτερη από το μηδέν'}.`);
        return;
      }
      parsed[field.key] = value;
    }
    if (!reason.trim()) {
      appAlert('Απαιτείται αιτιολόγηση', 'Εξήγησε γιατί δημιουργείται ή αλλάζει αυτό το προφίλ ασφαλείας.');
      return;
    }

    setSaving(true);
    try {
      const { error: saveError } = await supabase.rpc('configure_station_safety_settings', {
        p_farm_id: activeFarm.id,
        p_station_id: stationId,
        p_maximum_runtime_seconds: parsed.maximum_runtime_seconds,
        p_cooldown_seconds: parsed.cooldown_seconds,
        p_power_stable_seconds: parsed.power_stable_seconds,
        p_telemetry_max_age_seconds: parsed.telemetry_max_age_seconds,
        p_reason: reason.trim(),
      });
      if (saveError) throw saveError;
      setReason('');
      await load();
      appAlert('Το προφίλ ασφαλείας αποθηκεύτηκε', 'Οι ρυθμίσεις ασφαλείας της πομόνας και το ιστορικό ελέγχου ενημερώθηκαν.');
    } catch (saveError) {
      appAlert('Δεν ήταν δυνατή η αποθήκευση του προφίλ ασφαλείας', saveError.message || 'Έλεγξε τις τιμές και δοκίμασε ξανά.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <SafeAreaView style={styles.safe}><View style={styles.center}>
      <ActivityIndicator size="large" color={Colors.primary} />
      <Text style={styles.muted}>Φόρτωση προφίλ ασφαλείας πομόνας…</Text>
    </View></SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω στην πομόνα</Text></Pressable>
          <Text style={styles.title}>Προφίλ ασφαλείας πομόνας</Text>
          <Text style={styles.subtitle}>{stationName || 'Πομόνα'}</Text>

          {error ? <View style={styles.card}><Text style={styles.error}>{error}</Text></View> : null}
          {!canManage ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Απαιτείται δικαίωμα Διαχειριστή</Text>
              <Text style={styles.muted}>Μόνο οι Διαχειριστές της εκμετάλλευσης μπορούν να ρυθμίσουν τα όρια ασφαλείας. Η πρόσβαση Ιδιοκτήτη στη δομή της εκμετάλλευσης δεν περιλαμβάνει ρυθμίσεις ασφαλείας.</Text>
            </View>
          ) : (
            <>
              <View style={styles.warningCard}>
                <Text style={styles.warningTitle}>Χρησιμοποίησε τιμές που αντιστοιχούν στη συγκεκριμένη εγκατάσταση</Text>
                <Text style={styles.warningText}>
                  These values are operational safety limits, not recommended defaults. Enter values established for this station's actual pump, plumbing, controller and operating conditions. Do not guess or copy values from another station.
                </Text>
              </View>
              <View style={styles.card}>
                <Text style={styles.cardTitle}>{hasSettings ? 'Τρέχουσα διαμόρφωση' : 'Διαμόρφωση πομόνας'}</Text>
                {SETTING_FIELDS.map(field => (
                  <NumberField
                    key={field.key}
                    label={field.label}
                    suffix={field.suffix}
                    value={settings[field.key]}
                    onChangeText={value => setSettings(current => ({ ...current, [field.key]: value }))}
                  />
                ))}
                <View style={styles.field}>
                  <Text style={styles.label}>Αιτιολόγηση αλλαγής *</Text>
                  <TextInput
                    value={reason}
                    onChangeText={setReason}
                    placeholder="Περιέγραψε την πηγή ή τον σκοπό αυτών των ρυθμίσεων"
                    placeholderTextColor={Colors.subtle}
                    multiline
                    style={[styles.input, styles.multiline]}
                  />
                </View>
                <Pressable disabled={saving} onPress={save} style={[styles.saveButton, saving && styles.disabled]}>
                  {saving
                    ? <ActivityIndicator color={Colors.white} />
                    : <Text style={styles.saveText}>{hasSettings ? 'Αποθήκευση προφίλ ασφαλείας' : 'Δημιουργία προφίλ ασφαλείας'}</Text>}
                </Pressable>
              </View>
            </>
          )}

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Ιστορικό διαμορφώσεων</Text>
            {history.length ? history.map(item => (
              <View key={item.id} style={styles.historyItem}>
                <Text style={styles.historyTitle}>{item.event_type === 'created' ? 'Δημιουργήθηκε προφίλ' : 'Ενημερώθηκε το προφίλ'}</Text>
                <Text style={styles.muted}>{formatDate(item.created_at)}</Text>
                <Text style={styles.historyValues}>
                  Διάρκεια λειτουργίας {item.maximum_runtime_seconds} δευτ. · Αναμονή {item.cooldown_seconds} δευτ.
                </Text>
                <Text style={styles.historyValues}>
                  Σταθεροποίηση τροφοδοσίας {item.power_stable_seconds} δευτ. · Ηλικία τηλεμετρίας {item.telemetry_max_age_seconds} δευτ.
                </Text>
                <Text style={styles.muted}>Αιτιολογία: {item.reason}</Text>
              </View>
            )) : <Text style={styles.muted}>Δεν έχουν καταγραφεί αλλαγές στο προφίλ ασφαλείας.</Text>}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  flex: { flex: 1 },
  content: { padding: 16, paddingBottom: 36 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  back: { color: Colors.primary, fontWeight: '700', marginBottom: 12 },
  title: { color: Colors.text, fontSize: 25, fontWeight: '800' },
  subtitle: { color: Colors.subtle, marginTop: 4, marginBottom: 14 },
  card: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 12 },
  cardTitle: { color: Colors.text, fontSize: 16, fontWeight: '800', marginBottom: 12 },
  muted: { color: Colors.subtle, fontSize: 12, lineHeight: 18, marginTop: 4 },
  field: { marginBottom: 14 },
  label: { color: Colors.text, fontSize: 12, fontWeight: '700', marginBottom: 6 },
  inputRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#d8ded9', borderRadius: 9, backgroundColor: Colors.white, paddingRight: 12 },
  input: { flex: 1, minHeight: 44, borderWidth: 1, borderColor: '#d8ded9', borderRadius: 9, paddingHorizontal: 12, paddingVertical: 10, color: Colors.text, backgroundColor: Colors.white },
  suffix: { color: Colors.subtle, fontSize: 12, marginLeft: 8 },
  multiline: { minHeight: 82, textAlignVertical: 'top' },
  warningCard: { backgroundColor: '#fff7e6', borderRadius: 12, padding: 14, marginBottom: 12 },
  warningTitle: { color: '#805500', fontWeight: '800', marginBottom: 5 },
  warningText: { color: '#805500', fontSize: 12, lineHeight: 18 },
  saveButton: { backgroundColor: Colors.primary, borderRadius: 10, paddingVertical: 13, alignItems: 'center', marginTop: 4 },
  saveText: { color: Colors.white, fontWeight: '800' },
  disabled: { opacity: 0.6 },
  error: { color: Colors.danger, fontWeight: '600' },
  historyItem: { borderTopWidth: 1, borderTopColor: Colors.background, paddingVertical: 10 },
  historyTitle: { color: Colors.text, fontSize: 13, fontWeight: '800' },
  historyValues: { color: Colors.text, fontSize: 12, marginTop: 4 },
});
