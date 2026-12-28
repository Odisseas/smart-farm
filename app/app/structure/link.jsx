import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { useFarm } from '../../context/FarmContext';
import { supabase } from '../../lib/supabase';

export default function ManageFieldJunctionsScreen() {
  const router = useRouter();
  const { fieldId: initialFieldId, stationId: initialStationId } = useLocalSearchParams();
  const { activeFarm } = useFarm();
  const [fields, setFields] = useState([]);
  const [stations, setStations] = useState([]);
  const [junctions, setJunctions] = useState([]);
  const [links, setLinks] = useState([]);
  const [fieldId, setFieldId] = useState(initialFieldId ?? null);
  const [chosenStationId, setChosenStationId] = useState(initialStationId ?? null);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState(null);

  const selectedField = fields.find(field => field.id === fieldId) ?? null;
  const stationId = selectedField?.station_id ?? chosenStationId ?? null;
  const selectedStation = stations.find(station => station.id === stationId) ?? null;
  const activeLinks = useMemo(() => links.filter(link => !link.detached_at), [links]);
  const attachedLinks = activeLinks.filter(link => link.field_id === fieldId);
  const attachedIds = new Set(attachedLinks.map(link => link.junction_id));
  const availableJunctions = junctions
    .filter(junction => !junction.retired_at && (!stationId || junction.station_id === stationId))
    .sort((a, b) => a.name.localeCompare(b.name));
  const unattachedJunctions = availableJunctions.filter(junction => !attachedIds.has(junction.id));

  const load = useCallback(async () => {
    if (!activeFarm?.id) { setLoading(false); return; }
    const [permission, fieldResult, stationResult, junctionResult, linkResult] = await Promise.all([
      supabase.rpc('has_farm_permission', { p_farm_id: activeFarm.id, p_permission: 'farm.structure.manage' }),
      supabase.from('fields').select('id,name,station_id').eq('farm_id', activeFarm.id).is('archived_at', null).order('name'),
      supabase.from('pump_stations').select('id,name').eq('farm_id', activeFarm.id).is('archived_at', null).order('name'),
      supabase.from('junctions').select('id,station_id,name,notes,retired_at').eq('farm_id', activeFarm.id).is('retired_at', null).order('name'),
      supabase.from('junction_field_links').select('id,station_id,junction_id,field_id,attached_at,detached_at,reason').eq('farm_id', activeFarm.id),
    ]);
    if (permission.error) throw permission.error;
    if (fieldResult.error) throw fieldResult.error;
    if (stationResult.error) throw stationResult.error;
    if (junctionResult.error) throw junctionResult.error;
    if (linkResult.error) throw linkResult.error;
    setCanManage(Boolean(permission.data));
    setFields(fieldResult.data ?? []);
    setStations(stationResult.data ?? []);
    setJunctions(junctionResult.data ?? []);
    setLinks(linkResult.data ?? []);
    setFieldId(current => {
      if (current && (fieldResult.data ?? []).some(field => field.id === current)) return current;
      if (initialFieldId && (fieldResult.data ?? []).some(field => field.id === initialFieldId)) return initialFieldId;
      return (fieldResult.data ?? []).find(field => !initialStationId || !field.station_id || field.station_id === initialStationId)?.id ?? null;
    });
  }, [activeFarm?.id, initialFieldId, initialStationId]);

  useFocusEffect(useCallback(() => {
    let cancelled = false;
    setLoading(true);
    load()
      .catch(error => {
        if (!cancelled) Alert.alert('Could not load junctions', error.message || 'Please try again.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [load]));

  const attach = async junction => {
    if (!canManage || !activeFarm?.id || !fieldId || savingId) return;
    setSavingId(junction.id);
    try {
      const { error } = await supabase.rpc('attach_junction_to_field', {
        p_farm_id: activeFarm.id,
        p_junction_id: junction.id,
        p_field_id: fieldId,
        p_reason: 'attached_from_mobile_structure_screen',
      });
      if (error) throw error;
      await load();
    } catch (error) {
      Alert.alert('Could not attach valve', error.message || 'The selected valve could not be attached to this field.');
    } finally {
      setSavingId(null);
    }
  };

  const detach = link => {
    Alert.alert(
      'Remove field attachment?',
      'This removes the app association only. It does not change the physical plumbing or valve position. The field keeps its static pump-station connection.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove attachment', style: 'destructive', onPress: async () => {
          setSavingId(link.id);
          try {
            const { error } = await supabase.rpc('detach_junction_from_field', {
              p_farm_id: activeFarm.id,
              p_link_id: link.id,
              p_reason: 'detached_from_mobile_structure_screen',
            });
            if (error) throw error;
            await load();
          } catch (error) {
            Alert.alert('Could not remove attachment', error.message || 'Please try again.');
          } finally {
            setSavingId(null);
          }
        } },
      ],
    );
  };

  if (loading) return <SafeAreaView style={styles.safe}><View style={styles.center}><ActivityIndicator color={Colors.primary} /><Text style={styles.muted}>Loading fields and valves…</Text></View></SafeAreaView>;

  if (!canManage) return <SafeAreaView style={styles.safe}><View style={styles.content}>
    <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Back</Text></Pressable>
    <Text style={styles.title}>Manage field valves</Text>
    <View style={styles.card}><Text style={styles.cardTitle}>Owner or Manager permission required</Text><Text style={styles.muted}>Managing the physical valve inventory and field attachments requires the Owner or Manager role.</Text></View>
  </View></SafeAreaView>;

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Back</Text></Pressable>
        <Text style={styles.title}>Manage field valves</Text>
        <Text style={styles.subtitle}>Attach the station-owned manual valves that are physically connected to this field. A valve may be shared by multiple fields.</Text>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Choose a field</Text>
          {fields.map(field => (
            <Pressable key={field.id} onPress={() => { setFieldId(field.id); setChosenStationId(field.station_id ?? null); }} style={[styles.option, fieldId === field.id && styles.selected]}>
              <View style={styles.flex}>
                <Text style={[styles.optionText, fieldId === field.id && styles.selectedText]}>{field.name}</Text>
                <Text style={styles.muted}>{field.station_id ? (stations.find(item => item.id === field.station_id)?.name ?? 'Station connected') : 'No station connection yet'}</Text>
              </View>
              {fieldId === field.id ? <Text style={styles.selectedText}>Selected</Text> : null}
            </Pressable>
          ))}
          {!fields.length ? <Text style={styles.muted}>Create a field first.</Text> : null}
        </View>

        {selectedField && !selectedField.station_id ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Choose its physical pump station</Text>
            <Text style={styles.muted}>The first valve attachment establishes the field's static station connection. It cannot be changed through routine attachment management.</Text>
            {stations.map(station => (
              <Pressable key={station.id} onPress={() => setChosenStationId(station.id)} style={[styles.option, chosenStationId === station.id && styles.selected]}>
                <Text style={[styles.optionText, chosenStationId === station.id && styles.selectedText]}>{station.name}</Text>
                {chosenStationId === station.id ? <Text style={styles.selectedText}>Selected</Text> : null}
              </Pressable>
            ))}
          </View>
        ) : null}

        {selectedField ? (
          <>
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Current attachments · {attachedLinks.length}</Text>
              {attachedLinks.length ? attachedLinks.map(link => {
                const junction = junctions.find(item => item.id === link.junction_id);
                return (
                  <View key={link.id} style={styles.attachment}>
                    <View style={styles.flex}>
                      <Text style={styles.optionText}>{junction?.name ?? 'Unknown valve'}</Text>
                      <Text style={styles.muted}>Manual valve · physical position not monitored</Text>
                    </View>
                    <Pressable onPress={() => detach(link)} disabled={Boolean(savingId)} style={styles.removeButton}>
                      {savingId === link.id ? <ActivityIndicator color={Colors.danger} /> : <Text style={styles.removeText}>Detach</Text>}
                    </Pressable>
                  </View>
                );
              }) : <Text style={styles.muted}>No valves are attached to this field yet.</Text>}
              {selectedField.station_id ? <Text style={styles.muted}>Station connection: {selectedStation?.name ?? 'Unknown station'}. Detaching the last valve does not clear this static connection.</Text> : null}
            </View>

            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <Text style={styles.sectionTitle}>Available valves</Text>
                {stationId ? (
                  <Pressable onPress={() => router.push(`/structure/new?kind=junction&stationId=${stationId}`)} style={styles.createButton}>
                    <Text style={styles.createText}>+ Add valve</Text>
                  </Pressable>
                ) : null}
              </View>
              {!stationId ? <Text style={styles.muted}>Choose the field's pump station first.</Text> : null}
              {stationId ? unattachedJunctions.map(junction => (
                <View key={junction.id} style={styles.attachment}>
                  <View style={styles.flex}>
                    <Text style={styles.optionText}>{junction.name}</Text>
                    <Text style={styles.muted}>{junction.notes || 'No notes'} · {junctions.filter(item => item.id === junction.id).length ? 'Station inventory' : ''}</Text>
                  </View>
                  <Pressable onPress={() => attach(junction)} disabled={Boolean(savingId)} style={styles.attachButton}>
                    {savingId === junction.id ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.attachText}>Attach</Text>}
                  </Pressable>
                </View>
              )) : null}
              {stationId && !unattachedJunctions.length ? <Text style={styles.muted}>No unattached valves are available for this station. Add a valve above.</Text> : null}
            </View>
          </>
        ) : null}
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
  muted: { color: Colors.subtle, fontSize: 12, lineHeight: 18, marginTop: 3 },
  flex: { flex: 1 },
  attachment: { flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, borderTopColor: Colors.background, paddingVertical: 10 },
  removeButton: { borderWidth: 1, borderColor: Colors.danger, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7 },
  removeText: { color: Colors.danger, fontSize: 11, fontWeight: '800' },
  attachButton: { backgroundColor: Colors.primary, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  attachText: { color: Colors.white, fontSize: 11, fontWeight: '800' },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  createButton: { borderWidth: 1, borderColor: Colors.primary, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7 },
  createText: { color: Colors.primary, fontSize: 11, fontWeight: '800' },
});
