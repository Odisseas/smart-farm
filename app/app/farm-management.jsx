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
      setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση της δομής της εκμετάλλευσης.');
    } finally {
      setLoading(false);
    }
  }, [activeFarm?.id]);

  useFocusEffect(useCallback(() => {
    load();
  }, [load]));

  const stationName = id => stations.find(station => station.id === id)?.name ?? 'Δεν έχει οριστεί αντλιοστάσιο';

  if (farmLoading || loading) {
    return <SafeAreaView style={styles.safe}><View style={styles.center}><ActivityIndicator color={Colors.primary} /><Text style={styles.muted}>Φόρτωση δομής εκμετάλλευσης…</Text></View></SafeAreaView>;
  }

  if (!activeFarm?.id) {
    return <SafeAreaView style={styles.safe}><View style={styles.content}>
      <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
      <Text style={styles.title}>Διαχείριση εκμετάλλευσης</Text>
      <View style={styles.card}><Text style={styles.muted}>Επίλεξε εκμετάλλευση πριν διαχειριστείς τη δομή της.</Text>
        <Pressable style={styles.primaryButton} onPress={() => router.push('/farms')}><Text style={styles.primaryButtonText}>Επιλογή εκμετάλλευσης</Text></Pressable>
      </View>
    </View></SafeAreaView>;
  }

  if (!canManage) {
    return <SafeAreaView style={styles.safe}><View style={styles.content}>
      <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
      <Text style={styles.title}>Διαχείριση εκμετάλλευσης</Text>
      <View style={styles.card}><Text style={styles.cardTitle}>Απαιτείται ρόλος Ιδιοκτήτη ή Διαχειριστή</Text><Text style={styles.muted}>Ο τρέχων ρόλος σου επιτρέπει την προβολή πληροφοριών, αλλά όχι την αλλαγή χωραφιών, αντλιοστασίων ή του καταλόγου χειροκίνητων βανών.</Text></View>
    </View></SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
        <Text style={styles.title}>Διαχείριση εκμετάλλευσης</Text>
        <Text style={styles.subtitle}>{activeFarm.name} · Δομή και μέλη</Text>
        {activeFarm.name.startsWith('DEMO ·') ? (
          <View style={styles.demoNotice}>
            <Text style={styles.demoNoticeTitle}>ΜΟΝΟ ΕΚΠΑΙΔΕΥΤΙΚΑ ΔΕΔΟΜΕΝΑ</Text>
            <Text style={styles.demoNoticeText}>Όλες οι εγγραφές αυτής της εκμετάλλευσης είναι φανταστικά εκπαιδευτικά δεδομένα. Δεν αναπαριστούν φυσική εγκατάσταση, θέση βανών, τηλεμετρία αισθητήρων, κατάσταση τροφοδοσίας ή ρυθμίσεις ασφαλείας.</Text>
          </View>
        ) : null}

        {error ? <View style={styles.errorCard}><Text style={styles.errorText}>{error}</Text><Pressable onPress={load}><Text style={styles.action}>Δοκιμή ξανά</Text></Pressable></View> : null}

        <Section title="Χωράφια" count={fields.length}>
          {fields.map((field, index) => (
            <View key={field.id} style={[styles.recordRow, index < fields.length - 1 && styles.rowBorder]}>
              <View style={styles.recordCopy}>
                <Text style={styles.actionTitle}>{field.name}</Text>
                <Text style={styles.muted}>{field.crop_type || 'Δεν έχει καταχωριστεί καλλιέργεια'} · {stationName(field.station_id)}</Text>
                {field.area_stremma != null ? <Text style={styles.muted}>{field.area_stremma} στρ.</Text> : null}
              </View>
              <View style={styles.recordActions}>
                <Pressable onPress={() => router.push(`/field-profile/${field.id}`)}><Text style={styles.action}>Επεξεργασία</Text></Pressable>
                <Pressable onPress={() => router.push(`/structure/link?fieldId=${field.id}`)}><Text style={styles.action}>Βάνες</Text></Pressable>
              </View>
            </View>
          ))}
          {!fields.length ? <Text style={styles.empty}>Δεν έχουν προστεθεί ακόμη χωράφια.</Text> : null}
          <ActionRow title="Προσθήκη χωραφιού" description="Δημιούργησε το προφίλ του χωραφιού και καταχώρισε τα στοιχεία της καλλιέργειας." action="+ Προσθήκη" onPress={() => router.push('/structure/new?kind=field')} last />
        </Section>

        <Section title="Αντλιοστάσια" count={stations.length}>
          {stations.map((station, index) => {
            const stationJunctions = junctions.filter(junction => junction.station_id === station.id);
            return (
              <View key={station.id} style={[styles.recordBlock, index < stations.length - 1 && styles.rowBorder]}>
                <View style={styles.recordRow}>
                  <View style={styles.recordCopy}>
                    <Text style={styles.actionTitle}>{station.name}</Text>
                    <Text style={styles.muted}>{stationJunctions.length} {stationJunctions.length === 1 ? 'χειροκίνητη βάνα' : 'χειροκίνητες βάνες'}</Text>
                  </View>
                  <Pressable onPress={() => router.push(`/structure/edit?kind=station&id=${station.id}`)}><Text style={styles.action}>Επεξεργασία</Text></Pressable>
                </View>
                {stationJunctions.map(junction => (
                  <View key={junction.id} style={styles.nestedRow}>
                    <Text style={styles.muted}>↳ {junction.name}</Text>
                    <Pressable onPress={() => router.push(`/structure/edit?kind=junction&id=${junction.id}`)}><Text style={styles.action}>Επεξεργασία</Text></Pressable>
                  </View>
                ))}
                <Pressable style={styles.inlineAdd} onPress={() => router.push(`/structure/new?kind=junction&stationId=${station.id}`)}>
                  <Text style={styles.inlineAddText}>+ Προσθήκη χειροκίνητης βάνας στο {station.name}</Text>
                </Pressable>
              </View>
            );
          })}
          {!stations.length ? <Text style={styles.empty}>Δεν έχουν προστεθεί ακόμη αντλιοστάσια.</Text> : null}
          <ActionRow title="Προσθήκη αντλιοστασίου" description="Καταχώρισε ένα αντλιοστάσιο. Η ενέργεια δεν ρυθμίζει ούτε ενεργοποιεί εξοπλισμό." action="+ Προσθήκη" onPress={() => router.push('/structure/new?kind=station')} last />
        </Section>

        <Section title="Χειροκίνητες βάνες" count={junctions.length}>
          <Text style={styles.sectionNote}>Οι βάνες ανήκουν σε ένα αντλιοστάσιο. Χρησιμοποίησε την ενέργεια «Βάνες» σε κάθε χωράφι για να συνδέσεις ή να αποσυνδέσεις κοινόχρηστες βάνες. Αυτές οι εγγραφές δεν δηλώνουν τη φυσική θέση των βανών.</Text>
          {junctions.length ? junctions.map((junction, index) => (
            <ActionRow key={junction.id} title={junction.name} description={stationName(junction.station_id)} action="Επεξεργασία" onPress={() => router.push(`/structure/edit?kind=junction&id=${junction.id}`)} last={index === junctions.length - 1} />
          )) : <Text style={styles.empty}>Δεν έχουν καταχωριστεί χειροκίνητες βάνες.</Text>}
        </Section>

        <Section title="Μέλη εκμετάλλευσης">
          <ActionRow title="Άτομα και ρόλοι" description="Δες τα μέλη, τους ρόλους τους και τις προσκλήσεις." action="Διαχείριση ›" onPress={() => router.push('/members')} last />
        </Section>
        <Text style={styles.footnote}>Οι αλλαγές εδώ ενημερώνουν μόνο τον κατάλογο της εκμετάλλευσης και τις συνδέσεις της εφαρμογής. Δεν ενεργοποιούν αντλίες, δεν μετακινούν βάνες και δεν επιβεβαιώνουν τη φυσική υδραυλική εγκατάσταση.</Text>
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
