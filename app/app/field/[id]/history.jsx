import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { Colors } from '../../../constants/colors';
import { useFarm } from '../../../context/FarmContext';
import { useAppData } from '../../../context/AppDataContext';
import { getFieldIrrigationHistory, getDemoIrrigationSimulations, getFarmDashboardData } from '../../../lib/farmApi';
import IrrigationHistory from '../../../components/IrrigationHistory';

export default function FieldIrrigationHistoryScreen() {
  const params = useLocalSearchParams();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const router = useRouter();
  const { activeFarm } = useFarm();
  const { dashboard: cachedDashboard } = useAppData();
  const farmId = activeFarm?.id ?? null;
  const [fieldName, setFieldName] = useState(cachedDashboard?.fields?.find(field => field.id === id)?.name ?? 'Χωράφι');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    if (!farmId || !id) {
      setItems([]);
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const [history, simulations, farmDashboard] = await Promise.all([
        getFieldIrrigationHistory(farmId, id, 50),
        activeFarm?.is_demo ? getDemoIrrigationSimulations(farmId, { fieldId: id, limit: 100 }) : Promise.resolve([]),
        cachedDashboard?.farmId === farmId ? Promise.resolve(cachedDashboard) : getFarmDashboardData(farmId),
      ]);
      setItems([
        ...history.filter(item => Boolean(item.ended_at)).map(item => ({ ...item, source_kind: 'operation' })),
        ...simulations
          .filter(item => Boolean(item.ended_at) || ['completed', 'stopped', 'cancelled', 'failed', 'interrupted'].includes(item.status))
          .map(item => ({ ...item, source_kind: 'simulation' })),
      ].sort((a, b) => Date.parse(b.started_at ?? '') - Date.parse(a.started_at ?? '')));
      setFieldName(farmDashboard?.fields?.find(field => field.id === id)?.name ?? 'Χωράφι');
    } catch (loadError) {
      setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση του ιστορικού.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [farmId, id, activeFarm?.is_demo, cachedDashboard]);

  useFocusEffect(useCallback(() => {
    load();
  }, [load]));

  useEffect(() => {
    const name = cachedDashboard?.fields?.find(field => field.id === id)?.name;
    if (name) setFieldName(name);
  }, [cachedDashboard, id]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    load();
  }, [load]);

  return <SafeAreaView style={styles.safeArea}>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}>
      <Pressable onPress={() => router.back()} accessibilityRole="button" style={styles.back}>
        <Text style={styles.backText}>‹ Πίσω στο χωράφι</Text>
      </Pressable>
      <View style={styles.heading}>
        <Text style={styles.title}>Ιστορικό άρδευσης</Text>
        <Text style={styles.subtitle}>{fieldName} · {items.length} καταγραφές</Text>
      </View>
      {loading ? <View style={styles.center}><ActivityIndicator size="large" color={Colors.primary} /><Text style={styles.muted}>Φόρτωση ιστορικού…</Text></View>
        : error ? <View style={styles.card}><Text style={styles.error}>{error}</Text><Pressable onPress={load}><Text style={styles.retry}>Δοκιμή ξανά</Text></Pressable></View>
          : <IrrigationHistory context="field" items={items} emptyMessage="Δεν υπάρχουν καταγεγραμμένα ποτίσματα για αυτό το χωράφι."
            onItemPress={event => router.push({
              pathname: '/irrigation/[id]',
              params: { id: event.source_kind === 'simulation' ? event.id : event.operation_id, kind: event.source_kind === 'simulation' ? 'demo' : 'operation' },
            })}
          />}
      <Text style={styles.note}>Το ιστορικό συγκεντρώνει καταγεγραμμένες λειτουργίες άρδευσης και τα διαθέσιμα στοιχεία τους· δεν αποτελεί από μόνο του ανεξάρτητη απόδειξη ροής νερού.</Text>
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 44 },
  back: { alignSelf: 'flex-start', paddingVertical: 8, paddingRight: 12 },
  backText: { color: Colors.primary, fontSize: 13, fontWeight: '800' },
  heading: { marginTop: 10, marginBottom: 16, gap: 4 },
  title: { color: Colors.text, fontSize: 22, fontWeight: '900' },
  subtitle: { color: Colors.subtle, fontSize: 12 },
  center: { alignItems: 'center', justifyContent: 'center', paddingVertical: 36, gap: 10 },
  muted: { color: Colors.subtle, fontSize: 12 },
  card: { backgroundColor: Colors.card, borderRadius: 12, padding: 14 },
  error: { color: Colors.danger, fontSize: 13 },
  retry: { color: Colors.primary, fontWeight: '800', marginTop: 12 },
  note: { color: Colors.subtle, fontSize: 11, lineHeight: 16, marginTop: 14 },
});
