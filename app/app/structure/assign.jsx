import { useEffect, useState } from 'react';
import { ActivityIndicator,, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAppAlert } from '../../context/DialogContext';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { useFarm } from '../../context/FarmContext';
import { supabase } from '../../lib/supabase';

export default function AssignFieldStationScreen() {
  const appAlert = useAppAlert();
  const params = useLocalSearchParams();
  const fieldId = Array.isArray(params.fieldId) ? params.fieldId[0] : params.fieldId;
  const stationId = Array.isArray(params.stationId) ? params.stationId[0] : params.stationId;
  const router = useRouter();
  const { activeFarm, loading: farmLoading } = useFarm();
  const [fields, setFields] = useState([]);
  const [stations, setStations] = useState([]);
  const [activeLinks, setActiveLinks] = useState(0);
  const [linkedFieldIds, setLinkedFieldIds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [allowed, setAllowed] = useState(false);
  const [savingId, setSavingId] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!activeFarm?.id || (!fieldId && !stationId)) {
        setError('Δεν έχει επιλεγεί χωράφι ή πομόνα.');
        setLoading(false);
        return;
      }
      const [permission, fieldResult, stationResult, linksResult] = await Promise.all([
        supabase.rpc('has_farm_permission', { p_farm_id: activeFarm.id, p_permission: 'farm.structure.manage' }),
        supabase.from('fields').select('id,name,station_id').eq('farm_id', activeFarm.id).is('archived_at', null).order('name'),
        supabase.from('pump_stations').select('id,name').eq('farm_id', activeFarm.id).is('archived_at', null).order('name'),
        fieldId
          ? supabase.from('junction_field_links').select('id', { count: 'exact', head: true }).eq('farm_id', activeFarm.id).eq('field_id', fieldId).is('detached_at', null)
          : supabase.from('junction_field_links').select('field_id').eq('farm_id', activeFarm.id).is('detached_at', null),
      ]);
      if (cancelled) return;
      if (permission.error || !permission.data) {
        setAllowed(false);
        setError('Η σύνδεση χωραφιών και πομονών απαιτεί δικαίωμα διαχείρισης δομής.');
      } else if (fieldResult.error || stationResult.error || linksResult.error) {
        setError(fieldResult.error?.message || stationResult.error?.message || linksResult.error?.message || 'Δεν ήταν δυνατή η φόρτωση των συνδέσεων.');
      } else {
        setAllowed(true);
        setFields(fieldResult.data ?? []);
        setStations(stationResult.data ?? []);
        setActiveLinks(linksResult.count ?? 0);
        setLinkedFieldIds((linksResult.data ?? []).map(item => item.field_id));
      }
      setLoading(false);
    }
    load().catch(e => { if (!cancelled) { setError(e.message || 'Σφάλμα φόρτωσης.'); setLoading(false); } });
    return () => { cancelled = true; };
  }, [activeFarm?.id, fieldId, stationId]);

  const assign = async (targetFieldId, targetStationId) => {
    if (!activeFarm?.id || !allowed || savingId) return;
    setSavingId(targetFieldId);
    try {
      const { error: rpcError } = await supabase.rpc('set_field_station_assignment', {
        p_farm_id: activeFarm.id,
        p_field_id: targetFieldId,
        p_station_id: targetStationId,
        p_reason: 'Updated from field/station detail',
      });
      if (rpcError) throw rpcError;
      appAlert('Η σύνδεση ενημερώθηκε', targetStationId ? 'Το χωράφι συνδέθηκε με την πομόνα.' : 'Η σύνδεση του χωραφιού αφαιρέθηκε.', [
        { text: 'OK', onPress: () => router.back() },
      ]);
    } catch (e) {
      appAlert('Δεν ήταν δυνατή η αλλαγή σύνδεσης', (e.message || 'Δοκιμάστε ξανά.').replaceAll('_', ' '));
    } finally {
      setSavingId(null);
    }
  };

  const field = fields.find(item => item.id === fieldId);
  const station = stations.find(item => item.id === stationId);
  const fieldsToConnect = fields.filter(item => item.station_id !== stationId);

  if (farmLoading || loading) return <SafeAreaView style={styles.safe}><View style={styles.center}><ActivityIndicator color={Colors.primary} /><Text style={styles.muted}>Φόρτωση συνδέσεων…</Text></View></SafeAreaView>;

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
        <Text style={styles.title}>{fieldId ? 'Σύνδεση χωραφιού' : 'Σύνδεση χωραφιού με πομόνα'}</Text>
        <Text style={styles.subtitle}>{fieldId ? field?.name ?? 'Χωράφι' : station?.name ?? 'Πομόνα'}</Text>
        {error ? <View style={styles.card}><Text style={styles.warning}>{error}</Text></View> : null}
        {allowed && fieldId ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Πομόνα</Text>
            <Text style={styles.muted}>Η ανάθεση ορίζει τον φυσικό σταθμό του χωραφιού. Δεν αλλάζει τις συνδέσεις χειροκίνητων βανών.</Text>
            {activeLinks > 0 ? <Text style={styles.warning}>Υπάρχουν {activeLinks} ενεργές συνδέσεις βανών. Για να αλλάξει η πομόνα πρέπει πρώτα να αποσυνδεθούν οι βάνες.</Text> : null}
            {stations.map(item => (
              <Pressable key={item.id} disabled={activeLinks > 0 || Boolean(savingId)} onPress={() => assign(fieldId, item.id)} style={[styles.option, field?.station_id === item.id && styles.optionSelected, (activeLinks > 0 || savingId) && styles.disabled]}>
                <View style={styles.optionCopy}><Text style={styles.optionTitle}>{item.name}</Text><Text style={styles.muted}>{field?.station_id === item.id ? 'Τρέχουσα σύνδεση' : 'Σύνδεση χωραφιού'}</Text></View>
                {savingId === fieldId ? <ActivityIndicator color={Colors.primary} /> : <Text style={styles.optionAction}>{field?.station_id === item.id ? 'Συνδεδεμένο' : 'Επιλογή'}</Text>}
              </Pressable>
            ))}
            {field?.station_id ? <Pressable disabled={activeLinks > 0 || Boolean(savingId)} onPress={() => assign(fieldId, null)} style={[styles.removeButton, (activeLinks > 0 || savingId) && styles.disabled]}><Text style={styles.removeText}>Αφαίρεση σύνδεσης σταθμού</Text></Pressable> : null}
          </View>
        ) : null}
        {allowed && stationId ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Χωράφια προς σύνδεση</Text>
            <Text style={styles.muted}>Επίλεξε χωράφι για να το συνδέσεις με αυτόν τον σταθμό. Ένα χωράφι μπορεί να έχει έναν στατικό σταθμό, ενώ ένας σταθμός μπορεί να εξυπηρετεί πολλά χωράφια.</Text>
            {fieldsToConnect.length ? fieldsToConnect.map(item => {
              const linked = linkedFieldIds.includes(item.id);
              const currentStationName = stations.find(row => row.id === item.station_id)?.name;
              return <Pressable key={item.id} disabled={Boolean(savingId) || linked} onPress={() => assign(item.id, stationId)} style={[styles.option, (savingId || linked) && styles.disabled]}>
                <View style={styles.optionCopy}><Text style={styles.optionTitle}>{item.name}</Text><Text style={styles.muted}>{currentStationName ? `Τώρα: ${currentStationName}` : 'Χωρίς ανάθεση σταθμού'}</Text>
                  {linked ? <Text style={styles.warning}>Υπάρχουν ενεργές βάνες · αποσύνδεσέ τες πρώτα από το χωράφι.</Text> : null}
                </View>
                {savingId === item.id ? <ActivityIndicator color={Colors.primary} /> : <Text style={styles.optionAction}>{linked ? 'Μη διαθέσιμο' : 'Σύνδεση εδώ'}</Text>}
              </Pressable>;
            }) : <Text style={styles.muted}>Όλα τα ενεργά χωράφια είναι ήδη συνδεδεμένα με αυτή την πομόνα.</Text>}
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  back: { color: Colors.primary, fontWeight: '700', marginBottom: 12 },
  title: { color: Colors.text, fontSize: 24, fontWeight: '800' },
  subtitle: { color: Colors.subtle, marginTop: 4, marginBottom: 14 },
  card: { backgroundColor: Colors.white, borderRadius: 14, padding: 15, marginTop: 10 },
  cardTitle: { color: Colors.text, fontSize: 16, fontWeight: '800', marginBottom: 7 },
  option: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: Colors.background },
  optionSelected: { backgroundColor: Colors.primary + '0A' },
  optionCopy: { flex: 1 },
  optionTitle: { color: Colors.text, fontSize: 14, fontWeight: '700' },
  optionAction: { color: Colors.primary, fontSize: 12, fontWeight: '800' },
  removeButton: { backgroundColor: Colors.background, borderRadius: 10, padding: 12, alignItems: 'center', marginTop: 12 },
  removeText: { color: Colors.danger, fontSize: 12, fontWeight: '800' },
  muted: { color: Colors.subtle, fontSize: 12, lineHeight: 18, marginBottom: 5 },
  warning: { color: Colors.danger, fontSize: 12, lineHeight: 18 },
  disabled: { opacity: 0.45 },
});