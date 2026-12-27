import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { useFarm } from '../../context/FarmContext';
import { supabase } from '../../lib/supabase';

export default function LinkFieldStationScreen() {
  const router = useRouter();
  const { activeFarm } = useFarm();
  const [fields, setFields] = useState([]);
  const [stations, setStations] = useState([]);
  const [fieldId, setFieldId] = useState(null);
  const [stationId, setStationId] = useState(null);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!activeFarm?.id) { setLoading(false); return; }
      try {
        const [permission, fieldResult, stationResult] = await Promise.all([
          supabase.rpc('has_farm_permission', { p_farm_id: activeFarm.id, p_permission: 'farm.structure.manage' }),
          supabase.from('fields').select('id,name').eq('farm_id', activeFarm.id).is('archived_at', null).order('name'),
          supabase.from('pump_stations').select('id,name').eq('farm_id', activeFarm.id).is('archived_at', null).order('name'),
        ]);
        if (permission.error) throw permission.error;
        if (fieldResult.error) throw fieldResult.error;
        if (stationResult.error) throw stationResult.error;
        if (!cancelled) {
          setCanManage(Boolean(permission.data));
          setFields(fieldResult.data ?? []);
          setStations(stationResult.data ?? []);
        }
      } catch (error) {
        if (!cancelled) Alert.alert('Could not load structure', error.message || 'Please try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [activeFarm?.id]);

  const createLink = async () => {
    if (!canManage || !fieldId || !stationId || saving) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc('create_station_field_junction', {
        p_farm_id: activeFarm.id,
        p_station_id: stationId,
        p_field_id: fieldId,
        p_reason: 'created_from_mobile_structure_screen',
      });
      if (error) throw error;
      Alert.alert(
        'Junction created',
        'The station-to-field route is registered with status unknown. Its physical state must be established by valid controller evidence.',
        [{ text: 'OK', onPress: () => router.back() }],
      );
    } catch (error) {
      Alert.alert('Could not create junction', error.message || 'Please review the selection.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <SafeAreaView style={styles.safe}><View style={styles.center}><ActivityIndicator color={Colors.primary} /><Text style={styles.muted}>Loading fields and stations…</Text></View></SafeAreaView>;

  if (!canManage) return <SafeAreaView style={styles.safe}><View style={styles.content}>
    <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Back</Text></Pressable>
    <Text style={styles.title}>Create junction</Text>
    <View style={styles.card}><Text style={styles.cardTitle}>Manager permission required</Text><Text style={styles.muted}>Creating station-to-field junction records requires the Manager role.</Text></View>
  </View></SafeAreaView>;

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Back</Text></Pressable>
        <Text style={styles.title}>Connect station to field</Text>
        <Text style={styles.subtitle}>This registers a routing junction. It does not activate a valve or change physical irrigation.</Text>
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Choose a field</Text>
          {fields.map(field => (
            <Pressable key={field.id} onPress={() => setFieldId(field.id)} style={[styles.option, fieldId === field.id && styles.selected]}>
              <Text style={[styles.optionText, fieldId === field.id && styles.selectedText]}>{field.name}</Text>
              {fieldId === field.id ? <Text style={styles.selectedText}>Selected</Text> : null}
            </Pressable>
          ))}
          {!fields.length ? <Text style={styles.muted}>Create a field first.</Text> : null}
        </View>
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Choose a station</Text>
          {stations.map(station => (
            <Pressable key={station.id} onPress={() => setStationId(station.id)} style={[styles.option, stationId === station.id && styles.selected]}>
              <Text style={[styles.optionText, stationId === station.id && styles.selectedText]}>{station.name}</Text>
              {stationId === station.id ? <Text style={styles.selectedText}>Selected</Text> : null}
            </Pressable>
          ))}
          {!stations.length ? <Text style={styles.muted}>Create a station first.</Text> : null}
        </View>
        <Pressable disabled={!fieldId || !stationId || saving} onPress={createLink} style={[styles.save, (!fieldId || !stationId || saving) && styles.disabled]}>
          {saving ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.saveText}>Create junction</Text>}
        </Pressable>
        <Text style={styles.footnote}>New junctions begin as unknown. Do not treat creation or a controller command as proof that a physical valve is open or closed.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 36 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  back: { color: Colors.primary, fontWeight: '700', marginBottom: 12 },
  title: { color: Colors.text, fontSize: 24, fontWeight: '800' },
  subtitle: { color: Colors.subtle, fontSize: 12, lineHeight: 18, marginTop: 5, marginBottom: 10 },
  card: { backgroundColor: Colors.white, borderRadius: 13, padding: 14, marginTop: 12 },
  cardTitle: { color: Colors.text, fontSize: 15, fontWeight: '800', marginBottom: 5 },
  sectionTitle: { color: Colors.text, fontSize: 14, fontWeight: '800', marginBottom: 8 },
  option: { borderWidth: 1, borderColor: Colors.offline, borderRadius: 9, padding: 12, marginTop: 7, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  selected: { borderColor: Colors.primary, backgroundColor: Colors.background },
  optionText: { color: Colors.text, fontSize: 13, fontWeight: '600' },
  selectedText: { color: Colors.primary, fontSize: 11, fontWeight: '800' },
  save: { backgroundColor: Colors.primary, borderRadius: 10, padding: 13, alignItems: 'center', marginTop: 16 },
  saveText: { color: Colors.white, fontWeight: '800' },
  disabled: { opacity: 0.45 },
  muted: { color: Colors.subtle, fontSize: 12, lineHeight: 18 },
  footnote: { color: Colors.subtle, fontSize: 11, lineHeight: 16, textAlign: 'center', marginTop: 14 },
});
