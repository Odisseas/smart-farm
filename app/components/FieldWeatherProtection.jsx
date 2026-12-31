import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Colors } from '../constants/colors';
import { supabase } from '../lib/supabase';

const DEFAULT_RULES = {
  rain_enabled: false,
  rain_threshold_mm: '5',
  rain_window_minutes: '60',
  wind_enabled: false,
  wind_threshold_kmh: '25',
  wind_recovery_kmh: '20',
  wind_recovery_minutes: '10',
};

const formatTime = value => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('el-GR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    : '—';
};

function readingStatus(sensor) {
  const reading = sensor?.latestReading;
  if (!reading) return 'Δεν υπάρχει μέτρηση';
  if (reading.quality !== 'valid') return 'Μη έγκυρη μέτρηση';
  const age = Date.now() - Date.parse(reading.recorded_at);
  if (!Number.isFinite(age) || age < -120000) return 'Ασυμφωνία ώρας';
  return age <= 10 * 60 * 1000 ? 'Πρόσφατη μέτρηση' : 'Παλιότερη μέτρηση';
}

function SensorStatus({ sensor, label, unit }) {
  const reading = sensor?.latestReading;
  const fresh = reading?.quality === 'valid'
    && Number.isFinite(Date.parse(reading.recorded_at))
    && Date.now() - Date.parse(reading.recorded_at) >= -120000
    && Date.now() - Date.parse(reading.recorded_at) <= 10 * 60 * 1000;
  return (
    <View style={styles.sensorStatus}>
      <View style={styles.sensorStatusTop}>
        <Text style={styles.sensorLabel}>{label}</Text>
        <View style={[styles.statusDot, { backgroundColor: fresh ? Colors.success : Colors.warning }]} />
      </View>
      <Text style={styles.sensorValue}>{reading?.quality === 'valid' ? `${reading.value} ${unit}` : '—'}</Text>
      <Text style={styles.sensorMeta}>{reading ? `${readingStatus(sensor)} · ${formatTime(reading.recorded_at)}` : readingStatus(sensor)}</Text>
    </View>
  );
}

function NumberSetting({ label, value, onChangeText, unit, accessibilityLabel, disabled = false }) {
  return (
    <View style={styles.settingRow}>
      <Text style={styles.settingLabel}>{label}</Text>
      <View style={styles.inputWrap}>
        <TextInput
          accessibilityLabel={accessibilityLabel || label}
          value={value}
          onChangeText={onChangeText}
          keyboardType="decimal-pad"
          style={styles.input}
          selectTextOnFocus
          editable={!disabled}
          maxLength={7}
        />
        {unit ? <Text style={styles.inputUnit}>{unit}</Text> : null}
      </View>
    </View>
  );
}

function RuleHeader({ title, description, enabled, onToggle, disabled, usesFarmDefaults, onSourceToggle, sourceDisabled }) {
  return (
    <View style={styles.ruleBlock}>
      <View style={styles.ruleHeader}>
      <View style={styles.ruleHeaderText}>
        <Text style={styles.ruleTitle}>{title}</Text>
        <Text style={styles.ruleDescription}>{description}</Text>
      </View>
      <Switch
        value={enabled}
        onValueChange={onToggle}
        disabled={disabled}
        trackColor={{ false: '#cbd2d9', true: Colors.success }}
        thumbColor="#fff"
        accessibilityLabel={`${title} ενεργό`}
      />
      </View>
      <View style={styles.sourceRow}>
      <View style={styles.sourceText}>
        <Text style={styles.sourceTitle}>Χρήση προεπιλογών εκμετάλλευσης</Text>
        <Text style={styles.helper}>{usesFarmDefaults ? 'Ακολουθεί τις κεντρικές ρυθμίσεις της εκμετάλλευσης.' : 'Χρησιμοποιεί ξεχωριστές ρυθμίσεις για αυτό το χωράφι.'}</Text>
      </View>
      <Switch
        value={usesFarmDefaults}
        onValueChange={onSourceToggle}
        disabled={sourceDisabled}
        trackColor={{ false: '#cbd2d9', true: Colors.success }}
        thumbColor="#fff"
        accessibilityLabel={`${title}: χρήση προεπιλογών εκμετάλλευσης`}
      />
      </View>
    </View>
  );
}

