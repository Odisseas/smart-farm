import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useAppAlert } from '../../context/DialogContext';
import { getCachedFieldPhotoUrl } from '../../lib/fieldPhotoCache';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { useFarm } from '../../context/FarmContext';
import { supabase } from '../../lib/supabase';
import * as ImagePicker from 'expo-image-picker';

function decodeBase64ToArrayBuffer(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = String(value ?? '').replace(/[^A-Za-z0-9+/=]/g, '');
  if (!clean || clean.length % 4 !== 0) throw new Error('Δεν ήταν δυνατή η ανάγνωση των δεδομένων της φωτογραφίας.');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const bytes = new Uint8Array((clean.length / 4) * 3 - padding);
  let buffer = 0;
  let bits = 0;
  let offset = 0;
  for (const character of clean) {
    if (character === '=') break;
    const value6 = alphabet.indexOf(character);
    if (value6 < 0) continue;
    buffer = (buffer << 6) | value6;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[offset++] = (buffer >> bits) & 0xff;
    }
  }
  if (!offset) throw new Error('Η φωτογραφία δεν περιέχει δεδομένα.');
  return bytes.buffer.slice(0, offset);
}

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
  name: '', area: '', crop: '', variety: '', irrigation: '', owner: '', declarant: '', rented: 'owned',
  renter: '', taxRef: '', agrotikoCode: '', location: '', latitude: '', longitude: '',
  power: '', pump: '', reel: '', notes: '',
};

