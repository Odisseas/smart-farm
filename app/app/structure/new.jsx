import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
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

const IRRIGATION_TYPES = [
  { label: 'Στάγδην', value: 'drip' },
  { label: 'Καταιονισμός', value: 'sprinkler' },
  { label: 'Κανόνι νερού', value: 'water_gun' },
  { label: 'Άλλο', value: 'other' },
];
const POWER_SOURCES = [
  { label: 'Δίκτυο', value: 'grid' },
  { label: 'Γεννήτρια', value: 'generator' },
  { label: 'Ηλιακή ενέργεια', value: 'solar' },
  { label: 'Άλλο', value: 'other' },
];

function Field({ label, value, onChangeText, placeholder, keyboardType, multiline }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder ?? label}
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

export default function CreateStructureScreen() {
  const appAlert = useAppAlert();
  const { kind, stationId } = useLocalSearchParams();
  const isField = kind === 'field';
  const isStation = kind === 'station';
  const isJunction = kind === 'junction';
  const router = useRouter();
  const { activeFarm } = useFarm();
  const [canManage, setCanManage] = useState(false);
  const [checking, setChecking] = useState(true);
  const [saving, setSaving] = useState(false);
  const [stationName, setStationName] = useState('');
  const [values, setValues] = useState({
    name: '', area: '', crop: '', variety: '', irrigation: '', owner: '', declarant: '', rented: 'owned', renter: '', taxRef: '', agrotikoCode: '',
    location: '', latitude: '', longitude: '', power: '', pump: '', reel: '', notes: '',
  });

  useEffect(() => {
    let cancelled = false;
    async function checkPermission() {
      if (!activeFarm?.id) {
        setCanManage(false);
        setChecking(false);
        return;
      }
      const { data, error } = await supabase.rpc('has_farm_permission', {
        p_farm_id: activeFarm.id,
        p_permission: 'farm.structure.manage',
      });
      if (!cancelled) {
        setCanManage(!error && Boolean(data));
        setChecking(false);
      }
    }
    checkPermission();
    return () => { cancelled = true; };
  }, [activeFarm?.id]);

  useEffect(() => {
    let cancelled = false;
    async function loadStation() {
      if (!isJunction || !activeFarm?.id || !stationId) return;
      const { data, error } = await supabase.from('pump_stations')
        .select('name')
        .eq('farm_id', activeFarm.id)
        .eq('id', stationId)
        .is('archived_at', null)
        .maybeSingle();
      if (!cancelled) setStationName(error ? '' : (data?.name ?? ''));
    }
    loadStation();
    return () => { cancelled = true; };
  }, [activeFarm?.id, isJunction, stationId]);

  const set = useCallback((key, value) => {
    setValues(current => ({ ...current, [key]: value }));
  }, []);

  const save = useCallback(async () => {
    if (!activeFarm?.id || !canManage || saving) return;
    if (!values.name.trim()) {
      appAlert('Απαιτείται ονομασία', 'Συμπλήρωσε μια ονομασία πριν από την αποθήκευση.');
      return;
    }
    setSaving(true);
    try {
      let rpc;
      let args;
      if (isField) {
        const area = values.area.trim() ? Number(values.area.replace(',', '.')) : null;
        if (area !== null && (!Number.isFinite(area) || area <= 0)) {
          throw new Error('Η έκταση πρέπει να είναι θετικός αριθμός στρεμμάτων.');
        }
        rpc = 'create_farm_field_profile';
        args = {
          p_farm_id: activeFarm.id,
          p_name: values.name.trim(),
          p_area_stremma: area,
          p_crop_type: values.crop.trim() || null,
          p_seed_variety: values.variety.trim() || null,
          p_irrigation_type: values.irrigation || null,
          p_owner_name: values.owner.trim() || null,
          p_declarant_name: values.declarant.trim() || null,
          p_is_rented: values.rented === 'rented',
          p_renter_name: values.rented === 'rented' ? (values.renter.trim() || null) : null,
          p_tax_declaration_ref: values.taxRef.trim() || null,
          p_agrotiko_code: values.agrotikoCode.trim() || null,
          p_notes: values.notes.trim() || null,
        };
      } else if (isStation) {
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
        rpc = 'create_farm_pump_station';
        args = {
          p_farm_id: activeFarm.id,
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
        if (!stationId || !stationName) throw new Error('Άνοιξε τη δημιουργία βάνας από την πομόνα στην οποία θα ανήκει.');
        rpc = 'create_farm_junction';
        args = {
          p_farm_id: activeFarm.id,
          p_station_id: stationId,
          p_name: values.name.trim(),
          p_notes: values.notes.trim() || null,
        };
      }
      const { error } = await supabase.rpc(rpc, args);
      if (error) throw error;
      appAlert(isField ? 'Το χωράφι δημιουργήθηκε' : isStation ? 'Η πομόνα δημιουργήθηκε' : 'Η βάνα δημιουργήθηκε', 'Η νέα εγγραφή προστέθηκε στην εκμετάλλευση.', [
        { text: 'OK', onPress: () => router.back() },
      ]);
    } catch (error) {
      appAlert('Δεν ήταν δυνατή η αποθήκευση', error.message || 'Έλεγξε τα στοιχεία και δοκίμασε ξανά.');
    } finally {
      setSaving(false);
    }
  }, [activeFarm?.id, canManage, isField, isStation, isJunction, stationId, stationName, router, saving, values]);

  if (checking) {
    return <SafeAreaView style={styles.safe}><View style={styles.center}><ActivityIndicator color={Colors.primary} /><Text style={styles.muted}>Έλεγχος δικαιωμάτων…</Text></View></SafeAreaView>;
  }

  if (!canManage) {
    return <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
        <Text style={styles.title}>Διαχείριση δομής</Text>
      </View>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Απαιτείται ρόλος Ιδιοκτήτη ή Διαχειριστή</Text>
        <Text style={styles.muted}>Η δημιουργία χωραφιών, πομονών και χειροκίνητων βανών απαιτεί ρόλο Ιδιοκτήτη ή Διαχειριστή.</Text>
      </View>
    </SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
        <Text style={styles.title}>{isField ? 'Προσθήκη χωραφιού' : isStation ? 'Προσθήκη πομόνας' : 'Προσθήκη χειροκίνητης βάνας'}</Text>
        <Text style={styles.subtitle}>{activeFarm?.name}</Text>
        <View style={styles.card}>
          <Field label="Ονομασία *" value={values.name} onChangeText={v => set('name', v)} />
          {isField ? (
            <>
              <Field label="Έκταση (στρέμματα)" value={values.area} onChangeText={v => set('area', v)} keyboardType="decimal-pad" />
              <Field label="Καλλιέργεια" value={values.crop} onChangeText={v => set('crop', v)} />
              <Field label="Ποικιλία σπόρου" value={values.variety} onChangeText={v => set('variety', v)} />
              <Choice label="Τύπος άρδευσης" options={IRRIGATION_TYPES} value={values.irrigation} onChange={v => set('irrigation', v)} />
              <Field label="Ιδιοκτήτης" value={values.owner} onChangeText={v => set('owner', v)} />
              <Field label="Δηλώνων στην ΑΑΔΕ" value={values.declarant} onChangeText={v => set('declarant', v)} />
              <Choice label="Ιδιοκτησιακό καθεστώς" options={[{ label: 'Ιδιόκτητο', value: 'owned' }, { label: 'Μισθωμένο', value: 'rented' }]} value={values.rented} onChange={v => set('rented', v)} />
              {values.rented === 'rented' ? <Field label="Μισθωτής" value={values.renter} onChangeText={v => set('renter', v)} /> : null}
              <Field label="Αναφορά φορολογικής δήλωσης" value={values.taxRef} onChangeText={v => set('taxRef', v)} />
              <Field label="Αγροτικός κωδικός" value={values.agrotikoCode} onChangeText={v => set('agrotikoCode', v)} />
            </>
          ) : isStation ? (
            <>
              <Field label="Σημειώσεις τοποθεσίας" value={values.location} onChangeText={v => set('location', v)} />
              <Field label="Γεωγραφικό πλάτος (προαιρετικό)" value={values.latitude} onChangeText={v => set('latitude', v)} keyboardType="decimal-pad" />
              <Field label="Γεωγραφικό μήκος (προαιρετικό)" value={values.longitude} onChangeText={v => set('longitude', v)} keyboardType="decimal-pad" />
              <Choice label="Πηγή τροφοδοσίας" options={POWER_SOURCES} value={values.power} onChange={v => set('power', v)} />
              <Field label="Μοντέλο αντλίας" value={values.pump} onChangeText={v => set('pump', v)} />
              <Field label="Μοντέλο καρουλιού" value={values.reel} onChangeText={v => set('reel', v)} />
            </>
          ) : (
            <Text style={styles.muted}>Πομόνα: {stationName || 'Δεν βρέθηκε πομόνα'}</Text>
          )}
          <Field label="Σημειώσεις" value={values.notes} onChangeText={v => set('notes', v)} multiline />
          <Pressable style={[styles.saveButton, (saving || (isJunction && !stationName)) && styles.disabled]} onPress={save} disabled={saving || (isJunction && !stationName)}>
            {saving ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.saveText}>Δημιουργία {isField ? 'χωραφιού' : isStation ? 'πομόνας' : 'βάνας'}</Text>}
          </Pressable>
        </View>
        <Text style={styles.footnote}>Αυτό δημιουργεί μόνο εγγραφή καταλόγου. Η καταχώριση χειροκίνητης βάνας δεν την ενεργοποιεί ούτε επιβεβαιώνει τη φυσική της θέση.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 36 },
  header: { padding: 16 },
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
