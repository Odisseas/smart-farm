import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Colors } from '../constants/colors';
import { useFarm } from '../context/FarmContext';
import { supabase } from '../lib/supabase';
import { useAppData } from '../context/AppDataContext';
import FieldWeatherProtection from '../components/FieldWeatherProtection';

const DEFAULTS = {
  rain_enabled: false, rain_threshold_mm: '5', rain_window_minutes: '60',
  wind_enabled: false, wind_threshold_kmh: '25', wind_recovery_kmh: '20', wind_recovery_minutes: '10',
};

function NumberRow({ label, value, unit, onChange, disabled }) {
  return <View style={styles.numberRow}>
    <Text style={styles.label}>{label}</Text>
    <View style={styles.inputWrap}>
      <TextInput value={String(value)} onChangeText={onChange} editable={!disabled} keyboardType="decimal-pad" selectTextOnFocus style={styles.input} />
      <Text style={styles.unit}>{unit}</Text>
    </View>
  </View>;
}

function RuleCard({ title, description, enabled, onToggle, children, disabled }) {
  return <View style={styles.card}>
    <View style={styles.ruleHeader}>
      <View style={styles.copy}><Text style={styles.ruleTitle}>{title}</Text><Text style={styles.note}>{description}</Text></View>
      <Switch value={enabled} onValueChange={onToggle} disabled={disabled} trackColor={{ false: '#cbd2d9', true: Colors.success }} thumbColor="#fff" />
    </View>
    {enabled ? <View style={styles.settings}>{children}</View> : null}
  </View>;
}

