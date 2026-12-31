import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator,, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAppAlert } from '../../context/DialogContext';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { useFarm } from '../../context/FarmContext';
import { supabase } from '../../lib/supabase';

export default function ManageFieldJunctionsScreen() {
  const appAlert = useAppAlert();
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
        if (!cancelled) appAlert('Δεν ήταν δυνατή η φόρτωση των βανών', error.message || 'Δοκίμασε ξανά.');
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
      appAlert('Δεν ήταν δυνατή η σύνδεση της βάνας', error.message || 'Δεν ήταν δυνατή η σύνδεση της επιλεγμένης βάνας με αυτό το χωράφι.');
    } finally {
      setSavingId(null);
    }
  };

  const detach = link => {
    appAlert(
      'Αφαίρεση σύνδεσης βάνας με το χωράφι;',
      'Αυτό αφαιρεί μόνο τη σύνδεση στην εφαρμογή. Δεν αλλάζει τις φυσικές σωληνώσεις ή τη θέση της βάνας. Το χωράφι διατηρεί τη σταθερή σύνδεσή του με την πομόνα.',
      [
        { text: 'Άκυρο', style: 'cancel' },
        { text: 'Αφαίρεση σύνδεσης', style: 'destructive', onPress: async () => {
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
            appAlert('Δεν ήταν δυνατή η αφαίρεση της σύνδεσης', error.message || 'Δοκίμασε ξανά.');
          } finally {
            setSavingId(null);
          }
        } },
      ],
    );
  };

  if (loading) return <SafeAreaView style={styles.safe}><View style={styles.center}><ActivityIndicator color={Colors.primary} /><Text style={styles.muted}>Φόρτωση χωραφιών και βανών…</Text></View></SafeAreaView>;

  if (!canManage) return <SafeAreaView style={styles.safe}><View style={styles.content}>
    <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
    <Text style={styles.title}>Διαχείριση βανών χωραφιού</Text>
    <View style={styles.card}><Text style={styles.cardTitle}>Απαιτείται ρόλος Ιδιοκτήτη ή Διαχειριστή</Text><Text style={styles.muted}>Η διαχείριση του καταλόγου φυσικών βανών και των συνδέσεών τους με χωράφια απαιτεί ρόλο Ιδιοκτήτη ή Διαχειριστή.</Text></View>
  </View></SafeAreaView>;

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
        <Text style={styles.title}>Διαχείριση βανών χωραφιού</Text>
        <Text style={styles.subtitle}>Σύνδεσε τις χειροκίνητες βάνες της πομόνας που συνδέονται φυσικά με αυτό το χωράφι. Μια βάνα μπορεί να χρησιμοποιείται από περισσότερα χωράφια.</Text>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Επιλογή χωραφιού</Text>
          {fields.map(field => (
            <Pressable key={field.id} onPress={() => { setFieldId(field.id); setChosenStationId(field.station_id ?? null); }} style={[styles.option, fieldId === field.id && styles.selected]}>
              <View style={styles.flex}>
                <Text style={[styles.optionText, fieldId === field.id && styles.selectedText]}>{field.name}</Text>
                <Text style={styles.muted}>{field.station_id ? (stations.find(item => item.id === field.station_id)?.name ?? 'Πομόνα συνδεδεμένη') : 'Δεν υπάρχει ακόμη σύνδεση με πομόνα'}</Text>
              </View>
              {fieldId === field.id ? <Text style={styles.selectedText}>Επιλεγμένο</Text> : null}
            </Pressable>
          ))}
          {!fields.length ? <Text style={styles.muted}>Δημιούργησε πρώτα ένα χωράφι.</Text> : null}
        </View>

        {selectedField && !selectedField.station_id ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Επιλογή φυσικής πομόνας</Text>
            <Text style={styles.muted}>Η πρώτη σύνδεση βάνας καθορίζει το σταθερή πομόνα του χωραφιού. Δεν μπορεί να αλλάξει από τη συνήθη διαχείριση συνδέσεων.</Text>
            {stations.map(station => (
              <Pressable key={station.id} onPress={() => setChosenStationId(station.id)} style={[styles.option, chosenStationId === station.id && styles.selected]}>
                <Text style={[styles.optionText, chosenStationId === station.id && styles.selectedText]}>{station.name}</Text>
                {chosenStationId === station.id ? <Text style={styles.selectedText}>Επιλεγμένο</Text> : null}
              </Pressable>
            ))}
          </View>
        ) : null}

        {selectedField ? (
          <>
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Τρέχουσες συνδέσεις · {attachedLinks.length}</Text>
              {attachedLinks.length ? attachedLinks.map(link => {
                const junction = junctions.find(item => item.id === link.junction_id);
                return (
                  <View key={link.id} style={styles.attachment}>
                    <View style={styles.flex}>
                      <Text style={styles.optionText}>{junction?.name ?? 'Άγνωστη βάνα'}</Text>
                      <Text style={styles.muted}>Χειροκίνητη βάνα · η φυσική θέση δεν παρακολουθείται</Text>
                    </View>
                    <Pressable onPress={() => detach(link)} disabled={Boolean(savingId)} style={styles.removeButton}>
                      {savingId === link.id ? <ActivityIndicator color={Colors.danger} /> : <Text style={styles.removeText}>Αποσύνδεση</Text>}
                    </Pressable>
                  </View>
                );
              }) : <Text style={styles.muted}>Δεν έχουν συνδεθεί ακόμη βάνες με αυτό το χωράφι.</Text>}
              {selectedField.station_id ? <Text style={styles.muted}>Σύνδεση με πομόνα: {selectedStation?.name ?? 'Άγνωστη πομόνα'}. Η αποσύνδεση της τελευταίας βάνας δεν καταργεί αυτή τη σταθερή σύνδεση.</Text> : null}
            </View>

            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <Text style={styles.sectionTitle}>Διαθέσιμες βάνες</Text>
                {stationId ? (
                  <Pressable onPress={() => router.push(`/structure/new?kind=junction&stationId=${stationId}`)} style={styles.createButton}>
                    <Text style={styles.createText}>+ Προσθήκη βάνας</Text>
                  </Pressable>
                ) : null}
              </View>
              {!stationId ? <Text style={styles.muted}>Επίλεξε πρώτα την πομόνα του χωραφιού.</Text> : null}
              {stationId ? unattachedJunctions.map(junction => (
                <View key={junction.id} style={styles.attachment}>
                  <View style={styles.flex}>
                    <Text style={styles.optionText}>{junction.name}</Text>
                    <Text style={styles.muted}>{junction.notes || 'Χωρίς σημειώσεις'} · {junctions.filter(item => item.id === junction.id).length ? 'Κατάλογος πομόνας' : ''}</Text>
                  </View>
                  <Pressable onPress={() => attach(junction)} disabled={Boolean(savingId)} style={styles.attachButton}>
                    {savingId === junction.id ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.attachText}>Σύνδεση</Text>}
                  </Pressable>
                </View>
              )) : null}
              {stationId && !unattachedJunctions.length ? <Text style={styles.muted}>Δεν υπάρχουν διαθέσιμες ασύνδετες βάνες για αυτή την πομόνα. Πρόσθεσε πρώτα μια βάνα.</Text> : null}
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
