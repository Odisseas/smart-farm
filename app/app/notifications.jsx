import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useAppAlert } from '../context/DialogContext';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Colors } from '../constants/colors';
import { useAuth } from '../context/auth';
import { useFarm } from '../context/FarmContext';
import { supabase } from '../lib/supabase';
import PushNotificationSettings from '../components/PushNotificationSettings';
import SegmentedTabs from '../components/SegmentedTabs';
import { resolveNotificationRoute } from '../lib/notificationRouting.mjs';
import { countOpenIncidents, filterAndSortNotifications } from '../lib/notificationInbox.mjs';

const CATEGORIES = [
  { key: 'power', label: 'Τροφοδοσία', description: 'Διακοπές και αποκατάσταση τροφοδοσίας.' },
  { key: 'irrigation', label: 'Άρδευση', description: 'Έναρξη, διακοπή και διαχείριση προγραμμάτων.' },
  { key: 'safety', label: 'Ασφάλεια', description: 'Αποτυχίες και αβέβαιη κατάσταση αντλίας.' },
  { key: 'connectivity', label: 'Συνδεσιμότητα', description: 'Επικοινωνία σταθμών και ελεγκτών.' },
  { key: 'device_health', label: 'Υγεία συσκευών', description: 'Κατάσταση ελεγκτών και αισθητήρων.' },
  { key: 'administration', label: 'Διαχείριση', description: 'Ενέργειες και αλλαγές εκμετάλλευσης.' },
];

const SEVERITY = {
  info: { label: 'Πληροφορία', color: Colors.info },
  warning: { label: 'Προειδοποίηση', color: Colors.warning },
  critical: { label: 'Κρίσιμο', color: Colors.danger },
};

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('el-GR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
    : '—';
}