export default function AutomationsScreen() {
  const router = useRouter();
  const { activeFarm } = useFarm();
  const { dashboard, loading: dashboardLoading, loadAll } = useAppData();
  const [expandedFieldId, setExpandedFieldId] = useState(null);
  const [rules, setRules] = useState(DEFAULTS);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    if (!activeFarm?.id) { setCanManage(false); setRules(DEFAULTS); setLoading(false); return; }
    setLoading(true); setError('');
    const [permission, result] = await Promise.all([
      supabase.rpc('has_farm_permission', { p_farm_id: activeFarm.id, p_permission: 'farm.alert_rules.manage' }),
      supabase.from('farm_weather_protection_defaults').select('rain_enabled,rain_threshold_mm,rain_window_minutes,wind_enabled,wind_threshold_kmh,wind_recovery_kmh,wind_recovery_minutes').eq('farm_id', activeFarm.id).maybeSingle(),
    ]);
    if (permission.error) setCanManage(false); else setCanManage(permission.data === true);
    if (result.error) setError(result.error.message);
    else if (result.data) setRules({
      rain_enabled: result.data.rain_enabled, rain_threshold_mm: String(result.data.rain_threshold_mm),
      rain_window_minutes: String(result.data.rain_window_minutes), wind_enabled: result.data.wind_enabled,
      wind_threshold_kmh: String(result.data.wind_threshold_kmh), wind_recovery_kmh: String(result.data.wind_recovery_kmh),
      wind_recovery_minutes: String(result.data.wind_recovery_minutes),
    });
    else setRules(DEFAULTS);
    setLoading(false);
  }, [activeFarm?.id]);

  useFocusEffect(useCallback(() => { load(); loadAll(); }, [load, loadAll]));

  const update = (key, value) => { setSaved(false); setRules(current => ({ ...current, [key]: value })); };
  const save = async () => {
    const rain = Number(rules.rain_threshold_mm), rainWindow = Number(rules.rain_window_minutes);
    const wind = Number(rules.wind_threshold_kmh), recovery = Number(rules.wind_recovery_kmh);
    const recoveryMinutes = Number(rules.wind_recovery_minutes);
    if (!Number.isFinite(rain) || rain < .1 || rain > 1000 || !Number.isInteger(rainWindow) || rainWindow < 15 || rainWindow > 1440
      || !Number.isFinite(wind) || wind < 1 || wind > 150 || !Number.isFinite(recovery) || recovery < 0 || recovery >= wind
      || !Number.isInteger(recoveryMinutes) || recoveryMinutes < 5 || recoveryMinutes > 60) {
      setError('Ελέγξτε τα όρια βροχής και ανέμου πριν από την αποθήκευση.'); return;
    }
    setSaving(true); setError(''); setSaved(false);
    const { error: saveError } = await supabase.rpc('save_farm_weather_protection_defaults', {
      p_farm_id: activeFarm.id, p_rain_enabled: rules.rain_enabled, p_rain_threshold_mm: rain,
      p_rain_window_minutes: rainWindow, p_wind_enabled: rules.wind_enabled,
      p_wind_threshold_kmh: wind, p_wind_recovery_kmh: recovery, p_wind_recovery_minutes: recoveryMinutes,
    });
    setSaving(false);
    if (saveError) setError(saveError.message); else { setSaved(true); await load(); }
  };

  if (loading) return <SafeAreaView style={styles.safe}><View style={styles.center}><ActivityIndicator color={Colors.primary} /><Text style={styles.note}>Φόρτωση αυτοματισμών…</Text></View></SafeAreaView>;

  return <SafeAreaView style={styles.safe}>
    <ScrollView contentContainerStyle={styles.content}>
      <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
      <Text style={styles.title}>Αυτοματισμοί</Text>
      <Text style={styles.subtitle}>{activeFarm?.name || 'Δεν έχει επιλεγεί εκμετάλλευση'}</Text>
      <View style={styles.intro}>
        <Text style={styles.introTitle}>Προεπιλογές εκμετάλλευσης</Text>
        <Text style={styles.note}>Οι παρακάτω κανόνες εφαρμόζονται στα χωράφια που χρησιμοποιούν τις προεπιλογές της εκμετάλλευσης. Οι ρυθμίσεις που έχουν οριστεί ξεχωριστά σε ένα χωράφι παραμένουν ανεξάρτητες. Απαιτείται αντίστοιχος αισθητήρας στο χωράφι για να ενεργοποιηθεί η παρακολούθηση.</Text>
        <Text style={styles.note}>Σε αυτή τη φάση δημιουργούνται ειδοποιήσεις μόνο. Δεν ξεκινούν, δεν σταματούν και δεν διακόπτουν την άρδευση.</Text>
      </View>
      <RuleCard title="Βροχόπτωση" description="Άθροισμα βροχής μέσα σε χρονικό παράθυρο" enabled={rules.rain_enabled} onToggle={value => update('rain_enabled', value)} disabled={!canManage}>
        <NumberRow label="Όριο βροχής" value={rules.rain_threshold_mm} unit="mm" onChange={value => update('rain_threshold_mm', value)} disabled={!canManage} />
        <NumberRow label="Χρονικό παράθυρο" value={rules.rain_window_minutes} unit="λεπτά" onChange={value => update('rain_window_minutes', value)} disabled={!canManage} />
      </RuleCard>
      <RuleCard title="Ισχυρός άνεμος" description="Ειδοποίηση όταν η ταχύτητα ξεπεράσει το όριο" enabled={rules.wind_enabled} onToggle={value => update('wind_enabled', value)} disabled={!canManage}>
        <NumberRow label="Όριο ανέμου" value={rules.wind_threshold_kmh} unit="km/h" onChange={value => update('wind_threshold_kmh', value)} disabled={!canManage} />
        <NumberRow label="Όριο επαναφοράς" value={rules.wind_recovery_kmh} unit="km/h" onChange={value => update('wind_recovery_kmh', value)} disabled={!canManage} />
        <NumberRow label="Χρόνος επαναφοράς" value={rules.wind_recovery_minutes} unit="λεπτά" onChange={value => update('wind_recovery_minutes', value)} disabled={!canManage} />
        <Text style={styles.note}>Η ειδοποίηση κλείνει αφού καταγραφούν τουλάχιστον δύο έγκυρες μετρήσεις κάτω από το όριο επαναφοράς.</Text>
      </RuleCard>
      {!canManage ? <Text style={styles.note}>Η επεξεργασία κανόνων απαιτεί δικαίωμα διαχείρισης ειδοποιήσεων (Manager).</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {saved ? <Text style={styles.success}>Οι προεπιλογές αποθηκεύτηκαν.</Text> : null}
      {canManage ? <Pressable style={[styles.saveButton, saving && styles.disabled]} disabled={saving} onPress={save}>{saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.saveText}>Αποθήκευση προεπιλογών</Text>}</Pressable> : null}
      <View style={styles.fieldSection}>
        <Text style={styles.sectionTitle}>Ρυθμίσεις ανά χωράφι</Text>
        <Text style={styles.note}>Κάθε χωράφι μπορεί να ακολουθεί τις προεπιλογές της εκμετάλλευσης ή να χρησιμοποιεί δικούς του κανόνες βροχόπτωσης και ανέμου.</Text>
        {dashboardLoading ? <Text style={styles.note}>Φόρτωση χωραφιών…</Text> : dashboard?.farmId === activeFarm?.id && dashboard.fields?.length ? dashboard.fields.map(field => {
          const expanded = expandedFieldId === field.id;
          return <View key={field.id} style={styles.fieldCard}>
            <Pressable onPress={() => setExpandedFieldId(current => current === field.id ? null : field.id)} style={styles.fieldHeader}>
              <View style={styles.copy}>
                <Text style={styles.fieldName}>{field.name}</Text>
                <Text style={styles.note}>{(field.sensors ?? []).length ? `${(field.sensors ?? []).length} συνδεδεμένοι αισθητήρες` : 'Δεν έχουν συνδεθεί αισθητήρες'}</Text>
              </View>
              <Text style={styles.fieldChevron}>{expanded ? '⌃' : '›'}</Text>
            </Pressable>
            {expanded ? <View style={styles.fieldRules}>
              <FieldWeatherProtection farmId={activeFarm.id} fieldId={field.id} sensors={field.sensors ?? []} />
            </View> : null}
          </View>;
        }) : <Text style={styles.note}>Δεν υπάρχουν διαθέσιμα χωράφια στην ενεργή εκμετάλλευση.</Text>}
      </View>

    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 44 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  back: { color: Colors.primary, fontWeight: '700', marginBottom: 12 },
  title: { color: Colors.text, fontSize: 25, fontWeight: '800' },
  subtitle: { color: Colors.subtle, fontSize: 12, marginTop: 4, marginBottom: 18 },
  intro: { backgroundColor: Colors.white, borderRadius: 13, padding: 14, gap: 7, marginBottom: 12 },
  introTitle: { color: Colors.text, fontSize: 14, fontWeight: '800' },
  fieldSection: { marginTop: 16, gap: 9 },
  sectionTitle: { color: Colors.text, fontSize: 15, fontWeight: '800' },
  fieldCard: { backgroundColor: Colors.white, borderRadius: 13, paddingHorizontal: 13, marginBottom: 8 },
  fieldHeader: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 10 },
  fieldName: { color: Colors.text, fontSize: 13, fontWeight: '800' },
  fieldChevron: { color: Colors.primary, fontSize: 23, paddingHorizontal: 4 },
  fieldRules: { borderTopWidth: 1, borderTopColor: Colors.background, paddingVertical: 12 },
  note: { color: Colors.subtle, fontSize: 11, lineHeight: 16 },
  card: { backgroundColor: Colors.white, borderRadius: 13, padding: 14, marginBottom: 10, gap: 10 },
  ruleHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  copy: { flex: 1, gap: 3 },
  ruleTitle: { color: Colors.text, fontSize: 14, fontWeight: '800' },
  settings: { borderTopWidth: 1, borderTopColor: Colors.background, paddingTop: 8, gap: 7 },
  numberRow: { minHeight: 39, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  label: { color: Colors.text, fontSize: 11, fontWeight: '600', flex: 1 },
  inputWrap: { minWidth: 105, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', backgroundColor: Colors.background, borderRadius: 8, paddingHorizontal: 8 },
  input: { minWidth: 42, paddingVertical: 7, color: Colors.text, fontSize: 13, fontWeight: '800', textAlign: 'right' },
  unit: { color: Colors.subtle, fontSize: 10, marginLeft: 5 },
  saveButton: { minHeight: 45, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primary, borderRadius: 10, marginTop: 5 },
  saveText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  disabled: { opacity: .6 },
  error: { color: Colors.danger, fontSize: 11, marginVertical: 8 },
  success: { color: Colors.success, fontSize: 11, fontWeight: '700', marginVertical: 8 },
});
