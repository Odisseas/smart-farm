import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { useFarm } from '../../context/FarmContext';
import { getIrrigationDetailData, getDemoIrrigationDetailData } from '../../lib/farmApi';

const dateTime = value => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('el-GR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
    : '—';
};
const duration = seconds => {
  if (!Number.isFinite(Number(seconds)) || Number(seconds) < 0) return '—';
  const minutes = Math.round(Number(seconds) / 60);
  return Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}ω ${String(minutes % 60).padStart(2, '0')}λ` : `${minutes}λ`;
};
const STATUS = {
  starting: 'Αίτημα έναρξης', running: 'Καταγεγραμμένη λειτουργία', stop_pending: 'Αίτημα διακοπής',
  state_uncertain: 'Αβέβαιη κατάσταση', interrupted: 'Διακόπηκε', completed: 'Ολοκληρώθηκε', failed: 'Απέτυχε',
};
const SOURCE = {
  manual: 'Χειροκίνητη έναρξη', scheduled: 'Έναρξη από πρόγραμμα', resume: 'Συνέχιση',
  field_switch: 'Αλλαγή χωραφιού', automatic_power_recovery: 'Αυτόματη επαναφορά τροφοδοσίας',
  local_controller: 'Τοπικός ελεγκτής',
};
const END = {
  completed: 'Ολοκληρώθηκε', manual_stop: 'Διακοπή από χειριστή', operator_stop: 'Διακοπή από χειριστή',
  schedule_end: 'Λήξη προγράμματος', schedule_elapsed: 'Ολοκληρώθηκε ο προγραμματισμένος χρόνος',
  safety_timeout: 'Λήξη ορίου ασφαλείας', timeout: 'Έληξε το χρονικό όριο',
  safety_interlock: 'Διακοπή από δικλείδα ασφαλείας', controller_failure: 'Βλάβη ελεγκτή',
  power_loss: 'Απώλεια τροφοδοσίας', operator_cancelled: 'Ακύρωση από χειριστή',
  operator_paused: 'Παύση από χειριστή', operator_stopped: 'Διακοπή από χειριστή',
  duration_elapsed: 'Ολοκληρώθηκε ο προγραμματισμένος χρόνος',
};
const EVENT = {
  operation_started: 'Έναρξη λειτουργίας', start_requested: 'Αίτημα έναρξης',
  start_confirmed: 'Επιβεβαίωση έναρξης', pause_requested: 'Αίτημα παύσης',
  stop_requested: 'Αίτημα διακοπής', operation_interrupted: 'Διακοπή λειτουργίας',
  operation_completed: 'Ολοκλήρωση λειτουργίας', operation_failed: 'Αποτυχία λειτουργίας',
  resumed: 'Συνέχιση λειτουργίας', command_queued: 'Εντολή σε αναμονή',
  command_delivered: 'Παράδοση εντολής', command_acknowledged: 'Επιβεβαίωση λήψης εντολής',
  command_succeeded: 'Επιτυχής εκτέλεση εντολής', command_failed: 'Αποτυχία εντολής',
};

function Panel({ title, children }) {
  return <View style={styles.panel}><Text style={styles.panelTitle}>{title}</Text>{children}</View>;
}
function Info({ label, value }) {
  return <View style={styles.infoRow}><Text style={styles.infoLabel}>{label}</Text><Text style={styles.infoValue}>{value || '—'}</Text></View>;
}
function TimelineItem({ title, time, detail, last }) {
  return <View style={styles.timelineRow}>
    <View style={styles.timelineRail}><View style={styles.timelineDot} />{!last ? <View style={styles.timelineLine} /> : null}</View>
    <View style={styles.timelineCopy}>
      <Text style={styles.timelineTitle}>{title}</Text>
      <Text style={styles.muted}>{dateTime(time)}</Text>
      {detail ? <Text style={styles.body}>{detail}</Text> : null}
    </View>
  </View>;
}
function ReadingChart({ title, unit, readings }) {
  const valid = readings.filter(item => item.quality === 'valid' && Number.isFinite(Number(item.value)));
  if (!valid.length) return <View style={styles.chartEmpty}><Text style={styles.muted}>Δεν υπάρχουν μετρήσεις διαθέσιμες κατά τη διάρκεια αυτής της άρδευσης.</Text></View>;
  const values = valid.map(item => Number(item.value));
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  return <View style={styles.chartPanel}>
    <Text style={styles.chartTitle}>{title}</Text>
    <View style={styles.chartValues}>
      <Text style={styles.chartAxis}>{max.toFixed(1)} {unit ?? ''}</Text>
      <Text style={styles.chartAxis}>{min.toFixed(1)} {unit ?? ''}</Text>
    </View>
    <View style={styles.bars}>
      {valid.slice(-24).map((reading, index) => {
        const height = 12 + ((Number(reading.value) - min) / span) * 58;
        return <View key={reading.id ?? index} style={styles.barColumn}>
          <View style={[styles.bar, { height }]} />
        </View>;
      })}
    </View>
    <Text style={styles.chartFoot}>Από {dateTime(valid[0].recorded_at)} έως {dateTime(valid[valid.length - 1].recorded_at)} · {valid.length} έγκυρες μετρήσεις</Text>
  </View>;
}

export default function IrrigationDetailScreen() {
  const params = useLocalSearchParams();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const kind = Array.isArray(params.kind) ? params.kind[0] : params.kind;
  const router = useRouter();
  const { activeFarm, loading: farmLoading } = useFarm();
  const farmId = activeFarm?.id ?? null;
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    if (!farmId || !id) { setDetail(null); setLoading(false); return; }
    setError(null);
    try {
      const result = kind === 'demo'
        ? await getDemoIrrigationDetailData(farmId, id)
        : await getIrrigationDetailData(farmId, id);
      setDetail(result);
    } catch (loadError) {
      setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση της άρδευσης.');
      setDetail(null);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [farmId, id, kind]);

  useFocusEffect(useCallback(() => {
    setLoading(true);
    load();
  }, [load]));

  const refresh = async () => { setRefreshing(true); await load(); };

  if (farmLoading || loading) return <SafeAreaView style={styles.safeArea}><View style={styles.center}>
    <ActivityIndicator size="large" color={Colors.primary} /><Text style={styles.muted}>Φόρτωση άρδευσης…</Text>
  </View></SafeAreaView>;

  const demo = kind === 'demo';
  const operation = detail?.operation;
  const simulation = detail?.simulation;
  const segments = detail?.fields ?? [];
  const timeline = (demo
    ? (detail?.history ?? []).map(item => ({
      id: item.id,
      time: item.occurred_at,
      title: ({
        started: 'Έναρξη δοκιμής',
        paused: 'Παύση δοκιμής',
        resumed: 'Συνέχιση δοκιμής',
        completed: 'Ολοκλήρωση δοκιμής',
        stopped: 'Διακοπή δοκιμής',
      })[item.event_type] ?? String(item.event_type ?? 'Ενημέρωση').replaceAll('_', ' '),
      detail: item.detail,
    }))
    : [
      ...(detail?.history ?? []).map(item => ({
        id: item.id, time: item.occurred_at,
        title: EVENT[item.event_type] ?? String(item.event_type ?? 'Ενημέρωση').replaceAll('_', ' '),
        detail: item.reason || (item.previous_status || item.new_status
          ? [STATUS[item.previous_status] ?? item.previous_status, STATUS[item.new_status] ?? item.new_status].filter(Boolean).join(' → ')
          : null),
      })),
      ...segments.flatMap(segment => [
        { id: String(segment.id) + '-start', time: segment.started_at, title: 'Έναρξη άρδευσης · ' + (segment.field?.name ?? 'Χωράφι'), detail: SOURCE[segment.start_source] ?? segment.start_source },
        ...(segment.ended_at ? [{ id: String(segment.id) + '-end', time: segment.ended_at, title: 'Λήξη άρδευσης · ' + (segment.field?.name ?? 'Χωράφι'), detail: END[segment.end_reason] ?? segment.end_reason ?? 'Αιτία μη καταχωρισμένη' }] : []),
      ]),
    ]).filter(item => item.time).sort((a, b) => Date.parse(a.time) - Date.parse(b.time));

  const startAt = demo ? simulation?.started_at : operation?.started_at;
  const endAt = demo ? simulation?.ended_at ?? (simulation?.status === 'completed' ? simulation?.planned_end_at : null) : operation?.ended_at;
  const actualSeconds = startAt && endAt ? Math.max(0, Math.round((Date.parse(endAt) - Date.parse(startAt)) / 1000)) : null;
  const title = demo ? 'Δοκιμαστική άρδευση' : 'Λεπτομέρειες άρδευσης';
  const status = demo
    ? simulation?.status === 'running' && Date.parse(simulation?.planned_end_at) <= Date.now() ? 'Ο χρόνος ολοκληρώθηκε'
      : ({ running: 'Σε εξέλιξη', paused: 'Σε παύση', completed: 'Ολοκληρώθηκε', stopped: 'Διακόπηκε' }[simulation?.status] ?? 'Άγνωστη κατάσταση')
    : STATUS[operation?.status] ?? operation?.status ?? '—';

  return <SafeAreaView style={styles.safeArea}>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={Colors.primary} />}>
      <Pressable onPress={() => router.back()} style={styles.back}><Text style={styles.backText}>‹ Πίσω</Text></Pressable>
      <Text style={styles.eyebrow}>{demo ? 'ΔΟΚΙΜΑΣΤΙΚΗ ΛΕΙΤΟΥΡΓΙΑ' : 'ΙΣΤΟΡΙΚΟ ΛΕΙΤΟΥΡΓΙΑΣ'}</Text>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.subtitle}>{[detail?.fields?.[0]?.field?.name ?? detail?.field?.name, detail?.station?.name].filter(Boolean).join(' · ') || activeFarm?.name}</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!detail ? <Panel title="Δεν βρέθηκαν στοιχεία"><Text style={styles.body}>Η συγκεκριμένη εγγραφή δεν είναι διαθέσιμη ή δεν ανήκει στην ενεργή εκμετάλλευση.</Text></Panel> : <>
        {demo ? <View style={styles.demoNotice}><Text style={styles.demoTitle}>Προσομοίωση</Text><Text style={styles.demoText}>Η εγγραφή αφορά δοκιμή της εφαρμογής και δεν ενεργοποιεί φυσικό εξοπλισμό ή αποδεικνύει ροή νερού.</Text></View> : null}
        <Panel title="Σύνοψη">
          <View style={styles.statusRow}><Text style={styles.statusLabel}>Κατάσταση</Text><Text style={[styles.statusValue, demo ? styles.demoStatus : null]}>{status}</Text></View>
          <Info label="Χωράφι" value={demo ? detail.field?.name : segments.map(item => item.field?.name).filter(Boolean).join(', ')} />
          <Info label="Αντλιοστάσιο" value={detail.station?.name} />
          <Info label="Έναρξη" value={dateTime(startAt)} />
          <Info label="Λήξη" value={dateTime(endAt)} />
          <Info label="Διάρκεια" value={actualSeconds !== null ? duration(actualSeconds) : duration(demo ? simulation?.remaining_duration_seconds ?? simulation?.duration_seconds : operation?.requested_duration_seconds)} />
          <Info label="Προέλευση" value={demo ? 'Χειροκίνητη δοκιμή' : (operation?.source === 'manual' ? 'Χειροκίνητη' : operation?.source === 'scheduled' ? 'Προγραμματισμένη' : operation?.source)} />
          {!demo && detail.schedule ? <Info label="Πρόγραμμα" value={`${dateTime(detail.schedule.scheduled_at)} · ${STATUS[detail.schedule.status] ?? detail.schedule.status}`} /> : null}
          {!demo && operation?.end_reason ? <Info label="Αιτία λήξης" value={END[operation.end_reason] ?? operation.end_reason} /> : null}
          {!demo ? <Info label="Λήψη στοιχείου έναρξης" value={dateTime(operation?.start_received_at)} /> : null}
          {!demo ? <Info label="Λήψη στοιχείου λήξης" value={dateTime(operation?.end_received_at)} /> : null}
          {demo && simulation?.paused_at ? <Info label="Τελευταία παύση" value={dateTime(simulation.paused_at)} /> : null}
          {demo && simulation?.end_reason ? <Info label="Αιτία λήξης / παύσης" value={END[simulation.end_reason] ?? simulation.end_reason} /> : null}
        </Panel>
        {!demo ? <Panel title="Χρονολόγιο">
          {timeline.length ? timeline.map((item, index) => <TimelineItem key={item.id} title={item.title} time={item.time} detail={item.detail} last={index === timeline.length - 1} />)
            : <Text style={styles.muted}>Δεν υπάρχουν επιπλέον συμβάντα χρονολογίου για αυτή τη λειτουργία.</Text>}
        </Panel> : <Panel title="Καταγεγραμμένα συμβάντα">
          {timeline.length ? timeline.map((item, index) => <TimelineItem
            key={item.id}
            title={item.title}
            time={item.time}
            detail={item.detail}
            last={index === timeline.length - 1}
          />) : <Text style={styles.muted}>Δεν έχουν καταγραφεί συμβάντα για αυτή τη δοκιμή.</Text>}
        </Panel>}
        <Panel title={demo ? 'Ενδεικτικές συνθήκες κατά τη δοκιμή' : 'Κλιματικές συνθήκες κατά την άρδευση'}>
          {(detail.telemetry ?? []).filter(item => item.sensor.measurement_type?.startsWith('temperature') || item.sensor.measurement_type === 'temperature').map(item =>
            <ReadingChart key={item.sensor.id} title="Θερμοκρασία" unit={item.sensor.unit} readings={item.readings} />)}
          {(detail.telemetry ?? []).filter(item => ['wind', 'wind_speed', 'wind_speed_kmh'].includes(item.sensor.measurement_type)).map(item =>
            <ReadingChart key={item.sensor.id} title="Ταχύτητα ανέμου" unit={item.sensor.unit} readings={item.readings} />)}
          {!(detail.telemetry ?? []).some(item => ['temperature','temperature_c','wind','wind_speed','wind_speed_kmh'].includes(item.sensor.measurement_type)) ? <Text style={styles.muted}>Δεν υπάρχουν συνδεδεμένοι αισθητήρες θερμοκρασίας ή ανέμου για αυτό το αντλιοστάσιο.</Text> : null}
          <Text style={styles.chartFoot}>{demo ? 'Συνθετικές ενδεικτικές τιμές για τη δοκιμή της εφαρμογής — δεν προέρχονται από φυσικούς αισθητήρες.' : 'Εμφανίζονται μόνο πραγματικές εγγραφές αισθητήρων εντός του χρονικού διαστήματος της λειτουργίας. Τα κενά δεν συμπληρώνονται.'}</Text>
        </Panel>
        {!demo ? <Text style={styles.footer}>Τα στοιχεία έναρξης, λήξης και τηλεμετρίας είναι ξεχωριστές εγγραφές. Η καταγραφή λειτουργίας ή η έξοδος ελεγκτή δεν αποτελεί από μόνη της ανεξάρτητη απόδειξη ροής νερού.</Text> : null}
      </>}
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  back: { alignSelf: 'flex-start', paddingVertical: 8, paddingRight: 14, marginBottom: 8 },
  backText: { color: Colors.primary, fontSize: 15, fontWeight: '700' },
  eyebrow: { color: Colors.primary, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { color: Colors.text, fontSize: 26, fontWeight: '800', marginTop: 4 },
  subtitle: { color: Colors.subtle, marginTop: 4, marginBottom: 16 },
  panel: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 12 },
  panelTitle: { color: Colors.text, fontSize: 15, fontWeight: '800', marginBottom: 12 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 14, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: Colors.background },
  infoLabel: { color: Colors.subtle, fontSize: 12, flex: 1 },
  infoValue: { color: Colors.text, fontSize: 12, fontWeight: '700', flex: 1.2, textAlign: 'right' },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', paddingBottom: 10, marginBottom: 2 },
  statusLabel: { color: Colors.subtle, fontSize: 12 },
  statusValue: { color: Colors.primary, fontSize: 13, fontWeight: '800' },
  demoStatus: { color: Colors.accent },
  body: { color: Colors.text, fontSize: 12, lineHeight: 18, marginTop: 4 },
  muted: { color: Colors.subtle, fontSize: 11, lineHeight: 16 },
  error: { color: Colors.danger, fontSize: 13, marginBottom: 12 },
  demoNotice: { backgroundColor: '#eaf5f1', borderColor: '#b8d9ce', borderWidth: 1, borderRadius: 10, padding: 12, marginBottom: 12 },
  demoTitle: { color: Colors.primary, fontSize: 12, fontWeight: '800', marginBottom: 4 },
  demoText: { color: Colors.text, fontSize: 11, lineHeight: 16 },
  timelineRow: { flexDirection: 'row', minHeight: 58 },
  timelineRail: { width: 18, alignItems: 'center' },
  timelineDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: Colors.primary, marginTop: 4 },
  timelineLine: { width: 2, flex: 1, backgroundColor: '#cfe2d6', marginTop: 3 },
  timelineCopy: { flex: 1, paddingBottom: 14, paddingLeft: 8 },
  timelineTitle: { color: Colors.text, fontSize: 12, fontWeight: '800' },
  chartPanel: { marginBottom: 16 },
  chartTitle: { color: Colors.text, fontSize: 13, fontWeight: '800', marginBottom: 6 },
  chartValues: { flexDirection: 'row', justifyContent: 'space-between' },
  chartAxis: { color: Colors.subtle, fontSize: 10 },
  bars: { height: 76, flexDirection: 'row', alignItems: 'flex-end', gap: 3, borderBottomWidth: 1, borderColor: '#dce7df', paddingHorizontal: 2 },
  barColumn: { flex: 1, height: 72, justifyContent: 'flex-end' },
  bar: { backgroundColor: Colors.accent, borderTopLeftRadius: 3, borderTopRightRadius: 3, minHeight: 3 },
  chartFoot: { color: Colors.subtle, fontSize: 10, lineHeight: 15, marginTop: 6 },
  chartEmpty: { paddingVertical: 8 },
  footer: { color: Colors.subtle, fontSize: 11, lineHeight: 17, paddingHorizontal: 2, marginTop: 2 },
});