export default function NotificationsScreen() {
  const appAlert = useAppAlert();
  const router = useRouter();
  const { user } = useAuth();
  const { activeFarm } = useFarm();
  const [notifications, setNotifications] = useState([]);
  const [preferences, setPreferences] = useState({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [savingPreference, setSavingPreference] = useState(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [inboxFilter, setInboxFilter] = useState('all');
  const [activeView, setActiveView] = useState('inbox');
  const [error, setError] = useState('');

  const unreadCount = useMemo(() => notifications.filter(item => !item.read_at).length, [notifications]);
  const openIncidentCount = useMemo(() => countOpenIncidents(notifications), [notifications]);
  const visibleNotifications = useMemo(
    () => filterAndSortNotifications(notifications, inboxFilter),
    [notifications, inboxFilter],
  );

  const load = useCallback(async () => {
    if (!user?.id) {
      setNotifications([]);
      setPreferences({});
      setLoading(false);
      return;
    }
    setError('');
    const preferencePromise = supabase.from('user_notification_preferences')
      .select('category,channel,enabled')
      .eq('user_id', user.id)
      .eq('channel', 'in_app');
    const inboxPromise = activeFarm?.id
      ? supabase.from('notifications')
        .select('id,farm_id,alert_id,category,severity,title,body,recipient_reason,created_at,read_at,route_schema_version,route_type,route_resource_id,alert:alerts!notifications_alert_same_farm(status,occurrence_count,last_occurred_at,resolved_at)')
        .eq('farm_id', activeFarm.id)
        .eq('recipient_user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(100)
      : Promise.resolve({ data: [], error: null });

    const [preferenceResult, inboxResult] = await Promise.all([preferencePromise, inboxPromise]);
    if (preferenceResult.error || inboxResult.error) {
      setError(preferenceResult.error?.message || inboxResult.error?.message || 'Δεν ήταν δυνατή η φόρτωση ειδοποιήσεων.');
      return;
    }

    const nextPreferences = {};
    for (const row of preferenceResult.data ?? []) nextPreferences[row.category] = row.enabled;
    setPreferences(nextPreferences);
    setNotifications(inboxResult.data ?? []);
  }, [user?.id, activeFarm?.id]);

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

  useEffect(() => {
    if (!activeFarm?.id || !user?.id) return undefined;
    const channel = supabase.channel(`notification-center-${user.id}-${activeFarm.id}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'notifications',
        filter: `farm_id=eq.${activeFarm.id}`,
      }, load)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [activeFarm?.id, user?.id, load]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const updatePreference = async (category, enabled) => {
    if (!user?.id || savingPreference) return;
    setSavingPreference(category);
    const previous = preferences[category] ?? true;
    setPreferences(current => ({ ...current, [category]: enabled }));
    try {
      const { error: saveError } = await supabase.from('user_notification_preferences').upsert({
        user_id: user.id,
        category,
        channel: 'in_app',
        enabled,
      }, { onConflict: 'user_id,category,channel' });
      if (saveError) throw saveError;
    } catch (saveError) {
      setPreferences(current => ({ ...current, [category]: previous }));
      appAlert('Δεν αποθηκεύτηκε η ρύθμιση', saveError.message || 'Δοκιμάστε ξανά.');
    } finally {
      setSavingPreference(null);
    }
  };

  const markRead = async notification => {
    if (!user?.id || notification.read_at) return;
    const readAt = new Date().toISOString();
    setNotifications(current => current.map(item => item.id === notification.id ? { ...item, read_at: readAt } : item));
    const { error: updateError } = await supabase.from('notifications')
      .update({ read_at: readAt })
      .eq('id', notification.id)
      .eq('farm_id', activeFarm?.id)
      .eq('recipient_user_id', user.id);
    if (updateError) {
      setNotifications(current => current.map(item => item.id === notification.id ? { ...item, read_at: null } : item));
      appAlert('Δεν ενημερώθηκε η ειδοποίηση', updateError.message || 'Δοκιμάστε ξανά.');
    }
  };

  const markAllRead = async () => {
    if (!user?.id || !activeFarm?.id || !unreadCount || markingAll) return;
    setMarkingAll(true);
    const readAt = new Date().toISOString();
    try {
      const { error: updateError } = await supabase.from('notifications')
        .update({ read_at: readAt })
        .eq('farm_id', activeFarm.id)
        .eq('recipient_user_id', user.id)
        .is('read_at', null);
      if (updateError) throw updateError;
      setNotifications(current => current.map(item => item.read_at ? item : { ...item, read_at: readAt }));
    } catch (updateError) {
      appAlert('Δεν ενημερώθηκαν οι ειδοποιήσεις', updateError.message || 'Δοκιμάστε ξανά.');
      await load();
    } finally {
      setMarkingAll(false);
    }
  };

  if (loading) {
    return <SafeAreaView style={styles.safeArea}><View style={styles.center}>
      <ActivityIndicator color={Colors.primary} />
      <Text style={styles.muted}>Φόρτωση ειδοποιήσεων…</Text>
    </View></SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={Colors.primary} />}
      >
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text style={styles.title}>Ειδοποιήσεις</Text>
            <Text style={styles.subtitle}>{activeFarm?.name ?? 'Δεν έχει επιλεγεί εκμετάλλευση'}</Text>
          </View>
          {unreadCount > 0 ? <View style={styles.unreadBadge}><Text style={styles.unreadBadgeText}>{unreadCount} νέες</Text></View> : null}
        </View>

        <SegmentedTabs
          tabs={[
            { key: 'inbox', label: 'Ειδοποιήσεις' },
            { key: 'preferences', label: 'Προτιμήσεις' },
          ]}
          value={activeView}
          onChange={setActiveView}
          style={{ marginHorizontal: 0, marginBottom: 16 }}
        />

        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={refresh}><Text style={styles.retry}>Δοκιμή ξανά</Text></Pressable>
          </View>
        ) : null}

        {activeView === 'preferences' ? (
          <>
            <View style={styles.sectionHeading}>
              <Text style={styles.sectionTitle}>Ειδοποιήσεις push</Text>
              <Text style={styles.muted}>Ειδοποιήσεις στη συσκευή, ακόμη κι όταν η εφαρμογή δεν είναι ανοιχτή.</Text>
            </View>
            <PushNotificationSettings />

            <View style={styles.sectionHeading}>
              <Text style={styles.sectionTitle}>Προτιμήσεις εντός εφαρμογής</Text>
              <Text style={styles.muted}>Οι ρυθμίσεις ισχύουν για τον λογαριασμό σου σε όλες τις εκμεταλλεύσεις.</Text>
            </View>
            <View style={styles.card}>
              {CATEGORIES.map((category, index) => {
                const enabled = preferences[category.key] ?? true;
                return (
                  <View key={category.key} style={[styles.preferenceRow, index < CATEGORIES.length - 1 && styles.rowBorder]}>
                    <View style={styles.preferenceText}>
                      <Text style={styles.preferenceLabel}>{category.label}</Text>
                      <Text style={styles.muted}>{category.description}</Text>
                    </View>
                    <Switch
                      value={enabled}
                      onValueChange={value => updatePreference(category.key, value)}
                      disabled={Boolean(savingPreference)}
                      trackColor={{ false: Colors.offline, true: Colors.primary }}
                      thumbColor={Colors.white}
                    />
                  </View>
                );
              })}
            </View>
            <Text style={styles.footnote}>Οι ειδοποιήσεις email δεν είναι ακόμη διαθέσιμες. Οι ειδοποιήσεις εντός εφαρμογής και push ακολουθούν ξεχωριστές προσωπικές επιλογές ανά κατηγορία.</Text>
          </>
        ) : (
          <>
            <Pressable style={styles.historyLink} onPress={() => router.push('/alert-history')}>
              <Text style={styles.historyLinkText}>Ιστορικό επιλύσεων</Text>
              <Text style={styles.historyLinkArrow}>›</Text>
            </Pressable>

            <View style={[styles.sectionHeading, styles.inboxHeading]}>
              <View style={styles.inboxTitleRow}>
                <Text style={styles.sectionTitle}>Εισερχόμενα</Text>
                {unreadCount > 0 ? (
                  <Pressable onPress={markAllRead} disabled={markingAll}>
                    <Text style={styles.markAll}>{markingAll ? 'Αποθήκευση…' : 'Σήμανση όλων ως αναγνωσμένων'}</Text>
                  </Pressable>
                ) : null}
              </View>
              <Text style={styles.muted}>Προσωπικές ειδοποιήσεις για την επιλεγμένη εκμετάλλευση.</Text>
            </View>

            <View style={styles.inboxSummary}>
              <View>
                <Text style={styles.summaryValue}>{openIncidentCount}</Text>
                <Text style={styles.summaryLabel}>Ανοιχτά συμβάντα</Text>
              </View>
              <View>
                <Text style={styles.summaryValue}>{unreadCount}</Text>
                <Text style={styles.summaryLabel}>Νέες ειδοποιήσεις</Text>
              </View>
            </View>

            <View style={styles.filterRow}>
              {[
                { key: 'all', label: 'Όλα' },
                { key: 'unread', label: 'Νέα' },
                { key: 'open', label: 'Ανοιχτά' },
              ].map(filter => (
                <Pressable
                  key={filter.key}
                  onPress={() => setInboxFilter(filter.key)}
                  style={[styles.filterChip, inboxFilter === filter.key && styles.filterChipActive]}
                >
                  <Text style={[styles.filterText, inboxFilter === filter.key && styles.filterTextActive]}>{filter.label}</Text>
                </Pressable>
              ))}
            </View>

            {!visibleNotifications.length ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyTitle}>
                  {!notifications.length ? 'Δεν υπάρχουν ειδοποιήσεις' : 'Δεν υπάρχουν αντίστοιχες ειδοποιήσεις'}
                </Text>
                <Text style={styles.muted}>
                  {!notifications.length
                    ? 'Όταν προκύψουν λειτουργικά συμβάντα που σε αφορούν, θα εμφανιστούν εδώ.'
                    : 'Δοκίμασε διαφορετικό φίλτρο για να δεις άλλες ειδοποιήσεις.'}
                </Text>
              </View>
            ) : visibleNotifications.map(notification => {
              const severity = SEVERITY[notification.severity] ?? SEVERITY.info;
              const isOpen = notification.alert?.status === 'open';
              const isResolved = notification.alert?.status === 'resolved';
              const occurrences = notification.alert?.occurrence_count ?? 1;
              return (
                <Pressable
                  key={notification.id}
                  onPress={() => {
                    void markRead(notification);
                    const destination = resolveNotificationRoute(notification, activeFarm?.id);
                    if (destination) router.push(destination);
                  }}
                  style={[styles.notificationCard, !notification.read_at && styles.unreadCard]}
                >
                  <View style={styles.notificationTop}>
                    <Text style={styles.notificationTitle}>{notification.title}</Text>
                    <View style={[styles.severityPill, { borderColor: severity.color }]}>
                      <Text style={[styles.severityText, { color: severity.color }]}>{severity.label}</Text>
                    </View>
                  </View>
                  <Text style={styles.notificationBody}>{notification.body}</Text>
                  <View style={styles.notificationFooter}>
                    <Text style={styles.categoryText}>{CATEGORIES.find(item => item.key === notification.category)?.label ?? notification.category}</Text>
                    <Text style={styles.dateText}>{formatDate(notification.created_at)}</Text>
                  </View>
                  <View style={styles.incidentMeta}>
                    <Text style={[styles.incidentStatus, isOpen ? styles.incidentOpen : isResolved ? styles.incidentResolved : styles.incidentUnknown]}>
                      {isOpen ? 'Ανοιχτό συμβάν' : isResolved ? 'Επιλύθηκε' : 'Κατάσταση μη διαθέσιμη'}
                    </Text>
                    {occurrences > 1 ? <Text style={styles.incidentCount}>{occurrences} καταγραφές</Text> : null}
                  </View>
                  {!notification.read_at ? <Text style={styles.unreadText}>Νέα · πάτησε για επισήμανση ως αναγνωσμένη</Text> : null}
                </Pressable>
              );
            })}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  back: { color: Colors.primary, fontWeight: '700', marginBottom: 12 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 18 },
  headerText: { flex: 1 },
  title: { color: Colors.text, fontSize: 25, fontWeight: '800' },
  subtitle: { color: Colors.subtle, fontSize: 12, marginTop: 4 },
  unreadBadge: { backgroundColor: Colors.primary + '14', borderRadius: 16, paddingHorizontal: 10, paddingVertical: 6 },
  unreadBadgeText: { color: Colors.primary, fontSize: 11, fontWeight: '800' },
  historyLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: Colors.white, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, marginBottom: 12 },
  historyLinkText: { color: Colors.primary, fontSize: 12, fontWeight: '800' },
  historyLinkArrow: { color: Colors.primary, fontSize: 20, lineHeight: 20 },
  sectionHeading: { marginTop: 6, marginBottom: 10 },
  inboxHeading: { marginTop: 24 },
  inboxTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sectionTitle: { color: Colors.text, fontSize: 16, fontWeight: '800', marginBottom: 4 },
  muted: { color: Colors.subtle, fontSize: 11, lineHeight: 16 },
  card: { backgroundColor: Colors.white, borderRadius: 14, paddingHorizontal: 14, elevation: 1 },
  preferenceRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13 },
  preferenceText: { flex: 1 },
  preferenceLabel: { color: Colors.text, fontSize: 13, fontWeight: '700', marginBottom: 3 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: Colors.background },
  footnote: { color: Colors.subtle, fontSize: 10, lineHeight: 15, marginTop: 9 },
  markAll: { color: Colors.primary, fontSize: 11, fontWeight: '700' },
  inboxSummary: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  summaryValue: { color: Colors.text, fontSize: 20, fontWeight: '800' },
  summaryLabel: { color: Colors.subtle, fontSize: 10, marginTop: 2 },
  filterRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  filterChip: { borderWidth: 1, borderColor: Colors.offline, borderRadius: 16, paddingHorizontal: 13, paddingVertical: 7 },
  filterChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  filterText: { color: Colors.subtle, fontSize: 11, fontWeight: '700' },
  filterTextActive: { color: Colors.white },
  emptyCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 16 },
  emptyTitle: { color: Colors.text, fontSize: 14, fontWeight: '800', marginBottom: 5 },
  notificationCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 14, marginBottom: 9, borderWidth: 1, borderColor: Colors.background },
  unreadCard: { borderColor: Colors.primary + '70' },
  notificationTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  notificationTitle: { flex: 1, color: Colors.text, fontSize: 14, fontWeight: '800' },
  severityPill: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 7, paddingVertical: 3 },
  severityText: { fontSize: 9, fontWeight: '800' },
  notificationBody: { color: Colors.text, fontSize: 12, lineHeight: 18, marginTop: 7 },
  notificationFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 10 },
  categoryText: { color: Colors.subtle, fontSize: 10, fontWeight: '700' },
  dateText: { color: Colors.subtle, fontSize: 10 },
  unreadText: { color: Colors.primary, fontSize: 10, fontWeight: '700', marginTop: 8 },
  incidentMeta: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 9 },
  incidentStatus: { fontSize: 10, fontWeight: '800' },
  incidentOpen: { color: Colors.warning },
  incidentResolved: { color: Colors.subtle },
  incidentUnknown: { color: Colors.offline },
  incidentCount: { color: Colors.subtle, fontSize: 10 },
  errorCard: { backgroundColor: Colors.danger + '12', borderRadius: 12, padding: 12, marginBottom: 14 },
  errorText: { color: Colors.danger, fontSize: 12 },
  retry: { color: Colors.primary, fontWeight: '700', marginTop: 8 },
});
