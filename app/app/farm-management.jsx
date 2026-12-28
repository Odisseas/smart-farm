import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Colors } from '../constants/colors';
import { useFarm } from '../context/FarmContext';
import { supabase } from '../lib/supabase';

function ActionRow({ title, description, action, onPress, last = false }) {
  return (
    <Pressable onPress={onPress} style={[styles.actionRow, !last && styles.rowBorder]}>
      <View style={styles.actionCopy}>
        <Text style={styles.actionTitle}>{title}</Text>
        {description ? <Text style={styles.muted}>{description}</Text> : null}
      </View>
      <Text style={styles.action}>{action}</Text>
    </Pressable>
  );
}

function Section({ title, count, children }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeading}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {Number.isFinite(count) ? <Text style={styles.count}>{count}</Text> : null}
      </View>
      <View style={styles.card}>{children}</View>
    </View>
  );
}

export default function FarmManagementScreen() {
  const router = useRouter();
  const { activeFarm, loading: farmLoading } = useFarm();
  const [canManage, setCanManage] = useState(false);
  const [fields, setFields] = useState([]);
  const [stations, setStations] = useState([]);
  const [junctions, setJunctions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!activeFarm?.id) {
      setFields([]);
      setStations([]);
      setJunctions([]);
      setCanManage(false);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [permission, fieldResult, stationResult, junctionResult] = await Promise.all([
        supabase.rpc('has_farm_permission', {
          p_farm_id: activeFarm.id,
          p_permission: 'farm.structure.manage',
        }),
        supabase.from('fields').select('id,name,crop_type,area_stremma,station_id').eq('farm_id', activeFarm.id).is('archived_at', null).order('name'),
        supabase.from('pump_stations').select('id,name').eq('farm_id', activeFarm.id).is('archived_at', null).order('name'),
        supabase.from('junctions').select('id,name,station_id').eq('farm_id', activeFarm.id).is('retired_at', null).order('name'),
      ]);
      if (permission.error) throw permission.error;
      if (fieldResult.error) throw fieldResult.error;
      if (stationResult.error) throw stationResult.error;
      if (junctionResult.error) throw junctionResult.error;
      setCanManage(Boolean(permission.data));
      setFields(fieldResult.data ?? []);
      setStations(stationResult.data ?? []);
      setJunctions(junctionResult.data ?? []);
    } catch (loadError) {
      setError(loadError.message || 'Could not load farm structure.');
    } finally {
      setLoading(false);
    }
  }, [activeFarm?.id]);

  useFocusEffect(useCallback(() => {
    load();
  }, [load]));

  const stationName = id => stations.find(station => station.id === id)?.name ?? 'No station assigned';

  if (farmLoading || loading) {
    return <SafeAreaView style={styles.safe}><View style={styles.center}><ActivityIndicator color={Colors.primary} /><Text style={styles.muted}>Loading farm structure…</Text></View></SafeAreaView>;
  }

  if (!activeFarm?.id) {
    return <SafeAreaView style={styles.safe}><View style={styles.content}>
      <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Back</Text></Pressable>
      <Text style={styles.title}>Farm management</Text>
      <View style={styles.card}><Text style={styles.muted}>Select a farm before managing its structure.</Text>
        <Pressable style={styles.primaryButton} onPress={() => router.push('/farms')}><Text style={styles.primaryButtonText}>Choose a farm</Text></Pressable>
      </View>
    </View></SafeAreaView>;
  }

  if (!canManage) {
    return <SafeAreaView style={styles.safe}><View style={styles.content}>
      <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Back</Text></Pressable>
      <Text style={styles.title}>Farm management</Text>
      <View style={styles.card}><Text style={styles.cardTitle}>Owner or Manager permission required</Text><Text style={styles.muted}>Your current role can view farm information but cannot change fields, pump stations or manual-valve inventory.</Text></View>
    </View></SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Back</Text></Pressable>
        <Text style={styles.title}>Farm management</Text>
        <Text style={styles.subtitle}>{activeFarm.name} · Structure and people</Text>
        {activeFarm.name.startsWith('DEMO ·') ? (
          <View style={styles.demoNotice}>
            <Text style={styles.demoNoticeTitle}>DEMO DATA ONLY</Text>
            <Text style={styles.demoNoticeText}>All records in this farm are fictional training data. No physical installation, valve position, sensor telemetry, power state or safety configuration is represented.</Text>
          </View>
        ) : null}

        {error ? <View style={styles.errorCard}><Text style={styles.errorText}>{error}</Text><Pressable onPress={load}><Text style={styles.action}>Try again</Text></Pressable></View> : null}

        <Section title="Fields" count={fields.length}>
          {fields.map((field, index) => (
            <View key={field.id} style={[styles.recordRow, index < fields.length - 1 && styles.rowBorder]}>
              <View style={styles.recordCopy}>
                <Text style={styles.actionTitle}>{field.name}</Text>
                <Text style={styles.muted}>{field.crop_type || 'Crop not recorded'} · {stationName(field.station_id)}</Text>
                {field.area_stremma != null ? <Text style={styles.muted}>{field.area_stremma} στρ.</Text> : null}
              </View>
              <View style={styles.recordActions}>
                <Pressable onPress={() => router.push(`/field-profile/${field.id}`)}><Text style={styles.action}>Edit</Text></Pressable>
                <Pressable onPress={() => router.push(`/structure/link?fieldId=${field.id}`)}><Text style={styles.action}>Valves</Text></Pressable>
              </View>
            </View>
          ))}
          {!fields.length ? <Text style={styles.empty}>No fields have been added yet.</Text> : null}
          <ActionRow title="Add a field" description="Create a field profile and its crop details." action="+ Add" onPress={() => router.push('/structure/new?kind=field')} last />
        </Section>

        <Section title="Pump stations" count={stations.length}>
          {stations.map((station, index) => {
            const stationJunctions = junctions.filter(junction => junction.station_id === station.id);
            return (
              <View key={station.id} style={[styles.recordBlock, index < stations.length - 1 && styles.rowBorder]}>
                <View style={styles.recordRow}>
                  <View style={styles.recordCopy}>
                    <Text style={styles.actionTitle}>{station.name}</Text>
                    <Text style={styles.muted}>{stationJunctions.length} manual valve{stationJunctions.length === 1 ? '' : 's'}</Text>
                  </View>
                  <Pressable onPress={() => router.push(`/structure/edit?kind=station&id=${station.id}`)}><Text style={styles.action}>Edit</Text></Pressable>
                </View>
                {stationJunctions.map(junction => (
                  <View key={junction.id} style={styles.nestedRow}>
                    <Text style={styles.muted}>↳ {junction.name}</Text>
                    <Pressable onPress={() => router.push(`/structure/edit?kind=junction&id=${junction.id}`)}><Text style={styles.action}>Edit</Text></Pressable>
                  </View>
                ))}
                <Pressable style={styles.inlineAdd} onPress={() => router.push(`/structure/new?kind=junction&stationId=${station.id}`)}>
                  <Text style={styles.inlineAddText}>+ Add manual valve to {station.name}</Text>
                </Pressable>
              </View>
            );
          })}
          {!stations.length ? <Text style={styles.empty}>No pump stations have been added yet.</Text> : null}
          <ActionRow title="Add a pump station" description="Register a station. This does not configure or operate hardware." action="+ Add" onPress={() => router.push('/structure/new?kind=station')} last />
        </Section>

        <Section title="Manual valves" count={junctions.length}>
          <Text style={styles.sectionNote}>Valves belong to a pump station. Use each field’s Valves action to attach or detach shared valves. These records do not indicate physical valve position.</Text>
          {junctions.length ? junctions.map((junction, index) => (
            <ActionRow key={junction.id} title={junction.name} description={stationName(junction.station_id)} action="Edit" onPress={() => router.push(`/structure/edit?kind=junction&id=${junction.id}`)} last={index === junctions.length - 1} />
          )) : <Text style={styles.empty}>No manual valves have been registered.</Text>}
        </Section>

        <Section title="Farm members">
          <ActionRow title="People and roles" description="Review members, role assignments and invitations." action="Manage ›" onPress={() => router.push('/members')} last />
        </Section>
        <Text style={styles.footnote}>Changes here update the farm’s catalogue and app associations only. They do not operate pumps, move valves or verify physical plumbing.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  demoNotice: { backgroundColor: '#fff7e6', borderColor: '#e7c98b', borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 16 },
  demoNoticeTitle: { color: '#76551b', fontSize: 12, fontWeight: '800', marginBottom: 4 },
  demoNoticeText: { color: '#76551b', fontSize: 11, lineHeight: 16 },
  safe: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 40 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 10 },
  back: { color: Colors.primary, fontWeight: '700', marginBottom: 12 },
  title: { color: Colors.text, fontSize: 25, fontWeight: '800' },
  subtitle: { color: Colors.subtle, marginTop: 4, marginBottom: 18 },
  section: { marginBottom: 20 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 9 },
  sectionTitle: { color: Colors.text, fontSize: 16, fontWeight: '800' },
  count: { color: Colors.subtle, backgroundColor: '#e9eeeb', borderRadius: 12, paddingHorizontal: 8, paddingVertical: 3, fontSize: 11, fontWeight: '700' },
  card: { backgroundColor: Colors.white, borderRadius: 14, paddingHorizontal: 15, paddingVertical: 4, borderWidth: 1, borderColor: '#edf0ef' },
  cardTitle: { color: Colors.text, fontSize: 16, fontWeight: '800', marginBottom: 6 },
  recordRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 13 },
  recordCopy: { flex: 1, gap: 3 },
  recordActions: { flexDirection: 'row', gap: 14 },
  recordBlock: { paddingVertical: 3 },
  nestedRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingLeft: 10, paddingVertical: 7, borderTopWidth: 1, borderTopColor: '#f0f2f1' },
  inlineAdd: { paddingVertical: 9, paddingLeft: 10 },
  inlineAddText: { color: Colors.primary, fontSize: 12, fontWeight: '700' },
  actionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 13 },
  actionCopy: { flex: 1, gap: 3 },
  actionTitle: { color: Colors.text, fontSize: 14, fontWeight: '700' },
  action: { color: Colors.primary, fontSize: 12, fontWeight: '800' },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: '#edf0ef' },
  muted: { color: Colors.subtle, fontSize: 12, lineHeight: 17 },
  empty: { color: Colors.subtle, fontSize: 12, paddingVertical: 12 },
  sectionNote: { color: Colors.subtle, fontSize: 11, lineHeight: 16, paddingVertical: 10 },
  errorCard: { backgroundColor: '#fff2f1', borderRadius: 12, padding: 14, marginBottom: 16 },
  errorText: { color: Colors.danger, fontSize: 12, marginBottom: 8 },
  primaryButton: { backgroundColor: Colors.primary, borderRadius: 9, padding: 12, alignItems: 'center', marginTop: 14 },
  primaryButtonText: { color: Colors.white, fontWeight: '800' },
  footnote: { color: Colors.subtle, fontSize: 11, lineHeight: 16, textAlign: 'center', marginTop: 4 },
});
