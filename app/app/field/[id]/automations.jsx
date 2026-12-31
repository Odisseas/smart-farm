import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Colors } from '../../../constants/colors';
import { useFarm } from '../../../context/FarmContext';
import { useAppData } from '../../../context/AppDataContext';
import { getFarmDashboardData } from '../../../lib/farmApi';
import FieldWeatherProtection from '../../../components/FieldWeatherProtection';

export default function FieldAutomationsScreen() {
  const params = useLocalSearchParams();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const router = useRouter();
  const { activeFarm } = useFarm();
  const { dashboard: cachedDashboard } = useAppData();
  const farmId = activeFarm?.id ?? null;
  const [field, setField] = useState(
    cachedDashboard?.farmId === farmId ? cachedDashboard.fields?.find(item => item.id === id) ?? null : null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    if (!farmId || !id) {
      setField(null);
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const dashboard = cachedDashboard?.farmId === farmId
        ? cachedDashboard
        : await getFarmDashboardData(farmId);
      setField(dashboard?.fields?.find(item => item.id === id) ?? null);
    } catch (loadError) {
      setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση του χωραφιού.');
    } finally {
      setLoading(false);
    }
  }, [farmId, id, cachedDashboard]);

  useFocusEffect(useCallback(() => {
    load();
  }, [load]));

  useEffect(() => {
    if (cachedDashboard?.farmId === farmId) {
      const cachedField = cachedDashboard.fields?.find(item => item.id === id) ?? null;
      if (cachedField) setField(cachedField);
    }
  }, [cachedDashboard, farmId, id]);

  return <SafeAreaView style={styles.safeArea}>
    <ScrollView contentContainerStyle={styles.content}>
      <Pressable onPress={() => router.back()} accessibilityRole="button" style={styles.back}>
        <Text style={styles.backText}>‹ Πίσω στο χωράφι</Text>
      </Pressable>
      <View style={styles.heading}>
        <Text style={styles.title}>Αυτοματισμοί</Text>
        <Text style={styles.subtitle}>{field?.name ?? 'Ρυθμίσεις χωραφιού'}</Text>
      </View>
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={Colors.primary} />
          <Text style={styles.muted}>Φόρτωση ρυθμίσεων…</Text>
        </View>
      ) : error ? (
        <View style={styles.card}>
          <Text style={styles.error}>{error}</Text>
          <Pressable onPress={load}><Text style={styles.retry}>Δοκιμή ξανά</Text></Pressable>
        </View>
      ) : !field ? (
        <View style={styles.card}><Text style={styles.muted}>Το χωράφι δεν βρέθηκε στην ενεργή εκμετάλλευση.</Text></View>
      ) : (
        <FieldWeatherProtection farmId={farmId} fieldId={field.id} sensors={field.sensors ?? []} />
      )}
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
});
