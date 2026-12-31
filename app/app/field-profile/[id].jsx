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

const IRRIGATION_TYPES = [
  { label: 'Drip', value: 'drip' },
  { label: 'Sprinkler', value: 'sprinkler' },
  { label: 'Water gun', value: 'water_gun' },
  { label: 'Other', value: 'other' },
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
  name: '', area: '', crop: '', variety: '', irrigation: '',
  owner: '', rented: 'false', renter: '', taxRef: '', agrotikoCode: '', notes: '',
};

export default function EditFieldProfileScreen() {
  const appAlert = useAppAlert();
  const { id } = useLocalSearchParams();
  const fieldId = Array.isArray(id) ? id[0] : id;
  const router = useRouter();
  const { activeFarm, loading: farmLoading } = useFarm();
  const [values, setValues] = useState(EMPTY);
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
      if (!activeFarm?.id || !fieldId) {
        setCanManage(false);
        setChecking(false);
        setLoading(false);
        return;
      }

      const [permission, fieldResult] = await Promise.all([
        supabase.rpc('has_farm_permission', {
          p_farm_id: activeFarm.id,
          p_permission: 'farm.structure.manage',
        }),
        supabase.from('fields')
          .select('id,name,area_stremma,crop_type,seed_variety,irrigation_type,owner_name,is_rented,renter_name,tax_declaration_ref,agrotiko_code,notes')
          .eq('farm_id', activeFarm.id)
          .eq('id', fieldId)
          .is('archived_at', null)
          .maybeSingle(),
      ]);

      if (cancelled) return;
      const allowed = !permission.error && Boolean(permission.data);
      setCanManage(allowed);
      setChecking(false);
      if (fieldResult.error || !fieldResult.data) {
        setLoadError(fieldResult.error?.message || 'This field is not available in the active farm.');
      } else {
        const field = fieldResult.data;
        setValues({
          name: field.name ?? '',
          area: field.area_stremma == null ? '' : String(field.area_stremma),
          crop: field.crop_type ?? '',
          variety: field.seed_variety ?? '',
          irrigation: field.irrigation_type ?? '',
          owner: field.owner_name ?? '',
          rented: field.is_rented ? 'true' : 'false',
          renter: field.renter_name ?? '',
          taxRef: field.tax_declaration_ref ?? '',
          agrotikoCode: field.agrotiko_code ?? '',
          notes: field.notes ?? '',
        });
      }
      setLoading(false);
    }
    load();
    return () => { cancelled = true; };
  }, [activeFarm?.id, fieldId]);

  const save = useCallback(async () => {
    if (!activeFarm?.id || !fieldId || !canManage || saving) return;
    if (!values.name.trim()) {
      appAlert('Name required', 'Enter a field name before saving.');
      return;
    }
    const area = values.area.trim() ? Number(values.area.replace(',', '.')) : null;
    if (area !== null && (!Number.isFinite(area) || area <= 0)) {
      appAlert('Invalid area', 'Area must be a positive number of στρέμματα.');
      return;
    }

    setSaving(true);
    try {
      const { error } = await supabase.rpc('update_farm_field_profile', {
        p_farm_id: activeFarm.id,
        p_field_id: fieldId,
        p_name: values.name.trim(),
        p_area_stremma: area,
        p_crop_type: values.crop.trim() || null,
        p_seed_variety: values.variety.trim() || null,
        p_irrigation_type: values.irrigation || null,
        p_owner_name: values.owner.trim() || null,
        p_is_rented: values.rented === 'true',
        p_renter_name: values.rented === 'true' ? (values.renter.trim() || null) : null,
        p_tax_declaration_ref: values.taxRef.trim() || null,
        p_agrotiko_code: values.agrotikoCode.trim() || null,
        p_notes: values.notes.trim() || null,
      });
      if (error) throw error;
      appAlert('Field updated', 'The field profile has been saved.', [
        { text: 'OK', onPress: () => router.back() },
      ]);
    } catch (error) {
      appAlert('Could not save field', error.message || 'Please review the details and try again.');
    } finally {
      setSaving(false);
    }
  }, [activeFarm?.id, fieldId, canManage, saving, values, router]);

  if (farmLoading || checking || loading) {
    return <SafeAreaView style={styles.safe}><View style={styles.center}>
      <ActivityIndicator color={Colors.primary} />
      <Text style={styles.muted}>Loading field profile…</Text>
    </View></SafeAreaView>;
  }

  if (!canManage || loadError) {
    return <SafeAreaView style={styles.safe}>
      <View style={styles.content}>
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Back</Text></Pressable>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{!canManage ? 'Owner or Manager permission required' : 'Field unavailable'}</Text>
          <Text style={styles.muted}>{!canManage
            ? 'Editing field structure requires the Owner or Manager role.'
            : loadError}</Text>
        </View>
      </View>
    </SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Back</Text></Pressable>
        <Text style={styles.title}>Edit field profile</Text>
        <Text style={styles.subtitle}>{activeFarm?.name}</Text>
        <View style={styles.card}>
          <Field label="Field name *" value={values.name} onChangeText={v => set('name', v)} />
          <Field label="Area (στρέμματα)" value={values.area} onChangeText={v => set('area', v)} keyboardType="decimal-pad" />
          <Field label="Crop" value={values.crop} onChangeText={v => set('crop', v)} />
          <Field label="Seed variety" value={values.variety} onChangeText={v => set('variety', v)} />
          <Choice label="Irrigation type" options={IRRIGATION_TYPES} value={values.irrigation} onChange={v => set('irrigation', v)} />
          <Field label="Owner" value={values.owner} onChangeText={v => set('owner', v)} />
          <Choice label="Ownership" options={[{ label: 'Owned', value: 'false' }, { label: 'Rented', value: 'true' }]} value={values.rented} onChange={v => set('rented', v)} />
          {values.rented === 'true' ? <Field label="Renter" value={values.renter} onChangeText={v => set('renter', v)} /> : null}
          <Field label="Tax declaration reference" value={values.taxRef} onChangeText={v => set('taxRef', v)} />
          <Field label="Agricultural code" value={values.agrotikoCode} onChangeText={v => set('agrotikoCode', v)} />
          <Field label="Notes" value={values.notes} onChangeText={v => set('notes', v)} multiline />
          <Pressable style={[styles.saveButton, saving && styles.disabled]} onPress={save} disabled={saving}>
            {saving ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.saveText}>Save field profile</Text>}
          </Pressable>
        </View>
        <Text style={styles.footnote}>The physical station connection and manual-valve attachments are managed separately and are not changed here.</Text>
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
