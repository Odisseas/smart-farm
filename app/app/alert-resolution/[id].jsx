import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useAppAlert } from '../../context/DialogContext';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { useFarm } from '../../context/FarmContext';
import { supabase } from '../../lib/supabase';

export default function ResolveAlertScreen() {
  const appAlert = useAppAlert();
  const { id } = useLocalSearchParams();
const SEVERITY_LABELS = { critical: 'ΚΡΙΣΙΜΟ', warning: 'ΠΡΟΕΙΔΟΠΟΙΗΣΗ', info: 'ΠΛΗΡΟΦΟΡΙΑ', high: 'ΥΨΗΛΟ', low: 'ΧΑΜΗΛΟ' };
  const alertId = Array.isArray(id) ? id[0] : id;
  const router = useRouter();
  const { activeFarm, loading: farmLoading } = useFarm();
  const [alertRecord, setAlertRecord] = useState(null);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(true);
  const [canResolve, setCanResolve] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!activeFarm?.id || !alertId) {
        setError('Η ειδοποίηση δεν είναι διαθέσιμη στην επιλεγμένη εκμετάλλευση.');
        setChecking(false);
        setLoading(false);
        return;
      }

      const [permission, alertResult] = await Promise.all([
        supabase.rpc('has_farm_permission', {
          p_farm_id: activeFarm.id,
          p_permission: 'farm.alerts.resolve',
        }),
        supabase.from('alerts')
          .select('id,title,summary,severity,status,created_at')
          .eq('farm_id', activeFarm.id)
          .eq('id', alertId)
          .maybeSingle(),
      ]);
      if (cancelled) return;

      setCanResolve(!permission.error && Boolean(permission.data));
      setChecking(false);
      if (alertResult.error || !alertResult.data) {
        setError(alertResult.error?.message || 'Η ειδοποίηση δεν βρέθηκε.');
      } else if (alertResult.data.status !== 'open') {
        setError('Η ειδοποίηση έχει ήδη επιλυθεί.');
      } else {
        setAlertRecord(alertResult.data);
      }
      setLoading(false);
    }
    load().catch(loadError => {
      if (!cancelled) {
        setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση της ειδοποίησης.');
        setChecking(false);
        setLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [activeFarm?.id, alertId]);

  const resolve = useCallback(async () => {
    if (!alertId || !canResolve || saving) return;
    if (!reason.trim()) {
      appAlert('Απαιτείται αιτιολογία', 'Περιγράψτε γιατί θεωρείτε ότι το συμβάν έχει επιλυθεί.');
      return;
    }
    setSaving(true);
    try {
      const { error: resolveError } = await supabase.rpc('resolve_farm_alert', {
        p_alert_id: alertId,
        p_reason: reason.trim(),
      });
      if (resolveError) throw resolveError;
      appAlert('Η ειδοποίηση επιλύθηκε', 'Η αιτιολογία καταγράφηκε στο ιστορικό συμβάντων.', [
        { text: 'OK', onPress: () => router.back() },
      ]);
    } catch (resolveError) {
      appAlert('Δεν ήταν δυνατή η επίλυση', resolveError.message || 'Δοκιμάστε ξανά.');
    } finally {
      setSaving(false);
    }
  }, [alertId, canResolve, saving, reason, router]);

  if (farmLoading || checking || loading) {
    return <SafeAreaView style={styles.safeArea}><View style={styles.center}>
      <ActivityIndicator color={Colors.primary} />
      <Text style={styles.muted}>Φόρτωση συμβάντος…</Text>
    </View></SafeAreaView>;
  }

  if (!canResolve || !alertRecord || error) {
    return <SafeAreaView style={styles.safeArea}>
      <View style={styles.content}>
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
        <View style={styles.card}>
          <Text style={styles.title}>{!canResolve ? 'Απαιτείται δικαίωμα Διαχειριστή' : 'Μη διαθέσιμη ειδοποίηση'}</Text>
          <Text style={styles.muted}>{!canResolve
            ? 'Μόνο ο Διαχειριστής μπορεί να επιλύσει λειτουργικά συμβάντα.'
            : error || 'Η ειδοποίηση δεν είναι πλέον ανοικτή.'}</Text>
        </View>
      </View>
    </SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
        <Text style={styles.title}>Επίλυση συμβάντος</Text>
        <Text style={styles.subtitle}>{activeFarm?.name}</Text>
        <View style={styles.card}>
          <View style={styles.alertHeading}>
            <Text style={styles.alertTitle}>{alertRecord.title}</Text>
            <Text style={[styles.severity, { color: alertRecord.severity === 'critical' ? Colors.danger : alertRecord.severity === 'warning' ? Colors.warning : Colors.info }]}>{SEVERITY_LABELS[alertRecord.severity] ?? alertRecord.severity.toUpperCase()}</Text>
          </View>
          <Text style={styles.alertSummary}>{alertRecord.summary}</Text>
        </View>
        <View style={styles.card}>
          <Text style={styles.label}>Αιτιολογία επίλυσης *</Text>
          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder="Τι ελέγχθηκε και γιατί θεωρείται ότι το συμβάν έχει επιλυθεί;"
            placeholderTextColor={Colors.subtle}
            multiline
            maxLength={500}
            style={styles.input}
          />
          <Text style={styles.counter}>{reason.length}/500</Text>
          <View style={styles.warningCard}>
            <Text style={styles.warningTitle}>Σημαντικό</Text>
            <Text style={styles.warningText}>Η επίλυση κλείνει το καταγεγραμμένο συμβάν και αποθηκεύει την αιτιολογία. Δεν αποτελεί από μόνη της απόδειξη φυσικής κατάστασης αντλίας, βαλβίδας ή ροής νερού.</Text>
          </View>
          <Pressable style={[styles.saveButton, saving && styles.disabled]} onPress={resolve} disabled={saving}>
            {saving ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.saveText}>Επίλυση ειδοποίησης</Text>}
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 36 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 10 },
  back: { color: Colors.primary, fontWeight: '700', marginBottom: 12 },
  title: { color: Colors.text, fontSize: 24, fontWeight: '800' },
  subtitle: { color: Colors.subtle, marginTop: 4, marginBottom: 14, fontSize: 12 },
  card: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginTop: 12 },
  alertHeading: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  alertTitle: { flex: 1, color: Colors.text, fontSize: 15, fontWeight: '800' },
  severity: { fontSize: 10, fontWeight: '900' },
  alertSummary: { color: Colors.text, fontSize: 12, lineHeight: 18, marginTop: 8 },
  label: { color: Colors.text, fontSize: 12, fontWeight: '800', marginBottom: 7 },
  input: { borderWidth: 1, borderColor: Colors.offline, borderRadius: 10, minHeight: 110, padding: 12, color: Colors.text, fontSize: 13, textAlignVertical: 'top', backgroundColor: Colors.background },
  counter: { color: Colors.subtle, fontSize: 10, textAlign: 'right', marginTop: 5 },
  warningCard: { backgroundColor: Colors.warning + '12', borderRadius: 10, padding: 11, marginTop: 14 },
  warningTitle: { color: Colors.warning, fontSize: 11, fontWeight: '900', marginBottom: 4 },
  warningText: { color: Colors.text, fontSize: 11, lineHeight: 16 },
  saveButton: { backgroundColor: Colors.primary, borderRadius: 10, paddingVertical: 13, alignItems: 'center', marginTop: 16 },
  saveText: { color: Colors.white, fontSize: 13, fontWeight: '800' },
  disabled: { opacity: 0.6 },
  muted: { color: Colors.subtle, fontSize: 12, lineHeight: 18 },
});
