import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Colors } from '../constants/colors';
import { useFarm } from '../context/FarmContext';
import { getIrrigationHistoryData } from '../lib/farmApi';
import IrrigationHistory from './IrrigationHistory';

export default function IrrigationHistorySection({ fieldId = null, stationId = null, context = 'field', emptyMessage }) {
  const router = useRouter();
  const { activeFarm } = useFarm();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    if (!activeFarm?.id) { setItems([]); setLoading(false); return; }
    setError(null);
    try {
      const result = await getIrrigationHistoryData(activeFarm.id, {
        fieldId,
        stationId,
        demoMode: activeFarm.is_demo === true,
      });
      setItems(result.items);
    } catch (loadError) {
      setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση του ιστορικού.');
    } finally {
      setLoading(false);
    }
  }, [activeFarm?.id, activeFarm?.is_demo, fieldId, stationId]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const openItem = item => router.push({
    pathname: '/irrigation/[id]',
    params: { id: item.id, kind: item.source_kind === 'simulation' ? 'demo' : 'operation' },
  });
  const openAll = () => router.push({
    pathname: '/irrigation-history',
    params: fieldId ? { fieldId } : stationId ? { stationId } : {},
  });

  if (loading) return <View style={styles.state}><ActivityIndicator size="small" color={Colors.primary} /><Text style={styles.muted}>Φόρτωση ιστορικού…</Text></View>;
  if (error) return <View style={styles.state}><Text style={styles.error}>{error}</Text><Pressable onPress={load}><Text style={styles.retry}>Δοκιμή ξανά</Text></Pressable></View>;

  return <View>
    <IrrigationHistory context={context} items={items.slice(0, 10)} onItemPress={openItem} emptyMessage={emptyMessage} />
    <Pressable onPress={openAll} accessibilityRole="button" style={({ pressed }) => [styles.showAll, pressed && styles.pressed]}>
      <Text style={styles.showAllText}>Εμφάνιση όλου του ιστορικού</Text>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  state: { minHeight: 54, alignItems: 'center', justifyContent: 'center', gap: 7, paddingVertical: 10 },
  muted: { color: Colors.subtle, fontSize: 11 },
  error: { color: Colors.danger, fontSize: 12, textAlign: 'center' },
  retry: { color: Colors.primary, fontSize: 12, fontWeight: '800', marginTop: 5 },
  showAll: { minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, marginTop: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: '#edf4fb' },
  showAllText: { color: '#245b9e', fontSize: 12, fontWeight: '800' },
  chevron: { color: '#245b9e', fontSize: 19 },
  pressed: { opacity: 0.75 },
});
