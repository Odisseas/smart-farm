import { useCallback, useState } from 'react';
import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { useFarm } from '../../context/FarmContext';
import { getIrrigationDetailData, getDemoIrrigationDetailData } from '../../lib/farmApi';
import WindDirectionIndicator from '../../components/WindDirectionIndicator';

function kmhToBeaufort(value) {
  const speed = Math.max(0, Number(value));
  const limits = [1, 5, 11, 19, 28, 38, 49, 61, 74, 88, 102, 117];
  const index = limits.findIndex(limit => speed < limit);
  return index < 0 ? 12 : index;
}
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
function MemberAttribution({ profile }) {
  if (!profile) return null;
  const name = profile.display_name || 'Μέλος εκμετάλλευσης';
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'Μ';
  return <View style={styles.actorRow}>
    {profile.avatar_url ? <Image source={{ uri: profile.avatar_url }} style={styles.actorAvatar} />
      : <View style={styles.actorAvatarFallback}><Text style={styles.actorInitials}>{initials}</Text></View>}
    <Text style={styles.actorName} numberOfLines={1}>{name}</Text>
  </View>;
}
function TimelineItem({ title, time, detail, actor, last }) {
  return <View style={styles.timelineRow}>
    <View style={styles.timelineRail}><View style={styles.timelineDot} />{!last ? <View style={styles.timelineLine} /> : null}</View>
    <View style={styles.timelineCopy}>
      <Text style={styles.timelineTitle}>{title}</Text>
      <Text style={styles.muted}>{dateTime(time)}</Text>
      <MemberAttribution profile={actor} />
      {detail ? <Text style={styles.body}>{detail}</Text> : null}
    </View>
  </View>;
}
const WIND_SECTORS = [
  { label: 'Β', color: '#d65a4a' }, { label: 'ΒΑ', color: '#df873d' },
  { label: 'Α', color: '#c4a735' }, { label: 'ΝΑ', color: '#4d9b70' },
  { label: 'Ν', color: '#328b9b' }, { label: 'ΝΔ', color: '#4778b8' },
  { label: 'Δ', color: '#7866ae' }, { label: 'ΒΔ', color: '#ad6394' },
];
function windDirectionSector(degrees) {
  const bearing = ((Number(degrees) % 360) + 360) % 360;
  return Math.floor((bearing + 22.5) / 45) % 8;
}
function ReadingChart({ title, unit, readings, directionReadings = [] }) {
  const isWindChart = title === 'Ταχύτητα ανέμου';
  const plotted = readings.filter(item => item.value != null && Number.isFinite(Number(item.value))).map(item => isWindChart ? { ...item, value: kmhToBeaufort(item.value) } : item);
  const displayUnit = isWindChart ? 'Bft' : unit;
  const [selectedIndex, setSelectedIndex] = useState(Math.max(0, plotted.length - 1));
  if (!plotted.length) return <View style={styles.chartEmpty}><Text style={styles.muted}>Δεν υπάρχουν μετρήσεις κατά τη διάρκεια αυτής της άρδευσης.</Text></View>;
  const values = plotted.map(item => Number(item.value));
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const chartHeight = 88;
  const step = plotted.length > 1 ? 12 : 0;
  const chartWidth = Math.max(280, 24 + (plotted.length - 1) * step);
  const points = plotted.map((reading, index) => ({
    x: 12 + index * step,
    y: 8 + ((max - Number(reading.value)) / span) * 66,
    reading,
  }));
  const nearestDirection = reading => {
    if (!directionReadings.length) return null;
    const timestamp = Date.parse(reading.recorded_at);
    let nearest = null;
    let nearestDelta = Infinity;
    for (const candidate of directionReadings) {
      if (candidate.quality === 'invalid' || candidate.value == null || !Number.isFinite(Number(candidate.value))) continue;
      const delta = Math.abs(Date.parse(candidate.recorded_at) - timestamp);
      if (delta < nearestDelta) { nearest = candidate; nearestDelta = delta; }
    }
    return nearest && nearestDelta <= 15 * 60 * 1000 ? nearest : null;
  };
  const colorFor = reading => {
    const direction = nearestDirection(reading);
    return direction ? WIND_SECTORS[windDirectionSector(direction.value)].color : Colors.accent;
  };
  const curveSegments = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const p0 = points[Math.max(0, index - 1)];
    const p1 = points[index];
    const p2 = points[index + 1];
    const p3 = points[Math.min(points.length - 1, index + 2)];
    let previous = p1;
    for (let stepIndex = 1; stepIndex <= 4; stepIndex += 1) {
      const t = stepIndex / 4;
      const t2 = t * t;
      const t3 = t2 * t;
      const next = {
        x: 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2*p0.x - 5*p1.x + 4*p2.x - p3.x) * t2 + (-p0.x + 3*p1.x - 3*p2.x + p3.x) * t3),
        y: 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t + (2*p0.y - 5*p1.y + 4*p2.y - p3.y) * t2 + (-p0.y + 3*p1.y - 3*p2.y + p3.y) * t3),
      };
      curveSegments.push({ from: previous, to: next, color: p2.reading.quality === 'invalid' ? '#9ca3af' : p2.reading.quality === 'suspect' ? '#e3a23d' : colorFor(p2.reading), key: `${p2.reading.id ?? index}-${stepIndex}` });
      previous = next;
    }
  }
  const hasDirectionReadings = directionReadings.some(item => item.quality !== 'invalid' && item.value != null && Number.isFinite(Number(item.value)));
  const selected = plotted[Math.min(selectedIndex, plotted.length - 1)];
  const selectedDirection = nearestDirection(selected);
  const qualityLabel = selected.quality === 'suspect' ? ' · Ύποπτη μέτρηση' : selected.quality === 'invalid' ? ' · Μη έγκυρη μέτρηση' : '';
  return <View style={styles.chartPanel}>
    <Text style={styles.chartTitle}>{title}</Text>
    <View style={styles.chartValues}><Text style={styles.chartAxis}>{max.toFixed(1)} {displayUnit ?? ''}</Text><Text style={styles.chartAxis}>{min.toFixed(1)} {displayUnit ?? ''}</Text></View>
    <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator contentContainerStyle={styles.chartScrollContent}>
      <View style={[styles.lineChart, { width: chartWidth, height: chartHeight }]}>
        {curveSegments.map(segment => {
          const dx = segment.to.x - segment.from.x;
          const dy = segment.to.y - segment.from.y;
          const length = Math.sqrt(dx * dx + dy * dy);
          const angle = Math.atan2(dy, dx);
          return <View key={segment.key} style={[styles.chartSegment, { width: length, left: (segment.to.x + segment.from.x - length) / 2, top: (segment.to.y + segment.from.y) / 2 - 1, backgroundColor: segment.color, transform: [{ rotate: `${angle}rad` }] }]} />;
        })}
        {points.map((point, index) => <Pressable key={point.reading.id ?? index} onPress={() => setSelectedIndex(index)} hitSlop={3} style={[styles.chartPointHit, { left: point.x - 6, top: point.y - 6 }]} accessibilityRole="button" accessibilityLabel={`${Number(point.reading.value).toFixed(1)} ${unit ?? ''} · ${dateTime(point.reading.recorded_at)}`}>
          <View style={[styles.chartPoint, { backgroundColor: point.reading.quality === 'invalid' ? Colors.white : point.reading.quality === 'suspect' ? '#e3a23d' : colorFor(point.reading), borderColor: point.reading.quality === 'invalid' ? '#9ca3af' : Colors.white }, selectedIndex === index && styles.chartPointSelected]} />
        </Pressable>)}
      </View>
    </ScrollView>
    <View style={styles.chartSelectedRow}><Text style={styles.chartSelected}>{Number(selected.value).toFixed(isWindChart ? 0 : 1)} {displayUnit ?? ''} · {dateTime(selected.recorded_at)}{qualityLabel}</Text>{selectedDirection ? <WindDirectionIndicator value={selectedDirection.value} compact /> : null}</View>
    {isWindChart ? <><Text style={styles.directionLegendTitle}>Κατεύθυνση ανέμου</Text><View style={styles.directionLegend}>{WIND_SECTORS.map(sector => <View key={sector.label} style={styles.directionLegendItem}><View style={[styles.directionSwatch, { backgroundColor: sector.color }]} /><Text style={styles.directionLegendText}>{sector.label}</Text></View>)}</View></> : null}
    <Text style={styles.chartFoot}>Από {dateTime(plotted[0].recorded_at)} έως {dateTime(plotted[plotted.length - 1].recorded_at)} · {plotted.length} μετρήσεις · πάτησε σημείο για λεπτομέρειες</Text>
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
  const telemetry = detail?.telemetry ?? [];
  const windDirection = telemetry.find(item => ['wind_direction', 'wind_direction_deg'].includes(item.sensor.measurement_type));
  const timeline = (demo
    ? (detail?.history ?? []).map(item => ({
      id: item.id,
      time: item.occurred_at,
      title: ({
        started: 'Έναρξη άρδευσης',
        paused: 'Παύση άρδευσης',
        resumed: 'Συνέχιση άρδευσης',
        completed: 'Ολοκλήρωση άρδευσης',
        stopped: 'Διακοπή άρδευσης',
      })[item.event_type] ?? String(item.event_type ?? 'Ενημέρωση').replaceAll('_', ' '),
      detail: item.detail,
      actor: item.actor_profile ?? null,
    }))
    : [
      ...(detail?.history ?? []).map(item => ({
        id: item.id, time: item.occurred_at,
        title: EVENT[item.event_type] ?? String(item.event_type ?? 'Ενημέρωση').replaceAll('_', ' '),
        detail: item.reason || (item.previous_status || item.new_status
          ? [STATUS[item.previous_status] ?? item.previous_status, STATUS[item.new_status] ?? item.new_status].filter(Boolean).join(' → ')
          : null),
        actor: item.actor_profile ?? null,
      })),
      ...segments.flatMap(segment => [
        { id: String(segment.id) + '-start', time: segment.started_at, title: 'Έναρξη άρδευσης · ' + (segment.field?.name ?? 'Χωράφι'), detail: SOURCE[segment.start_source] ?? segment.start_source, actor: segment.started_by_profile ?? null },
        ...(segment.ended_at ? [{ id: String(segment.id) + '-end', time: segment.ended_at, title: 'Λήξη άρδευσης · ' + (segment.field?.name ?? 'Χωράφι'), detail: END[segment.end_reason] ?? segment.end_reason ?? 'Αιτία μη καταχωρισμένη', actor: segment.ended_by_profile ?? null }] : []),
      ]),
    ]).filter(item => item.time).sort((a, b) => Date.parse(a.time) - Date.parse(b.time));

  const startAt = demo ? simulation?.started_at : operation?.started_at;
  const endAt = demo ? simulation?.ended_at ?? (simulation?.status === 'completed' ? simulation?.planned_end_at : null) : operation?.ended_at;
  const actualSeconds = startAt && endAt ? Math.max(0, Math.round((Date.parse(endAt) - Date.parse(startAt)) / 1000)) : null;
  const title = 'Λεπτομέρειες άρδευσης';
  const status = demo
    ? simulation?.status === 'running' && Date.parse(simulation?.planned_end_at) <= Date.now() ? 'Ολοκληρώθηκε'
      : ({ running: 'Ποτίζει', paused: 'Σε παύση', completed: 'Ολοκληρώθηκε', stopped: 'Διακόπηκε' }[simulation?.status] ?? 'Άγνωστη κατάσταση')
    : STATUS[operation?.status] ?? operation?.status ?? '—';

  return <SafeAreaView style={styles.safeArea}>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={Colors.primary} />}>
      <Pressable onPress={() => router.back()} style={styles.back}><Text style={styles.backText}>‹ Πίσω</Text></Pressable>
      <Text style={styles.eyebrow}>ΙΣΤΟΡΙΚΟ ΛΕΙΤΟΥΡΓΙΑΣ</Text>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.subtitle}>{[detail?.fields?.[0]?.field?.name ?? detail?.field?.name, detail?.station?.name].filter(Boolean).join(' · ') || activeFarm?.name}</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!detail ? <Panel title="Δεν βρέθηκαν στοιχεία"><Text style={styles.body}>Η συγκεκριμένη εγγραφή δεν είναι διαθέσιμη ή δεν ανήκει στην ενεργή εκμετάλλευση.</Text></Panel> : <>
        <Panel title="Σύνοψη">
          <View style={styles.statusRow}><Text style={styles.statusLabel}>Κατάσταση</Text><Text style={[styles.statusValue, demo ? styles.demoStatus : null]}>{status}</Text></View>
          <Info label="Χωράφι" value={demo ? detail.field?.name : segments.map(item => item.field?.name).filter(Boolean).join(', ')} />
          <Info label="Πομόνα" value={detail.station?.name} />
          <Info label="Έναρξη" value={dateTime(startAt)} />
          <Info label="Λήξη" value={dateTime(endAt)} />
          <Info label="Διάρκεια" value={actualSeconds !== null ? duration(actualSeconds) : duration(demo ? simulation?.remaining_duration_seconds ?? simulation?.duration_seconds : operation?.requested_duration_seconds)} />
          <Info label="Προέλευση" value={demo ? 'Χειροκίνητη' : (operation?.source === 'manual' ? 'Χειροκίνητη' : operation?.source === 'scheduled' ? 'Προγραμματισμένη' : operation?.source)} />
          <View style={styles.initiatorBlock}>
            <Text style={styles.infoLabel}>Ξεκίνησε από</Text>
            <MemberAttribution profile={demo ? simulation?.started_by_profile : operation?.requested_by_profile} />
          </View>
          {!demo && operation?.stop_requested_by_profile ? <View style={styles.initiatorBlock}>
            <Text style={styles.infoLabel}>{operation.stop_intent === 'manual_pause' ? 'Παύση από' : 'Αίτημα διακοπής από'}</Text>
            <MemberAttribution profile={operation.stop_requested_by_profile} />
          </View> : null}
          {demo && simulation?.paused_by_profile ? <View style={styles.initiatorBlock}>
            <Text style={styles.infoLabel}>Τελευταία παύση από</Text>
            <MemberAttribution profile={simulation.paused_by_profile} />
          </View> : null}
          {demo && simulation?.ended_by_profile ? <View style={styles.initiatorBlock}>
            <Text style={styles.infoLabel}>Διακοπή από</Text>
            <MemberAttribution profile={simulation.ended_by_profile} />
          </View> : null}
          {!demo && detail.schedule ? <Info label="Πρόγραμμα" value={`${dateTime(detail.schedule.scheduled_at)} · ${STATUS[detail.schedule.status] ?? detail.schedule.status}`} /> : null}
          {!demo && operation?.end_reason ? <Info label="Αιτία λήξης" value={END[operation.end_reason] ?? operation.end_reason} /> : null}
          {!demo ? <Info label="Λήψη στοιχείου έναρξης" value={dateTime(operation?.start_received_at)} /> : null}
          {!demo ? <Info label="Λήψη στοιχείου λήξης" value={dateTime(operation?.end_received_at)} /> : null}
          {demo && simulation?.paused_at ? <Info label="Τελευταία παύση" value={dateTime(simulation.paused_at)} /> : null}
          {demo && simulation?.end_reason ? <Info label="Αιτία λήξης / παύσης" value={END[simulation.end_reason] ?? simulation.end_reason} /> : null}
        </Panel>
        <Panel title="Καταγεγραμμένα συμβάντα">
          {timeline.length ? timeline.map((item, index) => <TimelineItem
            key={item.id}
            title={item.title}
            time={item.time}
            detail={item.detail}
            actor={item.actor}
            last={index === timeline.length - 1}
          />) : <Text style={styles.muted}>Δεν έχουν καταγραφεί επιπλέον συμβάντα.</Text>}
        </Panel>
        <Panel title="Κλιματικές συνθήκες κατά την άρδευση">
          {telemetry.filter(item => item.sensor.measurement_type?.startsWith('temperature') || item.sensor.measurement_type === 'temperature').map(item =>
            <ReadingChart key={item.sensor.id} title="Θερμοκρασία" unit={item.sensor.unit} readings={item.readings} />)}
          {telemetry.filter(item => ['wind', 'wind_speed', 'wind_speed_kmh'].includes(item.sensor.measurement_type)).map(item =>
            <ReadingChart key={item.sensor.id} title="Ταχύτητα ανέμου" unit={item.sensor.unit} readings={item.readings} directionReadings={windDirection?.readings ?? []} />)}
          {!telemetry.some(item => ['temperature','temperature_c','wind','wind_speed','wind_speed_kmh'].includes(item.sensor.measurement_type)) ? <Text style={styles.muted}>Δεν υπάρχουν συνδεδεμένοι αισθητήρες θερμοκρασίας ή ανέμου για αυτή την πομόνα.</Text> : null}
          <Text style={styles.chartFoot}>{demo ? 'Οι ενδεικτικές τιμές προέρχονται από τον προσομοιωτή της εκμετάλλευσης.' : 'Εμφανίζονται μόνο πραγματικές εγγραφές αισθητήρων εντός του χρονικού διαστήματος της λειτουργίας. Τα κενά δεν συμπληρώνονται.'}</Text>
        </Panel>
        <Text style={styles.footer}>{demo ? 'Η προσομοιωμένη λειτουργία δεν αποτελεί ανεξάρτητη απόδειξη φυσικής ροής νερού.' : 'Τα στοιχεία έναρξης, λήξης και τηλεμετρίας είναι ξεχωριστές εγγραφές. Η καταγραφή λειτουργίας ή η έξοδος ελεγκτή δεν αποτελεί από μόνη της ανεξάρτητη απόδειξη ροής νερού.'}</Text>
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
  chartScrollContent: { paddingHorizontal: 2 },
  lineChart: { position: 'relative', borderBottomWidth: 1, borderColor: '#dce7df' },
  chartSegment: { position: 'absolute', height: 2, borderRadius: 2 },
  chartPointHit: { position: 'absolute', width: 12, height: 12, alignItems: 'center', justifyContent: 'center' },
  chartPoint: { width: 6, height: 6, borderRadius: 4, borderWidth: 1, borderColor: Colors.white },
  chartPointSelected: { width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: Colors.text },
  chartSelectedRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 7 },
  chartSelected: { color: Colors.text, fontSize: 11, fontWeight: '700', flex: 1 },
  directionLegendTitle: { color: Colors.subtle, fontSize: 10, fontWeight: '800', marginTop: 8, marginBottom: 4 },
  directionLegend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  directionLegendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  directionSwatch: { width: 8, height: 8, borderRadius: 4 },
  directionLegendText: { color: Colors.subtle, fontSize: 10, fontWeight: '700' },
  chartFoot: { color: Colors.subtle, fontSize: 10, lineHeight: 15, marginTop: 6 },
  chartEmpty: { paddingVertical: 8 },
  footer: { color: Colors.subtle, fontSize: 11, lineHeight: 17, paddingHorizontal: 2, marginTop: 2 },
});
