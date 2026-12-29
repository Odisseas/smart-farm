import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { useFarm } from '../../context/FarmContext';
import { supabase } from '../../lib/supabase';

const POWER_SOURCES = [
  { label: 'Δίκτυο', value: 'grid' },
  { label: 'Γεννήτρια', value: 'generator' },
  { label: 'Ηλιακή ενέργεια', value: 'solar' },
  { label: 'Άλλο', value: 'other' },
];

function Field({ label, value, onChangeText, keyboardType, multiline }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={label}
        placeholderTextColor={Colors.subtle}
        keyboardType={keyboardType ?? 'default'}
        multiline={multiline}
        style={[styles.input, multiline && styles.multiline]}
      />
    </View>
  );
}

function Choice({ label, options, value, onChange }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.choices}>
        {options.map(option => (
          <Pressable
            key={option.value}
            onPress={() => onChange(value === option.value ? '' : option.value)}
            style={[styles.choice, value === option.value && styles.choiceActive]}
          >
            <Text style={[styles.choiceText, value === option.value && styles.choiceTextActive]}>{option.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const EMPTY = {
  name: '', location: '', latitude: '', longitude: '', power: '',
  pump: '', reel: '', notes: '',
};

export default function EditStructureProfileScreen() {
  const { kind, id } = useLocalSearchParams();
  const recordKind = Array.isArray(kind) ? kind[0] : kind;
  const recordId = Array.isArray(id) ? id[0] : id;
  const isStation = recordKind === 'station';
  const isJunction = recordKind === 'junction';
  const router = useRouter();
  const { activeFarm, loading: farmLoading } = useFarm();
  const [values, setValues] = useState(EMPTY);
  const [stationName, setStationName] = useState('');
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(true);
  const [canManage, setCanManage] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');

  const set = useCallback((key, value) => {
    setValues(current => ({ ...current, [key]: value }));
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!activeFarm?.id || !recordId || (!isStation && !isJunction)) {
        setChecking(false);
        setLoading(false);
        setLoadError('Το αντλιοστάσιο ή η βάνα δεν είναι διαθέσιμα.');
        return;
      }

      const permissionPromise = supabase.rpc('has_farm_permission', {
        p_farm_id: activeFarm.id,
        p_permission: 'farm.structure.manage',
      });
      const recordPromise = isStation
        ? supabase.from('pump_stations')
          .select('id,name,location_notes,latitude,longitude,power_source,pump_model,reel_model,notes')
          .eq('farm_id', activeFarm.id)
          .eq('id', recordId)
          .is('archived_at', null)
          .maybeSingle()
        : supabase.from('junctions')
          .select('id,name,notes,station_id,retired_at')
          .eq('farm_id', activeFarm.id)
          .eq('id', recordId)
          .is('retired_at', null)
          .maybeSingle();

      const [permission, recordResult] = await Promise.all([permissionPromise, recordPromise]);
      if (cancelled) return;

      setCanManage(!permission.error && Boolean(permission.data));
      setChecking(false);
      if (recordResult.error || !recordResult.data) {
        setLoadError(recordResult.error?.message || 'Η εγγραφή δεν είναι διαθέσιμη στην ενεργή εκμετάλλευση.');
      } else if (isStation) {
        const station = recordResult.data;
        setValues({
          name: station.name ?? '',
          location: station.location_notes ?? '',
          latitude: station.latitude == null ? '' : String(station.latitude),
          longitude: station.longitude == null ? '' : String(station.longitude),
          power: station.power_source ?? '',
          pump: station.pump_model ?? '',
          reel: station.reel_model ?? '',
          notes: station.notes ?? '',
        });
      } else {
        const junction = recordResult.data;
        const { data: station, error: stationError } = await supabase.from('pump_stations')
          .select('name')
          .eq('farm_id', activeFarm.id)
          .eq('id', junction.station_id)
          .maybeSingle();
        if (cancelled) return;
        if (stationError) setLoadError(stationError.message);
        setStationName(station?.name ?? 'Άγνωστο αντλιοστάσιο');
        setValues(current => ({
          ...current,
          name: junction.name ?? '',
          notes: junction.notes ?? '',
        }));
      }
      setLoading(false);
    }
    load().catch(error => {
      if (!cancelled) {
        setLoadError(error.message || 'Could not load this profile.');
        setChecking(false);
        setLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [activeFarm?.id, recordId, isStation, isJunction]);

  const save = useCallback(async () => {
    if (!activeFarm?.id || !recordId || !canManage || saving) return;
    if (!values.name.trim()) {
      Alert.alert('Απαιτείται ονομασία', 'Συμπλήρωσε μια ονομασία πριν από την αποθήκευση.');
      return;
    }

    setSaving(true);
    try {
      let rpc;
      let args;
      if (isStation) {
        const latitude = values.latitude.trim() ? Number(values.latitude.replace(',', '.')) : null;
        const longitude = values.longitude.trim() ? Number(values.longitude.replace(',', '.')) : null;
        if ((latitude === null) !== (longitude === null)) {
          throw new Error('Συμπλήρωσε και το γεωγραφικό πλάτος και το μήκος ή άφησε και τα δύο κενά.');
        }
        if (latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) {
          throw new Error('Το γεωγραφικό πλάτος πρέπει να είναι μεταξύ -90 και 90.');
        }
        if (longitude !== null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)) {
          throw new Error('Το γεωγραφικό μήκος πρέπει να είναι μεταξύ -180 και 180.');
        }
        rpc = 'update_farm_pump_station_profile';
        args = {
          p_farm_id: activeFarm.id,
          p_station_id: recordId,
          p_name: values.name.trim(),
          p_location_notes: values.location.trim() || null,
          p_latitude: latitude,
          p_longitude: longitude,
          p_power_source: values.power || null,
          p_pump_model: values.pump.trim() || null,
          p_reel_model: values.reel.trim() || null,
          p_notes: values.notes.trim() || null,
        };
      } else {
        rpc = 'update_farm_junction_profile';
        args = {
          p_farm_id: activeFarm.id,
          p_junction_id: recordId,
          p_name: values.name.trim(),
          p_notes: values.notes.trim() || null,
        };
      }

      const { error } = await supabase.rpc(rpc, args);
      if (error) throw error;
      Alert.alert(isStation ? 'Το αντλιοστάσιο ενημερώθηκε' : 'Η βάνα ενημερώθηκε', 'Τα στοιχεία αποθηκεύτηκαν.', [
        { text: 'OK', onPress: () => router.back() },
      ]);
    } catch (error) {
      Alert.alert('Δεν ήταν δυνατή η αποθήκευση', error.message || 'Έλεγξε τα στοιχεία και δοκίμασε ξανά.');
    } finally {
      setSaving(false);
    }
  }, [activeFarm?.id, recordId, canManage, saving, values, isStation, router]);

  if (farmLoading || checking || loading) {
    return <SafeAreaView style={styles.safe}><View style={styles.center}>
      <ActivityIndicator color={Colors.primary} />
      <Text style={styles.muted}>Φόρτωση στοιχείων…</Text>
    </View></SafeAreaView>;
  }

  if (!canManage || loadError) {
    return <SafeAreaView style={styles.safe}>
      <View style={styles.content}>
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{!canManage ? 'Απαιτείται ρόλος Ιδιοκτήτη ή Διαχειριστή' : 'Τα στοιχεία δεν είναι διαθέσιμα'}</Text>
          <Text style={styles.muted}>{!canManage
            ? 'Η επεξεργασία στοιχείων αντλιοστασίων και χειροκίνητων βανών απαιτεί ρόλο Ιδιοκτήτη ή Διαχειριστή.'
            : loadError}</Text>
        </View>
      </View>
    </SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
        <Text style={styles.title}>{isStation ? 'Επεξεργασία αντλιοστασίου' : 'Επεξεργασία χειροκίνητης βάνας'}</Text>
        <Text style={styles.subtitle}>{isStation ? activeFarm?.name : stationName}</Text>
        <View style={styles.card}>
          <Field label={isStation ? 'Ονομασία αντλιοστασίου *' : 'Ονομασία βάνας *'} value={values.name} onChangeText={v => set('name', v)} />
          {isStation ? (
            <>
              <Field label="Σημειώσεις τοποθεσίας" value={values.location} onChangeText={v => set('location', v)} />
              <Field label="Γεωγραφικό πλάτος (προαιρετικό)" value={values.latitude} onChangeText={v => set('latitude', v)} keyboardType="decimal-pad" />
              <Field label="Γεωγραφικό μήκος (προαιρετικό)" value={values.longitude} onChangeText={v => set('longitude', v)} keyboardType="decimal-pad" />
              <Choice label="Πηγή τροφοδοσίας" options={POWER_SOURCES} value={values.power} onChange={v => set('power', v)} />
              <Field label="Μοντέλο αντλίας" value={values.pump} onChangeText={v => set('pump', v)} />
              <Field label="Μοντέλο καρουλιού" value={values.reel} onChangeText={v => set('reel', v)} />
            </>
          ) : (
            <Text style={styles.muted}>Στοιχείο καταλόγου αντλιοστασίου · χειροκίνητη βάνα · η φυσική θέση δεν παρακολουθείται ούτε ελέγχεται από την εφαρμογή.</Text>
          )}
          <Field label="Σημειώσεις" value={values.notes} onChangeText={v => set('notes', v)} multiline />
          <Pressable style={[styles.saveButton, saving && styles.disabled]} onPress={save} disabled={saving}>
            {saving ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.saveText}>Αποθήκευση στοιχείων</Text>}
          </Pressable>
        </View>
        <Text style={styles.footnote}>{isStation
          ? 'This changes station description only. It does not configure safety limits or operate equipment.'
          : 'Valve labels cannot be changed while an operation is active at this station. This does not change the physical valve or its field attachments.'}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 36 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 10 },
  back: { color: Colors.primary, fontWeight: '700', marginBottom: 12 },
  title: { color: Colors.text, fontSize: 25, fontWeight: '800' },
  subtitle: { color: Colors.subtle, marginTop: 4, marginBottom: 14 },
  card: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginTop: 12 },
  cardTitle: { color: Colors.text, fontSize: 16, fontWeight: '800', marginBottom: 6 },
  field: { marginBottom: 14 },
  label: { color: Colors.text, fontSize: 12, fontWeight: '700', marginBottom: 6 },
  input: { borderWidth: 1, borderColor: Colors.offline, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 10, color: Colors.text, fontSize: 14, backgroundColor: Colors.background },
  multiline: { minHeight: 76, textAlignVertical: 'top' },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  choice: { borderWidth: 1, borderColor: Colors.offline, borderRadius: 18, paddingHorizontal: 11, paddingVertical: 8 },
  choiceActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  choiceText: { color: Colors.text, fontSize: 12, fontWeight: '600' },
  choiceTextActive: { color: Colors.white },
  saveButton: { backgroundColor: Colors.primary, borderRadius: 10, paddingVertical: 13, alignItems: 'center', marginTop: 8 },
  saveText: { color: Colors.white, fontSize: 14, fontWeight: '800' },
  disabled: { opacity: 0.6 },
  muted: { color: Colors.subtle, fontSize: 12, lineHeight: 18 },
  footnote: { color: Colors.subtle, fontSize: 11, lineHeight: 16, textAlign: 'center', marginTop: 14 },
});
