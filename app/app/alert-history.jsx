import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Colors } from '../constants/colors';
import { useFarm } from '../context/FarmContext';
import { supabase } from '../lib/supabase';

const SEVERITY = {
  info: { label: 'Πληροφορία', color: Colors.info },
  warning: { label: 'Προειδοποίηση', color: Colors.warning },
  critical: { label: 'Κρίσιμο', color: Colors.danger },
};

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('el-GR', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false,
    })
    : '—';
}

export default function AlertHistoryScreen() {
  const router = useRouter();
  const { activeFarm } = useFarm();
  const [alerts, setAlerts] = useState([]);
  const [profiles, setProfiles] = useState({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!activeFarm?.id) {
      setAlerts([]);
      setProfiles({});
      setLoading(false);
      return;
    }

    setError('');
    const { data, error: queryError } = await supabase
      .from('alerts')
      .select('id,title,summary,severity,category,source_type,created_at,resolved_at,resolved_by,resolved_reason,station_id,schedule_id')
      .eq('farm_id', activeFarm.id)
      .eq('status', 'resolved')
      .not('resolved_at', 'is', null)
      .order('resolved_at', { ascending: false })
      .limit(100);

    if (queryError) {
      setError(queryError.message || 'Δεν ήταν δυνατή η φόρτωση του ιστορικού.');
      setAlerts([]);
      setProfiles({});
      return;
    }

    const rows = data ?? [];
    setAlerts(rows);
    const actorIds = [...new Set(rows.map(row => row.resolved_by).filter(Boolean))];
    if (!actorIds.length) {
      setProfiles({});
      return;
    }

    const { data: people, error: profileError } = await supabase
      .from('profiles')
      .select('user_id,full_name')
      .in('user_id', actorIds);

    if (profileError) {
      // The resolution remains visible even if a profile name is unavailable.
      setProfiles({});
      return;
    }

    setProfiles(Object.fromEntries((people ?? []).map(person => [person.user_id, person.full_name])));
  }, [activeFarm?.id]);

  useEffect(() => {
    let cancelled = false;
    async function initialLoad() {
      setLoading(true);
      await load();
      if (!cancelled) setLoading(false);
    }
    initialLoad();
    return () => { cancelled = true; };
  }, [load]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.center}>
          <ActivityIndicator color={Colors.primary} />
          <Text style={styles.muted}>Φόρτωση ιστορικού…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={Colors.primary} />}
      >
        <Pressable onPress={() => router.back()}>
          <Text style={styles.back}>‹ Πίσω στις ειδοποιήσεις</Text>
        </Pressable>

        <Text style={styles.title}>Ιστορικό επιλύσεων</Text>
        <Text style={styles.subtitle}>{activeFarm?.name ?? 'Δεν έχει επιλεγεί εκμετάλλευση'}</Text>
        <Text style={styles.intro}>Καταγεγραμμένα λειτουργικά συμβάντα που έχουν επιλυθεί. Η επίλυση κλείνει την ειδοποίηση· δεν επιβεβαιώνει από μόνη της ότι διορθώθηκε η υποκείμενη φυσική ή λειτουργική κατάσταση.</Text>

        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={refresh}><Text style={styles.retry}>Δοκιμή ξανά</Text></Pressable>
          </View>
        ) : null}

        {!error && !alerts.length ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>Δεν υπάρχουν επιλυμένα συμβάντα</Text>
            <Text style={styles.muted}>Όταν επιλυθούν λειτουργικές ειδοποιήσεις, θα εμφανιστούν εδώ μαζί με την αιτιολογία τους.</Text>
          </View>
        ) : alerts.map(alert => {
          const severity = SEVERITY[alert.severity] ?? SEVERITY.info;
          const actor = alert.resolved_by ? profiles[alert.resolved_by] : null;
          return (
            <View key={alert.id} style={styles.alertCard}>
              <View style={styles.alertTop}>
                <Text style={styles.alertTitle}>{alert.title}</Text>
                <View style={[styles.severityPill, { borderColor: severity.color }]}>
                  <Text style={[styles.severityText, { color: severity.color }]}>{severity.label}</Text>
                </View>
              </View>
              {!!alert.summary && <Text style={styles.summary}>{alert.summary}</Text>}
              <View style={styles.divider} />
              <Text style={styles.resolutionLabel}>Αιτιολογία επίλυσης</Text>
              <Text style={styles.reason}>{alert.resolved_reason || 'Δεν καταγράφηκε αιτιολογία.'}</Text>
              <View style={styles.meta}>
                <Text style={styles.metaLabel}>Επιλύθηκε</Text>
                <Text style={styles.metaValue}>{formatDate(alert.resolved_at)}</Text>
              </View>
              <View style={styles.meta}>
                <Text style={styles.metaLabel}>Από</Text>
                <Text style={styles.metaValue}>{actor || 'Μη διαθέσιμο όνομα'}</Text>
              </View>
              <Text style={styles.created}>Αρχική καταγραφή: {formatDate(alert.created_at)}</Text>
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  back: { color: Colors.primary, fontWeight: '700', marginBottom: 14 },
  title: { color: Colors.text, fontSize: 25, fontWeight: '800' },
  subtitle: { color: Colors.subtle, fontSize: 12, marginTop: 4 },
  intro: { color: Colors.subtle, fontSize: 11, lineHeight: 17, marginTop: 12, marginBottom: 16 },
  muted: { color: Colors.subtle, fontSize: 11, lineHeight: 16 },
  alertCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: Colors.background },
  alertTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  alertTitle: { flex: 1, color: Colors.text, fontSize: 14, fontWeight: '800' },
  severityPill: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 7, paddingVertical: 3 },
  severityText: { fontSize: 9, fontWeight: '800' },
  summary: { color: Colors.text, fontSize: 12, lineHeight: 18, marginTop: 7 },
  divider: { height: 1, backgroundColor: Colors.background, marginVertical: 12 },
  resolutionLabel: { color: Colors.subtle, fontSize: 10, fontWeight: '800', textTransform: 'uppercase' },
  reason: { color: Colors.text, fontSize: 13, lineHeight: 19, fontWeight: '600', marginTop: 4 },
  meta: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, marginTop: 10 },
  metaLabel: { color: Colors.subtle, fontSize: 10 },
  metaValue: { color: Colors.text, fontSize: 10, fontWeight: '700', textAlign: 'right', flexShrink: 1 },
  created: { color: Colors.subtle, fontSize: 9, marginTop: 12 },
  emptyCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16 },
  emptyTitle: { color: Colors.text, fontSize: 14, fontWeight: '800', marginBottom: 5 },
  errorCard: { backgroundColor: Colors.danger + '12', borderRadius: 12, padding: 12, marginBottom: 14 },
  errorText: { color: Colors.danger, fontSize: 12 },
  retry: { color: Colors.primary, fontWeight: '700', marginTop: 8 },
});
