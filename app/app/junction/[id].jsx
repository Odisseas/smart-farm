import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { useFarm } from '../../context/FarmContext';
import { supabase } from '../../lib/supabase';
import { getFarmReadModel } from '../../lib/farmApi';

function DetailRow({ label, value }) {
  return <View style={styles.detailRow}><Text style={styles.label}>{label}</Text><Text style={styles.value}>{value || 'Δεν έχει καταγραφεί'}</Text></View>;
}

export default function JunctionDetailScreen() {
  const params = useLocalSearchParams();
  const junctionId = Array.isArray(params.id) ? params.id[0] : params.id;
  const router = useRouter();
  const { activeFarm, loading: farmLoading } = useFarm();
  const [junction, setJunction] = useState(null);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!activeFarm?.id || !junctionId) return;
    setError('');
    const [permission, model] = await Promise.all([
      supabase.rpc('has_farm_permission', { p_farm_id: activeFarm.id, p_permission: 'farm.structure.manage' }),
      getFarmReadModel(activeFarm.id),
    ]);
    if (permission.error) throw permission.error;
    const station = model.stations.find(item => item.junctions.some(valve => valve.id === junctionId));
    const valve = station?.junctions.find(item => item.id === junctionId);
    if (!valve) throw new Error('Αυτή η βάνα δεν είναι διαθέσιμη στην ενεργή εκμετάλλευση.');
    setCanManage(Boolean(permission.data));
    setJunction({ ...valve, station, fields: valve.fields.filter(field => !field.archived_at) });
  }, [activeFarm?.id, junctionId]);

  useFocusEffect(useCallback(() => {
    let cancelled = false;
    setLoading(true);
    load().catch(loadError => { if (!cancelled) setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση των στοιχείων της βάνας.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [load]));

  const refresh = async () => {
    setRefreshing(true);
    try { await load(); }
    catch (loadError) { setError(loadError.message || 'Δεν ήταν δυνατή η ανανέωση των στοιχείων της βάνας.'); }
    finally { setRefreshing(false); }
  };

  if (farmLoading || loading) return <SafeAreaView style={styles.safe}><View style={styles.center}>
    <ActivityIndicator size="large" color={Colors.primary} /><Text style={styles.muted}>Φόρτωση στοιχείων βάνας…</Text>
  </View></SafeAreaView>;

  return <SafeAreaView style={styles.safe}>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={Colors.primary} />}>
      <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω στο δίκτυο</Text></Pressable>
      <Text style={styles.title}>{junction?.name || 'Χειροκίνητη βάνα'}</Text>
      <Text style={styles.subtitle}>{activeFarm?.name || 'Ενεργή εκμετάλλευση'} · Χειροκίνητη βάνα σύνδεσης</Text>
      {error ? <View style={styles.card}><Text style={styles.error}>{error}</Text></View> : null}
      {junction ? <>
        <View style={styles.warningCard}>
          <Text style={styles.warningTitle}>Χειροκίνητη βάνα · άγνωστη φυσική θέση</Text>
          <Text style={styles.warningText}>Αυτή η εγγραφή περιγράφει μόνο τον κατάλογο βανών και τις συνδέσεις της με χωράφια. Η εφαρμογή δεν παρακολουθεί ούτε ελέγχει τη βάνα και δεν πρέπει να συναχθεί από αυτή την οθόνη αν είναι ανοικτή ή κλειστή.</Text>
        </View>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Στοιχεία βάνας</Text>
          <DetailRow label="Αντλιοστάσιο" value={junction.station?.name} />
          <DetailRow label="Δημιουργήθηκε" value={junction.created_at ? new Date(junction.created_at).toLocaleString('el-GR', { dateStyle: 'medium', timeStyle: 'short' }) : null} />
          <DetailRow label="Τελευταία ενημέρωση" value={junction.updated_at ? new Date(junction.updated_at).toLocaleString('el-GR', { dateStyle: 'medium', timeStyle: 'short' }) : null} />
          <DetailRow label="Σημειώσεις" value={junction.notes} />
          {canManage ? <Pressable onPress={() => router.push(`/structure/edit?kind=junction&id=${junction.id}`)} style={styles.action}><Text style={styles.actionText}>Επεξεργασία στοιχείων βάνας</Text></Pressable> : null}
        </View>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Συνδεδεμένα χωράφια · {junction.fields.length}</Text>
          {junction.fields.length ? junction.fields.map(field => <Pressable key={field.id} onPress={() => router.push(`/field/${field.id}`)} style={styles.fieldRow}>
            <View style={styles.flex}><Text style={styles.fieldName}>{field.name}</Text><Text style={styles.muted}>{field.crop_type || 'Δεν έχει οριστεί καλλιέργεια'}{field.area_stremma != null ? ` · ${field.area_stremma} στρ.` : ''}</Text></View>
            <Text style={styles.link}>Άνοιγμα χωραφιού ›</Text>
          </Pressable>) : <Text style={styles.muted}>Δεν υπάρχουν ενεργές συνδέσεις με χωράφια.</Text>}
          {canManage ? <Pressable onPress={() => router.push(`/structure/link?stationId=${junction.station_id}`)} style={styles.action}><Text style={styles.actionText}>Διαχείριση συνδέσεων χωραφιών</Text></Pressable> : null}
        </View>
      </> : null}
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 36 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  back: { color: Colors.primary, fontWeight: '700', marginBottom: 12 },
  title: { color: Colors.text, fontSize: 25, fontWeight: '800' },
  subtitle: { color: Colors.subtle, fontSize: 12, marginTop: 4, marginBottom: 14 },
  card: { backgroundColor: Colors.white, borderRadius: 14, padding: 15, marginBottom: 12 },
  cardTitle: { color: Colors.text, fontSize: 15, fontWeight: '800', marginBottom: 10 },
  detailRow: { borderTopWidth: 1, borderTopColor: Colors.background, paddingVertical: 9 },
  label: { color: Colors.subtle, fontSize: 11, fontWeight: '700' },
  value: { color: Colors.text, fontSize: 13, marginTop: 3 },
  muted: { color: Colors.subtle, fontSize: 12, lineHeight: 18, marginTop: 3 },
  warningCard: { backgroundColor: '#fff7e6', borderColor: '#e7c98b', borderWidth: 1, borderRadius: 12, padding: 13, marginBottom: 12 },
  warningTitle: { color: '#76551b', fontSize: 12, fontWeight: '800', marginBottom: 4 },
  warningText: { color: '#76551b', fontSize: 12, lineHeight: 18 },
  fieldRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: Colors.background, paddingVertical: 11 },
  flex: { flex: 1 },
  fieldName: { color: Colors.text, fontSize: 13, fontWeight: '700' },
  link: { color: Colors.primary, fontSize: 11, fontWeight: '800' },
  action: { alignSelf: 'flex-start', borderWidth: 1, borderColor: Colors.primary, borderRadius: 8, paddingHorizontal: 11, paddingVertical: 8, marginTop: 10 },
  actionText: { color: Colors.primary, fontSize: 11, fontWeight: '800' },
  error: { color: Colors.danger, fontSize: 12 },
});