export default function FieldWeatherProtection({ farmId, fieldId, sensors = [] }) {
  const [rules, setRules] = useState(DEFAULT_RULES);
  const [storedRules, setStoredRules] = useState(DEFAULT_RULES);
  const [rainUsesFarmDefaults, setRainUsesFarmDefaults] = useState(true);
  const [windUsesFarmDefaults, setWindUsesFarmDefaults] = useState(true);
  const [sourceSaving, setSourceSaving] = useState(false);
  const [canManage, setCanManage] = useState(false);
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  const rainSensor = useMemo(() => sensors.find(sensor => sensor.measurement_type === 'rain_mm') ?? null, [sensors]);
  const windSensor = useMemo(() => sensors.find(sensor => sensor.measurement_type === 'wind_speed_kmh') ?? null, [sensors]);

  const load = useCallback(async () => {
    if (!farmId || !fieldId) return;
    setError(null);
    const [permissionResult, ruleResult, defaultsResult, alertResult] = await Promise.all([
      supabase.rpc('has_farm_permission', { p_farm_id: farmId, p_permission: 'farm.alert_rules.manage' }),
      supabase.from('field_weather_protection_rules')
        .select('rain_enabled,rain_threshold_mm,rain_window_minutes,wind_enabled,wind_threshold_kmh,wind_recovery_kmh,wind_recovery_minutes,rain_uses_farm_defaults,wind_uses_farm_defaults')
        .eq('farm_id', farmId).eq('field_id', fieldId).maybeSingle(),
      supabase.from('farm_weather_protection_defaults')
        .select('rain_enabled,rain_threshold_mm,rain_window_minutes,wind_enabled,wind_threshold_kmh,wind_recovery_kmh,wind_recovery_minutes')
        .eq('farm_id', farmId).maybeSingle(),
      supabase.from('alerts')
        .select('id,severity,title,summary,last_occurred_at')
        .eq('farm_id', farmId)
        .eq('source_type', 'field')
        .eq('status', 'open')
        .eq('context->>field_id', fieldId)
        .order('last_occurred_at', { ascending: false })
        .limit(5),
    ]);
    if (permissionResult.error) setCanManage(false);
    else setCanManage(permissionResult.data === true);
    if (defaultsResult.error) setError(defaultsResult.error.message);
    const defaults = defaultsResult.data ? {
      rain_enabled: defaultsResult.data.rain_enabled,
      rain_threshold_mm: String(defaultsResult.data.rain_threshold_mm),
      rain_window_minutes: String(defaultsResult.data.rain_window_minutes),
      wind_enabled: defaultsResult.data.wind_enabled,
      wind_threshold_kmh: String(defaultsResult.data.wind_threshold_kmh),
      wind_recovery_kmh: String(defaultsResult.data.wind_recovery_kmh),
      wind_recovery_minutes: String(defaultsResult.data.wind_recovery_minutes),
    } : DEFAULT_RULES;
    if (ruleResult.error) setError(current => current || ruleResult.error.message);
    else if (ruleResult.data) {
      const rainInherited = ruleResult.data.rain_uses_farm_defaults === true;
      const windInherited = ruleResult.data.wind_uses_farm_defaults === true;
      setRainUsesFarmDefaults(rainInherited);
      setWindUsesFarmDefaults(windInherited);
      setStoredRules({
        rain_enabled: ruleResult.data.rain_enabled,
        rain_threshold_mm: String(ruleResult.data.rain_threshold_mm),
        rain_window_minutes: String(ruleResult.data.rain_window_minutes),
        wind_enabled: ruleResult.data.wind_enabled,
        wind_threshold_kmh: String(ruleResult.data.wind_threshold_kmh),
        wind_recovery_kmh: String(ruleResult.data.wind_recovery_kmh),
        wind_recovery_minutes: String(ruleResult.data.wind_recovery_minutes),
      });
      setRules({
        rain_enabled: rainInherited ? defaults.rain_enabled : ruleResult.data.rain_enabled,
        rain_threshold_mm: rainInherited ? defaults.rain_threshold_mm : String(ruleResult.data.rain_threshold_mm),
        rain_window_minutes: rainInherited ? defaults.rain_window_minutes : String(ruleResult.data.rain_window_minutes),
        wind_enabled: windInherited ? defaults.wind_enabled : ruleResult.data.wind_enabled,
        wind_threshold_kmh: windInherited ? defaults.wind_threshold_kmh : String(ruleResult.data.wind_threshold_kmh),
        wind_recovery_kmh: windInherited ? defaults.wind_recovery_kmh : String(ruleResult.data.wind_recovery_kmh),
        wind_recovery_minutes: windInherited ? defaults.wind_recovery_minutes : String(ruleResult.data.wind_recovery_minutes),
      });
    } else {
      setRainUsesFarmDefaults(true);
      setWindUsesFarmDefaults(true);
      setStoredRules(defaults);
      setRules(defaults);
    }
    if (alertResult.error) {
      setError(current => current || alertResult.error.message);
    } else {
      setAlerts(alertResult.data ?? []);
    }
    setLoading(false);
  }, [farmId, fieldId]);

  useEffect(() => {
    let active = true;
    const run = async () => { if (active) await load(); };
    run();
    const interval = setInterval(async () => {
      if (!active) return;
      const { data, error: alertError } = await supabase.from('alerts')
        .select('id,severity,title,summary,last_occurred_at')
        .eq('farm_id', farmId)
        .eq('source_type', 'field')
        .eq('status', 'open')
        .eq('context->>field_id', fieldId)
        .order('last_occurred_at', { ascending: false })
        .limit(5);
      if (active && !alertError) setAlerts(data ?? []);
    }, 60000);
    return () => { active = false; clearInterval(interval); };
  }, [load]);

  const update = (key, value) => {
    setSaved(false);
    setRules(current => ({ ...current, [key]: value }));
  };

  const updateSource = async (measurement, enabled) => {
    if (!canManage || sourceSaving) return;
    setSourceSaving(true);
    setError(null);
    setSaved(false);
    const { error: sourceError } = await supabase.rpc('set_field_weather_protection_inheritance', {
      p_farm_id: farmId,
      p_field_id: fieldId,
      p_rain_uses_farm_defaults: measurement === 'rain' ? enabled : rainUsesFarmDefaults,
      p_wind_uses_farm_defaults: measurement === 'wind' ? enabled : windUsesFarmDefaults,
    });
    setSourceSaving(false);
    if (sourceError) {
      setError(sourceError.message);
      return;
    }
    await load();
  };

  const save = async () => {
    const rainThreshold = Number(rules.rain_threshold_mm);
    const rainWindow = Number(rules.rain_window_minutes);
    const windThreshold = Number(rules.wind_threshold_kmh);
    const windRecovery = Number(rules.wind_recovery_kmh);
    const windRecoveryMinutes = Number(rules.wind_recovery_minutes);
    if (!Number.isFinite(rainThreshold) || rainThreshold < 0.1 || rainThreshold > 1000
      || !Number.isInteger(rainWindow) || rainWindow < 15 || rainWindow > 1440
      || !Number.isFinite(windThreshold) || windThreshold < 1 || windThreshold > 150
      || !Number.isFinite(windRecovery) || windRecovery < 0 || windRecovery >= windThreshold
      || !Number.isInteger(windRecoveryMinutes) || windRecoveryMinutes < 5 || windRecoveryMinutes > 60) {
      setError('Ελέγξτε τα όρια: βροχή 0,1–1000 mm και 15–1440 λεπτά, άνεμος 1–150 km/h και επαναφορά κάτω από το όριο.');
      return;
    }
    if (rules.rain_enabled && !rainSensor) {
      setError('Δεν υπάρχει συνδεδεμένος αισθητήρας βροχόπτωσης σε αυτό το χωράφι.');
      return;
    }
    if (rules.wind_enabled && !windSensor) {
      setError('Δεν υπάρχει συνδεδεμένος αισθητήρας ανέμου σε αυτό το χωράφι.');
      return;
    }
    setSaving(true);
    setError(null);
    setSaved(false);
    const { error: saveError } = await supabase.rpc('save_field_weather_protection_rules', {
      p_farm_id: farmId,
      p_field_id: fieldId,
      p_rain_enabled: rainUsesFarmDefaults ? storedRules.rain_enabled : rules.rain_enabled,
      p_rain_threshold_mm: rainUsesFarmDefaults ? Number(storedRules.rain_threshold_mm) : rainThreshold,
      p_rain_window_minutes: rainUsesFarmDefaults ? Number(storedRules.rain_window_minutes) : rainWindow,
      p_wind_enabled: windUsesFarmDefaults ? storedRules.wind_enabled : rules.wind_enabled,
      p_wind_threshold_kmh: windUsesFarmDefaults ? Number(storedRules.wind_threshold_kmh) : windThreshold,
      p_wind_recovery_kmh: windUsesFarmDefaults ? Number(storedRules.wind_recovery_kmh) : windRecovery,
      p_wind_recovery_minutes: windUsesFarmDefaults ? Number(storedRules.wind_recovery_minutes) : windRecoveryMinutes,
    });
    setSaving(false);
    if (saveError) {
      setError(saveError.message);
      return;
    }
    setSaved(true);
    await load();
  };

  if (loading) return <View style={styles.loading}><ActivityIndicator color={Colors.primary} /><Text style={styles.helper}>Φόρτωση ρυθμίσεων αυτοματισμών…</Text></View>;

  return (
    <View style={styles.container}>
      <View style={styles.intro}>
        <Text style={styles.introTitle}>Προστασία από καιρικές συνθήκες</Text>
        <Text style={styles.helper}>Οι κανόνες παρακολουθούν τις ενδείξεις του συγκεκριμένου χωραφιού και δημιουργούν ειδοποιήσεις. Δεν ελέγχουν την πομόνα και δεν διακόπτουν το πότισμα.</Text>
      </View>

      <View style={styles.sensorRow}>
        <SensorStatus sensor={rainSensor} label="Βροχόμετρο" unit="mm" />
        <SensorStatus sensor={windSensor} label="Άνεμος" unit="km/h" />
      </View>

      <View style={styles.ruleCard}>
        <RuleHeader
          title="Βροχόπτωση"
          description="Άθροισμα βροχής μέσα σε χρονικό παράθυρο"
          enabled={rules.rain_enabled}
          onToggle={value => update('rain_enabled', value)}
          disabled={!canManage || (!rainSensor && !rules.rain_enabled)}
          usesFarmDefaults={rainUsesFarmDefaults}
          onSourceToggle={value => updateSource('rain', value)}
          sourceDisabled={!canManage || sourceSaving}
        />
        {rules.rain_enabled ? (
          <View style={styles.settings}>
            <NumberSetting label="Όριο βροχής" value={rules.rain_threshold_mm} onChangeText={value => update('rain_threshold_mm', value)} unit="mm" disabled={!canManage} />
            <NumberSetting label="Χρονικό παράθυρο" value={rules.rain_window_minutes} onChangeText={value => update('rain_window_minutes', value)} unit="λεπτά" disabled={!canManage} />
          </View>
        ) : null}
      </View>

      <View style={styles.ruleCard}>
        <RuleHeader
          title="Ισχυρός άνεμος"
          description="Ειδοποίηση όταν η ταχύτητα ξεπεράσει το όριο"
          enabled={rules.wind_enabled}
          onToggle={value => update('wind_enabled', value)}
          disabled={!canManage || (!windSensor && !rules.wind_enabled)}
          usesFarmDefaults={windUsesFarmDefaults}
          onSourceToggle={value => updateSource('wind', value)}
          sourceDisabled={!canManage || sourceSaving}
        />
        {rules.wind_enabled ? (
          <View style={styles.settings}>
            <NumberSetting label="Όριο ανέμου" value={rules.wind_threshold_kmh} onChangeText={value => update('wind_threshold_kmh', value)} unit="km/h" disabled={!canManage} />
            <NumberSetting label="Όριο επαναφοράς" value={rules.wind_recovery_kmh} onChangeText={value => update('wind_recovery_kmh', value)} unit="km/h" disabled={!canManage} />
            <NumberSetting label="Χρόνος επαναφοράς" value={rules.wind_recovery_minutes} onChangeText={value => update('wind_recovery_minutes', value)} unit="λεπτά" disabled={!canManage} />
            <Text style={styles.helper}>Η ειδοποίηση κλείνει αφού καταγραφούν τουλάχιστον δύο έγκυρες μετρήσεις κάτω από το όριο επαναφοράς σε αυτό το διάστημα.</Text>
          </View>
        ) : null}
      </View>

      {!canManage ? <Text style={styles.helper}>Η επεξεργασία κανόνων απαιτεί δικαίωμα διαχείρισης ειδοποιήσεων (Manager).</Text> : null}
      {(!rainSensor || !windSensor) ? <Text style={styles.helper}>Οι κανόνες ενεργοποιούνται μόνο όταν υπάρχει αντίστοιχος αισθητήρας συνδεδεμένος στο χωράφι.</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {saved ? <Text style={styles.success}>Οι ρυθμίσεις αποθηκεύτηκαν.</Text> : null}
      {canManage ? (
        <Pressable onPress={save} disabled={saving} style={({ pressed }) => [styles.saveButton, pressed && styles.pressed, saving && styles.disabled]}>
          {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.saveButtonText}>Αποθήκευση αυτοματισμών</Text>}
        </Pressable>
      ) : null}

      <View style={styles.alertSection}>
        <Text style={styles.alertHeading}>Ενεργές ειδοποιήσεις καιρού</Text>
        {alerts.length ? alerts.map(alert => (
          <View key={alert.id} style={styles.alertCard}>
            <Text style={styles.alertTitle}>{alert.title}</Text>
            <Text style={styles.alertSummary}>{alert.summary}</Text>
            <Text style={styles.alertTime}>{formatTime(alert.last_occurred_at)}</Text>
          </View>
        )) : <Text style={styles.helper}>Δεν υπάρχουν ενεργές ειδοποιήσεις καιρού για αυτό το χωράφι.</Text>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 10 },
  intro: { backgroundColor: Colors.white, borderRadius: 12, padding: 14, gap: 5 },
  introTitle: { color: Colors.text, fontSize: 14, fontWeight: '800' },
  helper: { color: Colors.subtle, fontSize: 11, lineHeight: 16 },
  sensorRow: { flexDirection: 'row', gap: 8 },
  sensorStatus: { flex: 1, minWidth: 0, backgroundColor: Colors.white, borderRadius: 11, padding: 11 },
  sensorStatusTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  sensorLabel: { color: Colors.subtle, fontSize: 10, fontWeight: '700' },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  sensorValue: { color: Colors.text, fontSize: 18, fontWeight: '800', marginTop: 6 },
  sensorMeta: { color: Colors.subtle, fontSize: 9, lineHeight: 13, marginTop: 3 },
  ruleCard: { backgroundColor: Colors.white, borderRadius: 12, padding: 13, gap: 9 },
  ruleBlock: { gap: 8 },
  ruleHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sourceRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: Colors.background },
  sourceText: { flex: 1, gap: 2 },
  sourceTitle: { color: Colors.text, fontSize: 11, fontWeight: '700' },
  ruleHeaderText: { flex: 1, gap: 3 },
  ruleTitle: { color: Colors.text, fontSize: 13, fontWeight: '800' },
  ruleDescription: { color: Colors.subtle, fontSize: 10, lineHeight: 14 },
  settings: { borderTopWidth: 1, borderTopColor: Colors.background, paddingTop: 8, gap: 8 },
  settingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 38 },
  settingLabel: { color: Colors.text, fontSize: 11, fontWeight: '600', flex: 1 },
  inputWrap: { minWidth: 100, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', backgroundColor: Colors.background, borderRadius: 8, paddingHorizontal: 8 },
  input: { minWidth: 42, paddingVertical: 7, paddingHorizontal: 4, color: Colors.text, fontSize: 13, fontWeight: '800', textAlign: 'right' },
  inputUnit: { color: Colors.subtle, fontSize: 10, marginLeft: 5 },
  saveButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primary, borderRadius: 10, paddingHorizontal: 14 },
  saveButtonText: { color: '#fff', fontSize: 12, fontWeight: '800' },
  disabled: { opacity: 0.55 },
  pressed: { opacity: 0.75 },
  error: { color: Colors.warning, fontSize: 11, lineHeight: 16 },
  success: { color: Colors.success, fontSize: 11, fontWeight: '700' },
  alertSection: { gap: 7, paddingTop: 3 },
  alertHeading: { color: Colors.text, fontSize: 12, fontWeight: '800' },
  alertCard: { backgroundColor: '#fff5e8', borderRadius: 10, padding: 11, gap: 4 },
  alertTitle: { color: Colors.text, fontSize: 12, fontWeight: '800' },
  alertSummary: { color: Colors.text, fontSize: 11, lineHeight: 16 },
  alertTime: { color: Colors.subtle, fontSize: 9 },
});