export default function EditStructureProfileScreen() {
  const appAlert = useAppAlert();
  const { kind, id } = useLocalSearchParams();
  const recordKind = Array.isArray(kind) ? kind[0] : kind;
  const recordId = Array.isArray(id) ? id[0] : id;
  const isStation = recordKind === 'station';
  const isJunction = recordKind === 'junction';
  const isField = recordKind === 'field';
  const router = useRouter();
  const { activeFarm, loading: farmLoading } = useFarm();
  const [values, setValues] = useState(EMPTY);
  const [stationName, setStationName] = useState('');
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(true);
  const [canManage, setCanManage] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [imagePath, setImagePath] = useState(null);
  const [initialImagePath, setInitialImagePath] = useState(null);
  const [imageUri, setImageUri] = useState(null);
  const [pendingPhoto, setPendingPhoto] = useState(null);

  const set = useCallback((key, value) => {
    setValues(current => ({ ...current, [key]: value }));
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!activeFarm?.id || !recordId || (!isStation && !isJunction && !isField)) {
        setChecking(false);
        setLoading(false);
        setLoadError('Το χωράφι, η πομόνα ή η βάνα δεν είναι διαθέσιμα.');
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
        : isJunction
          ? supabase.from('junctions')
            .select('id,name,notes,station_id,retired_at')
            .eq('farm_id', activeFarm.id)
            .eq('id', recordId)
            .is('retired_at', null)
            .maybeSingle()
          : supabase.from('fields')
            .select('id,name,area_stremma,crop_type,seed_variety,irrigation_type,image_path,owner_name,declarant_name,is_rented,renter_name,tax_declaration_ref,agrotiko_code,notes')
            .eq('farm_id', activeFarm.id)
            .eq('id', recordId)
            .is('archived_at', null)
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
      } else if (isJunction) {
        const junction = recordResult.data;
        const { data: station, error: stationError } = await supabase.from('pump_stations')
          .select('name')
          .eq('farm_id', activeFarm.id)
          .eq('id', junction.station_id)
          .maybeSingle();
        if (cancelled) return;
        if (stationError) setLoadError(stationError.message);
        setStationName(station?.name ?? 'Άγνωστη πομόνα');
        setValues(current => ({
          ...current,
          name: junction.name ?? '',
          notes: junction.notes ?? '',
        }));
      } else {
        const field = recordResult.data;
        setImagePath(field.image_path ?? null);
        setInitialImagePath(field.image_path ?? null);
        if (field.image_path) {
          const signedImageUrl = await getCachedFieldPhotoUrl(field.image_path);
          if (!cancelled) setImageUri(signedImageUrl);
        }
        setValues({
          ...EMPTY,
          name: field.name ?? '',
          area: field.area_stremma == null ? '' : String(field.area_stremma),
          crop: field.crop_type ?? '',
          variety: field.seed_variety ?? '',
          irrigation: field.irrigation_type ?? '',
          owner: field.owner_name ?? '',
          declarant: field.declarant_name ?? '',
          rented: field.is_rented ? 'rented' : 'owned',
          renter: field.renter_name ?? '',
          taxRef: field.tax_declaration_ref ?? '',
          agrotikoCode: field.agrotiko_code ?? '',
          notes: field.notes ?? '',
        });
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

  const choosePhoto = useCallback(async (useCamera = false) => {
    try {
      const permission = useCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        appAlert('Απαιτείται άδεια', useCamera ? 'Επίτρεψε την πρόσβαση στην κάμερα.' : 'Επίτρεψε την πρόσβαση στις φωτογραφίες.');
        return;
      }
      const result = useCamera
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], allowsEditing: true, quality: 0.82, base64: true })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, quality: 0.82, base64: true });
      if (!result.canceled && result.assets?.[0]) {
        setPendingPhoto(result.assets[0]);
        setImageUri(result.assets[0].uri);
      }
    } catch (error) {
      appAlert('Δεν ήταν δυνατή η επιλογή φωτογραφίας', error.message || 'Δοκίμασε ξανά.');
    }
  }, []);

  const save = useCallback(async () => {
    if (!activeFarm?.id || !recordId || !canManage || saving) return;
    if (!values.name.trim()) {
      appAlert('Απαιτείται ονομασία', 'Συμπλήρωσε μια ονομασία πριν από την αποθήκευση.');
      return;
    }

    setSaving(true);
    let uploadedPhotoPath = null;
    try {
      let rpc;
      let args;
      if (isField) {
        const area = values.area.trim() ? Number(values.area.replace(',', '.')) : null;
        if (area !== null && (!Number.isFinite(area) || area <= 0)) {
          throw new Error('Η έκταση πρέπει να είναι θετικός αριθμός στρεμμάτων.');
        }
        rpc = 'update_farm_field_profile';
        args = {
          p_farm_id: activeFarm.id,
          p_field_id: recordId,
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
      if (isField && (pendingPhoto || imagePath !== initialImagePath)) {
        let nextImagePath = imagePath;
        if (pendingPhoto) {
          const mimeType = pendingPhoto.mimeType || 'image/jpeg';
          const extension = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
          nextImagePath = `${activeFarm.id}/${recordId}/${Date.now()}.${extension}`;
          if (!pendingPhoto.base64) throw new Error('Δεν ήταν διαθέσιμα τα δεδομένα της επιλεγμένης φωτογραφίας. Επιλέξτε ξανά τη φωτογραφία.');
          const imageData = decodeBase64ToArrayBuffer(pendingPhoto.base64);
          const { error: uploadError } = await supabase.storage.from('field-photos').upload(nextImagePath, imageData, { contentType: mimeType, upsert: false });
          if (uploadError) throw uploadError;
          uploadedPhotoPath = nextImagePath;
        }
        const { error: imageError } = await supabase.rpc('update_farm_field_image', { p_farm_id: activeFarm.id, p_field_id: recordId, p_image_path: nextImagePath });
        if (imageError) throw imageError;
        if (initialImagePath && initialImagePath !== nextImagePath) await supabase.storage.from('field-photos').remove([initialImagePath]);
      }
      appAlert(isField ? 'Το χωράφι ενημερώθηκε' : isStation ? 'Η πομόνα ενημερώθηκε' : 'Η βάνα ενημερώθηκε', 'Τα στοιχεία αποθηκεύτηκαν.', [
        { text: 'OK', onPress: () => router.back() },
      ]);
    } catch (error) {
      if (uploadedPhotoPath) await supabase.storage.from('field-photos').remove([uploadedPhotoPath]);
      appAlert('Δεν ήταν δυνατή η αποθήκευση', error.message || 'Έλεγξε τα στοιχεία και δοκίμασε ξανά.');
    } finally {
      setSaving(false);
    }
  }, [activeFarm?.id, recordId, canManage, saving, values, isField, isStation, router, pendingPhoto, imagePath, initialImagePath]);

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
          <Text style={styles.cardTitle}>{!canManage ? 'Απαιτείται δικαίωμα διαχείρισης δομής' : 'Τα στοιχεία δεν είναι διαθέσιμα'}</Text>
          <Text style={styles.muted}>{!canManage
            ? 'Η επεξεργασία χωραφιών, πομονών και χειροκίνητων βανών απαιτεί δικαίωμα διαχείρισης δομής.'
            : loadError}</Text>
        </View>
      </View>
    </SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
        <Text style={styles.title}>{isField ? 'Επεξεργασία χωραφιού' : isStation ? 'Επεξεργασία πομόνας' : 'Επεξεργασία χειροκίνητης βάνας'}</Text>
        <Text style={styles.subtitle}>{isJunction ? stationName : activeFarm?.name}</Text>
        <View style={styles.card}>
          <Field label={isField ? 'Ονομασία χωραφιού *' : isStation ? 'Ονομασία πομόνας *' : 'Ονομασία βάνας *'} value={values.name} onChangeText={v => set('name', v)} />
          {isField ? (
            <>
              <View style={styles.photoField}>
                <Text style={styles.label}>Φωτογραφία χωραφιού</Text>
                {imageUri ? <Image source={{ uri: imageUri }} style={styles.photoPreview} resizeMode="cover" /> : <View style={styles.photoPlaceholder}><Text style={styles.muted}>Δεν έχει επιλεγεί φωτογραφία</Text></View>}
                <Pressable style={styles.photoButton} onPress={() => appAlert('Φωτογραφία χωραφιού', 'Πώς θέλεις να προσθέσεις φωτογραφία;', [
                  { text: 'Κάμερα', onPress: () => choosePhoto(true) },
                  { text: 'Συλλογή', onPress: () => choosePhoto(false) },
                  ...(imageUri ? [{ text: 'Αφαίρεση', style: 'destructive', onPress: () => { setImageUri(null); setImagePath(null); setPendingPhoto(null); } }] : []),
                  { text: 'Ακύρωση', style: 'cancel' },
                ])}><Text style={styles.photoButtonText}>{imageUri ? 'Αλλαγή φωτογραφίας' : 'Προσθήκη φωτογραφίας'}</Text></Pressable>
                <Text style={styles.muted}>Η φωτογραφία αποθηκεύεται ιδιωτικά στην εκμετάλλευση και εμφανίζεται στην κορυφή της σελίδας του χωραφιού.</Text>
              </View>
              <Field label="Έκταση (στρέμματα)" value={values.area} onChangeText={v => set('area', v)} keyboardType="decimal-pad" />
              <Field label="Καλλιέργεια" value={values.crop} onChangeText={v => set('crop', v)} />
              <Field label="Ποικιλία σπόρου" value={values.variety} onChangeText={v => set('variety', v)} />
              <Choice label="Τύπος άρδευσης" options={[{ label: 'Στάγδην', value: 'drip' }, { label: 'Καταιονισμός', value: 'sprinkler' }, { label: 'Κανόνι νερού', value: 'water_gun' }, { label: 'Άλλο', value: 'other' }]} value={values.irrigation} onChange={v => set('irrigation', v)} />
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
            <Text style={styles.muted}>Στοιχείο καταλόγου πομόνας · χειροκίνητη βάνα · η φυσική θέση δεν παρακολουθείται ούτε ελέγχεται από την εφαρμογή.</Text>
          )}
          <Field label="Σημειώσεις" value={values.notes} onChangeText={v => set('notes', v)} multiline />
          {isField ? <Pressable style={styles.structureButton} onPress={() => router.push(`/structure/link?fieldId=${recordId}`)}>
            <Text style={styles.structureButtonText}>Διαχείριση βανών χωραφιού</Text>
          </Pressable> : null}
          <Pressable style={[styles.saveButton, saving && styles.disabled]} onPress={save} disabled={saving}>
            {saving ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.saveText}>Αποθήκευση στοιχείων</Text>}
          </Pressable>
        </View>
        <Text style={styles.footnote}>{isField
          ? 'Η αλλαγή ενημερώνει τα στοιχεία του χωραφιού χωρίς να αλλάζει τις συνδέσεις σταθμού ή βανών.'
          : isStation
            ? 'Η αλλαγή ενημερώνει τα στοιχεία του σταθμού. Δεν αλλάζει ρυθμίσεις ασφαλείας ή λειτουργία εξοπλισμού.'
            : 'Η ονομασία δεν αλλάζει τη φυσική βάνα ή τις συνδέσεις της με χωράφια.'}</Text>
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
  photoField: { marginBottom: 16 },
  photoPreview: { width: '100%', height: 170, borderRadius: 11, backgroundColor: Colors.background },
  photoPlaceholder: { height: 120, borderRadius: 11, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center' },
  photoButton: { alignSelf: 'flex-start', backgroundColor: Colors.primary, borderRadius: 9, paddingHorizontal: 13, paddingVertical: 10, marginTop: 8, marginBottom: 7 },
  photoButtonText: { color: Colors.white, fontSize: 12, fontWeight: '800' },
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
  structureButton: { backgroundColor: Colors.background, borderRadius: 10, paddingVertical: 12, alignItems: 'center', marginTop: 4, marginBottom: 8 },
  structureButtonText: { color: Colors.primary, fontSize: 13, fontWeight: '800' },
  saveButton: { backgroundColor: Colors.primary, borderRadius: 10, paddingVertical: 13, alignItems: 'center', marginTop: 8 },
  saveText: { color: Colors.white, fontSize: 14, fontWeight: '800' },
  disabled: { opacity: 0.6 },
  muted: { color: Colors.subtle, fontSize: 12, lineHeight: 18 },
  footnote: { color: Colors.subtle, fontSize: 11, lineHeight: 16, textAlign: 'center', marginTop: 14 },
});
