import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { runOnJS } from 'react-native-worklets';
import { SafeAreaView } from 'react-native-safe-area-context';
import BottomSheet, { BottomSheetBackdrop, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Colors } from '../../constants/colors';
import { getMeasurementLabel } from '../../components/TelemetryGrid';
import { useFarm } from '../../context/FarmContext';
import { useAppData } from '../../context/AppDataContext';
import { getSensorReadingHistoryBetween } from '../../lib/farmApi';
import WindDirectionIndicator, { getWindDirection, isWindDirectionType, WIND_SECTORS } from '../../components/WindDirectionIndicator';

const PERIOD_SHEET_SNAP_POINTS = ['62%', '82%'];
const MIN_CHART_WINDOW = 1 / 12;
// Temporary diagnostic renderer: discrete bars and a full-period Y scale isolate viewport/gesture behaviour.
const DEBUG_BAR_CHART = true;

const PERIODS = [
  { key: '1h', label: '1 ώρα', hours: 1 },
  { key: '5h', label: '5 ώρες', hours: 5 },
  { key: '12h', label: '12 ώρες', hours: 12 },
  { key: '1d', label: '1 ημέρα', hours: 24 },
  { key: '1w', label: '1 εβδομάδα', hours: 168 },
  { key: '1m', label: '1 μήνας' },
  { key: 'custom', label: 'Επιλογή περιόδου' },
];

const SAMPLE_INTERVALS = [
  { key: 'auto', label: 'Αυτόματα' },
  { key: '1m', label: '1 λεπτό', ms: 60 * 1000 },
  { key: '5m', label: '5 λεπτά', ms: 5 * 60 * 1000 },
  { key: '15m', label: '15 λεπτά', ms: 15 * 60 * 1000 },
  { key: '1h', label: '1 ώρα', ms: 60 * 60 * 1000 },
  { key: '6h', label: '6 ώρες', ms: 6 * 60 * 60 * 1000 },
];

function getAutomaticSampleInterval(period, from, to) {
  if (period === '1h' || period === '5h') return 60 * 1000;
  if (period === '12h' || period === '1d') return 5 * 60 * 1000;
  if (period === '1w') return 15 * 60 * 1000;
  if (period === '1m') return 60 * 60 * 1000;
  const duration = Math.max(0, new Date(to).getTime() - new Date(from).getTime());
  if (duration <= 6 * 60 * 60 * 1000) return 60 * 1000;
  if (duration <= 24 * 60 * 60 * 1000) return 5 * 60 * 1000;
  if (duration <= 7 * 86400000) return 15 * 60 * 1000;
  if (duration <= 31 * 86400000) return 60 * 60 * 1000;
  return 6 * 60 * 60 * 1000;
}

function sampleReadings(readings, intervalMs) {
  const valid = readings.filter(item => item.quality !== 'invalid' && item.value != null && Number.isFinite(Number(item.value)) && Number.isFinite(Date.parse(item.recorded_at))).sort((a, b) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at));
  if (!intervalMs || valid.length < 2) return valid;
  const buckets = new Map();
  for (const reading of valid) {
    // Align intervals to clock boundaries so sampling stays consistent across refreshes and periods.
    const bucket = Math.floor(Date.parse(reading.recorded_at) / intervalMs);
    // Keep a real observation from each interval (the latest one in that interval).
    buckets.set(bucket, reading);
  }
  return [...buckets.values()];
}

function kmhToBeaufort(value) {
  const speed = Math.max(0, Number(value));
  const limits = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118];
  return limits.findIndex(limit => speed < limit) < 0 ? 12 : limits.findIndex(limit => speed < limit);
}
function isWindSpeedType(type) {
  return ['wind', 'wind_speed', 'wind_speed_kmh'].includes(type);
}

function findNearestDirectionReading(speedReading, directionReadings, toleranceMs = 15 * 60 * 1000) {
  if (!speedReading || !Number.isFinite(Date.parse(speedReading.recorded_at))) return null;
  const speedTime = Date.parse(speedReading.recorded_at);
  let nearest = null;
  let nearestDelta = Infinity;
  for (const candidate of directionReadings) {
    const directionTime = Date.parse(candidate.recorded_at);
    if (candidate.quality === 'invalid' || candidate.value == null
      || !Number.isFinite(Number(candidate.value)) || !Number.isFinite(directionTime)) continue;
    const delta = Math.abs(directionTime - speedTime);
    if (delta < nearestDelta) {
      nearest = candidate;
      nearestDelta = delta;
    }
  }
  return nearest && nearestDelta <= toleranceMs ? nearest : null;
}

function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  return date.toLocaleString('el-GR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
}

function formatAxisTime(value, period) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  if (['1h', '5h', '12h', '1d'].includes(period)) return date.toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (period === '1w') return date.toLocaleDateString('el-GR', { weekday: 'short', day: 'numeric' });
  return date.toLocaleDateString('el-GR', { day: 'numeric', month: 'short' });
}

function freshnessLabel(value) {
  return ({
    fresh: 'Πρόσφατη ένδειξη',
    stale: 'Παλιότερη ένδειξη',
    missing: 'Δεν υπάρχει ένδειξη',
    suspect: 'Ένδειξη με επιφύλαξη',
    unknown: 'Άγνωστη επικαιρότητα',
    clock_skew: 'Ασυμφωνία ώρας συσκευής',
  })[value] ?? 'Άγνωστη κατάσταση';
}

function InfoRow({ label, value }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}

function Panel({ title, children }) {
  return (
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>{title}</Text>
      {children}
    </View>
  );
}

function ChartPointMarker({ point, plotWidth, directionMode, selected, color, onSelect, unit, gestureWindow }) {
  const hitWidth = directionMode ? 38 : 12;
  const hitHeight = directionMode ? 20 : 12;
  const markerStyle = useAnimatedStyle(() => {
    const start = gestureWindow.value.start;
    const end = gestureWindow.value.end;
    const span = Math.max(MIN_CHART_WINDOW, end - start);
    const normalized = (point.x - 4) / Math.max(1, plotWidth - 12);
    const x = 4 + ((normalized - start) / span) * (plotWidth - 12);
    return { left: x - hitWidth / 2 };
  }, [point.x, plotWidth, hitWidth]);
  return (
    <Animated.View pointerEvents="box-none" style={[{ position: 'absolute', top: directionMode ? 85 : point.y - hitHeight / 2, width: hitWidth, height: hitHeight }, markerStyle]}>
      <Pressable onPress={() => onSelect(point.reading.id)} hitSlop={5} style={[styles.chartPointHit, { width: hitWidth, height: hitHeight }]} accessibilityRole="button" accessibilityLabel={`${directionMode ? 'Κατεύθυνση ανέμου' : point.reading.value + ' ' + (unit ?? '')} · ${formatTime(point.reading.recorded_at)}`}>
        {directionMode ? <WindDirectionIndicator value={point.reading.value} compact size={16} /> : <View style={[styles.chartPoint, point.reading.quality === 'suspect' && styles.chartPointSuspect, { backgroundColor: color }, selected && styles.chartPointSelected]} />}
      </Pressable>
    </Animated.View>
  );
}

function ChartBar({ point, plotWidth, plotHeight, selected, color, onSelect, unit, gestureWindow }) {
  const barWidth = 6;
  const baseline = plotHeight - 22;
  const barStyle = useAnimatedStyle(() => {
    const start = gestureWindow.value.start;
    const end = gestureWindow.value.end;
    const span = Math.max(MIN_CHART_WINDOW, end - start);
    const normalized = (point.x - 4) / Math.max(1, plotWidth - 12);
    const x = 4 + ((normalized - start) / span) * (plotWidth - 12);
    return { left: x - barWidth / 2 };
  }, [point.x, plotWidth]);
  return (
    <Animated.View style={[{
      position: 'absolute',
      top: Math.min(point.y, baseline - 2),
      width: barWidth,
      height: Math.max(2, baseline - point.y),
      borderTopLeftRadius: 2,
      borderTopRightRadius: 2,
      backgroundColor: selected ? Colors.primary : color,
      opacity: selected ? 1 : 0.78,
    }, barStyle]}>
      <Pressable onPress={() => onSelect(point.reading.id)} style={{ width: barWidth, height: '100%' }} hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel={`${point.reading.value} ${unit ?? ''} · ${formatTime(point.reading.recorded_at)}`} />
    </Animated.View>
  );
}

function SensorChart({ readings, directionReadings = [], unit, period, width, selectedId, onSelect, directionMode = false, windSensor = false, sampleIntervalMs, totalReadings }) {
  const [viewWindow, setViewWindow] = useState({ start: 0, end: 1 });
  const valid = sampleReadings(readings, sampleIntervalMs);
  const plotWidth = Math.max(220, width), plotHeight = 190;
  const gestureWindow = useSharedValue({ start: 0, end: 1 });
  const panStartWindow = useSharedValue({ start: 0, end: 1 });
  const pinchStartWindow = useSharedValue({ start: 0, end: 1 });
  const pinchAnchorTime = useSharedValue(0);
  const isPinching = useSharedValue(false);
  const panBlocked = useSharedValue(false);
  const panActive = useSharedValue(false);
  useEffect(() => {
    setViewWindow({ start: 0, end: 1 });
    gestureWindow.value = { start: 0, end: 1 };
  }, [period, sampleIntervalMs, totalReadings]);
  useEffect(() => { gestureWindow.value = viewWindow; }, [viewWindow]);
  // Every point stays in one stable, full-period coordinate system. Gestures
  // only change the viewport; React never re-spaces the points after a zoom.
  const gestureChartStyle = useAnimatedStyle(() => {
    const span = Math.max(MIN_CHART_WINDOW, gestureWindow.value.end - gestureWindow.value.start);
    const scale = 1 / span;
    const offset = gestureWindow.value.start;
    return { transformOrigin: 'left center', transform: [{ translateX: -offset * plotWidth * scale }, { scaleX: scale }] };
  }, [plotWidth]);
  const commitGestureWindow = nextWindow => setViewWindow(nextWindow);
  const finishGesture = () => {
    'worklet';
    runOnJS(commitGestureWindow)(gestureWindow.value);
  };
  const chartGesture = Gesture.Simultaneous(
    Gesture.Pan()
      .maxPointers(1)
      .minDistance(2)
      .onBegin(() => { panActive.value = true; panStartWindow.value = gestureWindow.value; })
      .onUpdate(event => {
        if (isPinching.value || panBlocked.value) return;
        const base = panStartWindow.value;
        const span = base.end - base.start;
        const delta = -(event.translationX / plotWidth) * span;
        const start = Math.max(0, Math.min(1 - span, base.start + delta));
        gestureWindow.value = { start, end: start + span };
      })
      .onFinalize(() => {
        // A pan recogniser may outlive the pinch that interrupted it. Keep
        // it blocked after pinch finalization so its pre-pinch translation
        // cannot overwrite the newly committed pinch viewport.
        panActive.value = false;
        if (isPinching.value) return;
        if (panBlocked.value) {
          panBlocked.value = false;
          return;
        }
        finishGesture();
      }),
    Gesture.Pinch()
      .onStart(event => {
        isPinching.value = true;
        panBlocked.value = true;
        pinchStartWindow.value = gestureWindow.value;
        const span = pinchStartWindow.value.end - pinchStartWindow.value.start;
        const ratio = Math.max(0, Math.min(1, event.focalX / plotWidth));
        pinchAnchorTime.value = pinchStartWindow.value.start + ratio * span;
      })
      .onUpdate(event => {
        const base = pinchStartWindow.value;
        const oldSpan = base.end - base.start;
        const nextSpan = Math.max(MIN_CHART_WINDOW, Math.min(1, oldSpan / Math.max(0.25, event.scale)));
        const focalRatio = Math.max(0, Math.min(1, event.focalX / plotWidth));
        const start = Math.max(0, Math.min(1 - nextSpan, pinchAnchorTime.value - focalRatio * nextSpan));
        gestureWindow.value = { start, end: start + nextSpan };
      })
      .onFinalize(() => {
        finishGesture();
        isPinching.value = false;
        // If Pan is still active, leave it blocked until its own finalizer.
        // Otherwise release the lock now for the next independent gesture.
        if (!panActive.value) panBlocked.value = false;
      }),
  );
  if (!valid.length) return <Text style={styles.muted}>Δεν υπάρχουν έγκυρες αριθμητικές μετρήσεις σε αυτή την περίοδο.</Text>;
  const fullFirstAt = Date.parse(valid[0].recorded_at), fullLastAt = Date.parse(valid[valid.length - 1].recorded_at);
  const visibleStartAt = fullFirstAt + (fullLastAt - fullFirstAt) * viewWindow.start;
  const visibleEndAt = fullFirstAt + (fullLastAt - fullFirstAt) * viewWindow.end;
  const visibleReadings = valid.filter(item => { const time = Date.parse(item.recorded_at); return time >= visibleStartAt && time <= visibleEndAt; });
  const selectedWindowReadings = visibleReadings.length ? visibleReadings : [valid[Math.min(valid.length - 1, Math.round((viewWindow.start + viewWindow.end) / 2 * (valid.length - 1)))]];
  // Diagnostic bars use one stable full-period Y range so horizontal viewport behaviour can be tested independently.
  const values = (DEBUG_BAR_CHART && !directionMode ? valid : selectedWindowReadings).map(item => Number(item.value));
  const min = Math.min(...values), max = Math.max(...values);
  const valueSpan = max - min || Math.max(Math.abs(max) * 0.05, 1);
  const points = valid.map(reading => ({
    reading,
    x: 4 + ((Date.parse(reading.recorded_at) - fullFirstAt) / Math.max(1, fullLastAt - fullFirstAt)) * (plotWidth - 12),
    y: 8 + ((max - Number(reading.value)) / valueSpan) * (plotHeight - 22),
  }));
  // Keep the detail budget inside the committed viewport. A global downsample
  // makes a zoomed section unnecessarily sparse even when raw samples exist.
  const windowPoints = points.filter(point => {
    const normalized = (point.x - 4) / Math.max(1, plotWidth - 12);
    return normalized >= viewWindow.start && normalized <= viewWindow.end;
  });
  const maxDisplayPoints = directionMode ? 12 : 220;
  const displaySource = DEBUG_BAR_CHART && !directionMode ? points : windowPoints;
  const displayPoints = displaySource.length > maxDisplayPoints
    ? Array.from({ length: maxDisplayPoints }, (_, index) => displaySource[Math.round(index * (displaySource.length - 1) / (maxDisplayPoints - 1))])
    : displaySource;
  const selected = selectedWindowReadings.find(item => item.id === selectedId) ?? selectedWindowReadings[selectedWindowReadings.length - 1];
  const selectedPoint = points.find(point => point.reading.id === selected.id);
  const labels = [0, 1, 2, 3].map(index => formatAxisTime(visibleStartAt + (visibleEndAt - visibleStartAt) * index / 3, period));
  const nearestDirection = reading => findNearestDirectionReading(reading, directionReadings);
  const colorFor = reading => { const direction = nearestDirection(reading); return direction ? getWindDirection(direction.value).color : Colors.primary; };
  const curveSegments = [];
  if (!directionMode && !DEBUG_BAR_CHART) for (let index = 0; index < displayPoints.length - 1; index += 1) {
    const p0 = displayPoints[Math.max(0, index - 1)], p1 = displayPoints[index], p2 = displayPoints[index + 1], p3 = displayPoints[Math.min(displayPoints.length - 1, index + 2)];
    let previous = p1;
    for (let stepIndex = 1; stepIndex <= 5; stepIndex += 1) {
      const t = stepIndex / 5, t2 = t * t, t3 = t2 * t;
      const next = {
        x: 0.5 * (2*p1.x + (-p0.x+p2.x)*t + (2*p0.x-5*p1.x+4*p2.x-p3.x)*t2 + (-p0.x+3*p1.x-3*p2.x+p3.x)*t3),
        y: 0.5 * (2*p1.y + (-p0.y+p2.y)*t + (2*p0.y-5*p1.y+4*p2.y-p3.y)*t2 + (-p0.y+3*p1.y-3*p2.y+p3.y)*t3),
      };
      curveSegments.push({ from: previous, to: next, color: p2.reading.quality === 'suspect' ? Colors.warning : colorFor(p2.reading), key: `${p2.reading.id ?? index}-${stepIndex}` });
      previous = next;
    }
  }
  const hasDirectionReadings = directionReadings.some(item => item.quality !== 'invalid' && item.value != null && Number.isFinite(Number(item.value)));
  return <View>
    {!directionMode ? <View style={styles.chartValueRow}><Text style={styles.chartBound}>Μέγιστο {max.toFixed(unit === 'Bft' ? 0 : 1)} {unit ?? ''}</Text><Text style={styles.chartBound}>Ελάχιστο {min.toFixed(unit === 'Bft' ? 0 : 1)} {unit ?? ''}</Text></View> : <Text style={styles.chartBound}>Κατεύθυνση ανέμου</Text>}
    <GestureDetector gesture={chartGesture}>
    <View style={[styles.chartPlot, { width: plotWidth, height: plotHeight }]}>
      {(directionMode ? [1] : [0, 1, 2]).map(index => <View key={index} style={[styles.chartGridLine, { top: directionMode ? plotHeight / 2 : 8 + index * (plotHeight - 22) / 2 }]} />)}
      {!directionMode && DEBUG_BAR_CHART ? displayPoints.map((point, index) => (
        <ChartBar key={point.reading.id ?? index} point={point} plotWidth={plotWidth} plotHeight={plotHeight}
          selected={selected.id === point.reading.id}
          color={point.reading.quality === 'suspect' ? Colors.warning : colorFor(point.reading)}
          onSelect={onSelect} unit={unit} gestureWindow={gestureWindow} />
      )) : (
        <Animated.View style={[{ width: plotWidth, height: plotHeight }, gestureChartStyle]}>
          {curveSegments.map(segment => { const dx = segment.to.x - segment.from.x, dy = segment.to.y - segment.from.y, length = Math.sqrt(dx * dx + dy * dy); return <View key={segment.key} style={[styles.chartSegment, { width: length, left: (segment.to.x + segment.from.x - length) / 2, top: (segment.to.y + segment.from.y) / 2 - 1, backgroundColor: segment.color, transform: [{ rotate: `${Math.atan2(dy, dx)}rad` }] }]} />; })}
          {selectedPoint && !directionMode ? <View pointerEvents="none" style={[styles.chartSelectionLine, { left: selectedPoint.x, top: 8, height: plotHeight - 22 }]} /> : null}
        </Animated.View>
      )}
      {directionMode ? displayPoints.map((point, index) => <ChartPointMarker key={point.reading.id ?? index} point={point} plotWidth={plotWidth} directionMode selected={selected.id === point.reading.id} color={colorFor(point.reading)} onSelect={onSelect} unit={unit} gestureWindow={gestureWindow} />) : null}
    </View>
    </GestureDetector>
    <View style={styles.chartAxisRow}><View style={styles.axisLabels}>{labels.map((label, index) => <Text key={index} style={[styles.axisLabel, index === 0 && styles.axisFirst, index === 3 && styles.axisLast]}>{label}</Text>)}</View></View>
    {!directionMode && DEBUG_BAR_CHART ? <Text style={styles.debugChartNote}>Προσωρινές στήλες · σταθερή κατακόρυφη κλίμακα για έλεγχο κίνησης</Text> : null}
    {(viewWindow.start > 0.001 || viewWindow.end < 0.999) ? <View style={styles.chartResetRow}><Pressable onPress={() => setViewWindow({ start: 0, end: 1 })} style={styles.chartReset} accessibilityRole="button"><Feather name="maximize-2" size={12} color={Colors.primary} /><Text style={styles.chartResetText}>Επαναφορά γραφήματος</Text></Pressable></View> : null}
    <View style={styles.chartSelected}><View style={styles.chartSelectedHeader}>{directionMode ? <WindDirectionIndicator value={selected.value} size={25} /> : <Text style={styles.chartSelectedValue}>{selected.value} {unit ?? ''}</Text>}{!directionMode && nearestDirection(selected) ? <WindDirectionIndicator value={nearestDirection(selected).value} compact /> : null}</View><Text style={styles.muted}>Ταχύτητα: {formatTime(selected.recorded_at)} · {selected.quality || 'Ποιότητα άγνωστη'}</Text>{!directionMode && windSensor ? <Text style={styles.muted}>{nearestDirection(selected) ? `Κατεύθυνση: ${formatTime(nearestDirection(selected).recorded_at)}` : 'Κατεύθυνση: δεν υπάρχει αντιστοιχισμένη ένδειξη εντός 15 λεπτών.'}</Text> : null}</View>
    {windSensor || directionMode || hasDirectionReadings ? <><Text style={styles.directionLegendTitle}>Κατεύθυνση ανέμου</Text><View style={styles.directionLegend}>{WIND_SECTORS.map(sector => <View key={sector.label} style={styles.directionLegendItem}><View style={[styles.directionSwatch, { backgroundColor: sector.color }]} /><Text style={styles.directionLegendText}>{sector.label}</Text></View>)}</View></> : null}
    <Text style={styles.chartFoot}>{visibleReadings.length} δείγματα στην προβολή από {totalReadings ?? readings.length} διαθέσιμες μετρήσεις · {viewWindow.start > 0.001 || viewWindow.end < 0.999 ? 'μεγέθυνση' : 'πλήρης περίοδος'} · από {formatTime(visibleStartAt)} έως {formatTime(visibleEndAt)}</Text>
  </View>;
}

export default function SensorDetailScreen() {
  const { id } = useLocalSearchParams();
  const sensorId = Array.isArray(id) ? id[0] : id;
  const { activeFarm, loading: farmLoading } = useFarm();
  const { dashboard, loading: dashboardLoading, loadAll } = useAppData();
  const farmId = activeFarm?.id ?? null;
  const { width: screenWidth } = useWindowDimensions();
  const [readings, setReadings] = useState([]);
  const [directionReadings, setDirectionReadings] = useState([]);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [period, setPeriod] = useState('1d');
  const [sampleInterval, setSampleInterval] = useState('auto');
  const [customFrom, setCustomFrom] = useState(() => new Date(Date.now() - 7 * 86400000));
  const [customTo, setCustomTo] = useState(() => new Date());
  const [appliedCustomFrom, setAppliedCustomFrom] = useState(() => new Date(Date.now() - 7 * 86400000));
  const [appliedCustomTo, setAppliedCustomTo] = useState(() => new Date());
  const [datePickerTarget, setDatePickerTarget] = useState(null);
  const periodSheetRef = useRef(null);
  const [selectedId, setSelectedId] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const recordData = useMemo(() => {
    if (!farmId || dashboard?.farmId !== farmId) return { sensor: null, field: null, station: null, directionSensor: null };
    const fieldMatch = dashboard.fields.find(item => item.sensors?.some(entry => entry.id === sensorId)) ?? null;
    const stationMatch = dashboard.stations.find(item => item.sensors?.some(entry => entry.id === sensorId))
      ?? dashboard.stations.find(item => item.id === fieldMatch?.station_id) ?? null;
    const found = fieldMatch?.sensors?.find(entry => entry.id === sensorId)
      ?? stationMatch?.sensors?.find(entry => entry.id === sensorId) ?? null;
    const siblings = [...(fieldMatch?.sensors ?? []), ...(stationMatch?.sensors ?? [])];
    const sameWindSource = (a, b) => (a.device_id && b.device_id && a.device_id === b.device_id)
      || (a.field_id && b.field_id && a.field_id === b.field_id)
      || (fieldMatch?.id && a.field_id === fieldMatch.id && b.field_id === fieldMatch.id);
    const direction = isWindSpeedType(found?.measurement_type)
      ? siblings.find(item => isWindDirectionType(item.measurement_type) && sameWindSource(found, item)) ?? null
      : null;
    return { sensor: found, field: fieldMatch, station: stationMatch, directionSensor: direction };
  }, [dashboard, farmId, sensorId]);
  const sensor = recordData.sensor;
  const field = recordData.field;
  const station = recordData.station;
  const directionSensor = recordData.directionSensor;

  useFocusEffect(useCallback(() => {
    if (farmId && sensorId) loadAll();
  }, [farmId, sensorId, loadAll]));

  useEffect(() => {
    if (!farmId || !sensorId || !sensor) return undefined;
    let active = true;
    const fetchHistory = async () => {
      setError(null);
      try {
        const now = new Date();
        const from = period === 'custom' ? new Date(appliedCustomFrom) : new Date(now);
        if (period === '1m') from.setMonth(from.getMonth() - 1);
        else if (period !== 'custom') from.setTime(now.getTime() - (PERIODS.find(item => item.key === period)?.hours ?? 24) * 3600000);
        const to = period === 'custom' ? new Date(appliedCustomTo) : now;
        if (period === 'custom') to.setHours(23, 59, 59, 999);
        if (from > to) throw new Error('Η ημερομηνία έναρξης πρέπει να προηγείται της λήξης.');
        const [history, directionHistory] = await Promise.all([
          getSensorReadingHistoryBetween(farmId, sensorId, from.toISOString(), to.toISOString()),
          directionSensor ? getSensorReadingHistoryBetween(farmId, directionSensor.id, from.toISOString(), to.toISOString()) : Promise.resolve([]),
        ]);
        if (!active) return;
        setReadings(history); setDirectionReadings(directionHistory);
        setSelectedId(history[history.length - 1]?.id ?? null);
      } catch (loadError) { if (active) setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση του ιστορικού μετρήσεων.'); }
      finally { if (active) setRefreshing(false); }
    };
    fetchHistory();
    return () => { active = false; };
  }, [farmId, sensorId, sensor?.id, directionSensor?.id, period, appliedCustomFrom, appliedCustomTo, historyRefresh]);
  const latest = useMemo(() => readings.length ? readings[readings.length - 1] : sensor?.latestReading ?? null, [readings, sensor]);
  const isDirectionSensor = isWindDirectionType(sensor?.measurement_type);
  const isWindSpeedSensor = isWindSpeedType(sensor?.measurement_type);
  const displayReadings = useMemo(() => isWindSpeedSensor ? readings.map(item => ({ ...item, value: kmhToBeaufort(item.value) })) : readings, [readings, isWindSpeedSensor]);
  const displayLatest = latest && isWindSpeedSensor ? { ...latest, value: kmhToBeaufort(latest.value) } : latest;
  // Wind speed owns the timeline: current direction must be paired to the
  // latest speed reading, never selected independently from its own history.
  const latestDirection = isWindSpeedSensor
    ? findNearestDirectionReading(latest, directionSensor?.latestReading ? [...directionReadings, directionSensor.latestReading] : directionReadings)
    : null;
  const displayUnit = isWindSpeedSensor ? 'Bft' : sensor?.unit;
  const sampleIntervalMs = useMemo(() => SAMPLE_INTERVALS.find(item => item.key === sampleInterval)?.ms
    ?? getAutomaticSampleInterval(period, appliedCustomFrom, appliedCustomTo), [sampleInterval, period, appliedCustomFrom, appliedCustomTo]);
  const sampleIntervalLabel = SAMPLE_INTERVALS.find(item => item.key === sampleInterval)?.label ?? 'Αυτόματα';
  const average = useMemo(() => {
    const values = displayReadings.filter(item => item.quality === 'valid' && Number.isFinite(Number(item.value))).map(item => Number(item.value));
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  }, [displayReadings]);

  const refresh = () => { setRefreshing(true); setHistoryRefresh(value => value + 1); };

  if (farmLoading || (dashboardLoading && !sensor)) {
    return <SafeAreaView style={styles.safeArea}><View style={styles.center}>
      <ActivityIndicator size="large" color={Colors.primary} />
      <Text style={styles.muted}>Φόρτωση αισθητήρα…</Text>
    </View></SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={Colors.primary} />}>
        <Text style={styles.eyebrow}>ΑΙΣΘΗΤΗΡΑΣ</Text>
        <Text style={styles.title}>{sensor ? getMeasurementLabel(sensor.measurement_type) : 'Στοιχεία αισθητήρα'}</Text>
        <Text style={styles.subtitle}>{[sensor?.code, activeFarm?.name].filter(Boolean).join(' · ') || 'Δεν έχει επιλεγεί εκμετάλλευση'}</Text>
        {activeFarm?.name?.startsWith('DEMO ·') ? (
          <View style={styles.demoNotice}>
            <Text style={styles.demoTitle}>ΜΟΝΟ ΕΚΠΑΙΔΕΥΤΙΚΑ ΔΕΔΟΜΕΝΑ</Text>
            <Text style={styles.demoText}>Η demo εκμετάλλευση δεν περιέχει κατασκευασμένες μετρήσεις. Κάθε ένδειξη προέρχεται από τον πίνακα καταγραφών αισθητήρων.</Text>
          </View>
        ) : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {!sensor ? (
          <Panel title="Ο αισθητήρας δεν είναι διαθέσιμος">
            <Text style={styles.body}>Ο αισθητήρας δεν είναι ενεργός ή δεν ανήκει στην εκμετάλλευση.</Text>
          </Panel>
        ) : (
          <>
            <Panel title="Τρέχουσα ένδειξη">
              <View style={styles.currentRow}>
                {isDirectionSensor && displayLatest ? <WindDirectionIndicator value={displayLatest.value} size={30} /> : <Text style={styles.currentValue}>{displayLatest ? `${displayLatest.value} ${displayUnit ?? ''}`.trim() : '—'}</Text>}{isWindSpeedSensor && latestDirection ? <WindDirectionIndicator value={latestDirection.value} size={26} /> : null}
                <Text style={[styles.status, sensor.freshness === 'fresh' ? styles.good : styles.warning]}>{freshnessLabel(sensor.freshness)}</Text>
              </View>
              <Text style={styles.muted}>Καταγραφή: {formatTime(latest?.recorded_at)}</Text>
              {isWindSpeedSensor && directionSensor ? <Text style={styles.muted}>{latestDirection ? `Κατεύθυνση καταγράφηκε: ${formatTime(latestDirection.recorded_at)}` : 'Δεν υπάρχει αντίστοιχη ένδειξη κατεύθυνσης εντός 15 λεπτών.'}</Text> : null}
              {isWindSpeedSensor && directionSensor ? <Text style={styles.muted}>Οι χρόνοι καταγραφής ταχύτητας και κατεύθυνσης μπορεί να διαφέρουν ελαφρώς.</Text> : null}
              <Text style={styles.muted}>Λήψη: {formatTime(latest?.received_at)}</Text>
              {latest?.quality && latest.quality !== 'valid' ? <Text style={styles.warning}>Ποιότητα ένδειξης: {latest.quality}</Text> : null}
            </Panel>
            <Panel title="Ιστορικό μετρήσεων">
  <Pressable onPress={() => periodSheetRef.current?.snapToIndex(0)} style={({ pressed }) => [styles.periodSummary, pressed && styles.periodSummaryPressed]} accessibilityRole="button" accessibilityLabel="Επιλογή χρονικού διαστήματος">
    <View style={styles.periodSummaryIcon}><Feather name="calendar" size={17} color={Colors.primary} /></View>
    <View style={styles.periodSummaryCopy}><Text style={styles.periodSummaryLabel}>Χρονικό διάστημα</Text><Text style={styles.periodSummaryValue}>{period === 'custom' ? `${appliedCustomFrom.toLocaleDateString('el-GR')} – ${appliedCustomTo.toLocaleDateString('el-GR')}` : PERIODS.find(item => item.key === period)?.label}</Text></View>
    <Feather name="chevron-down" size={19} color={Colors.subtle} />
  </Pressable>
  <View style={styles.sampleControl}>
    <View style={styles.sampleControlHeader}><Text style={styles.sampleControlLabel}>Ανάλυση γραφήματος</Text><Text style={styles.sampleControlValue}>{sampleIntervalLabel}</Text></View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.sampleOptions}>
      {SAMPLE_INTERVALS.map(option => <Pressable key={option.key} onPress={() => setSampleInterval(option.key)} style={[styles.sampleOption, sampleInterval === option.key && styles.sampleOptionActive]} accessibilityRole="button" accessibilityState={{ selected: sampleInterval === option.key }}><Text style={[styles.sampleOptionText, sampleInterval === option.key && styles.sampleOptionTextActive]}>{option.label}</Text></Pressable>)}
    </ScrollView>
    <Text style={styles.sampleHint}>Εμφανίζεται μία πραγματική ένδειξη ανά χρονικό διάστημα. Όλες οι μετρήσεις παραμένουν αποθηκευμένες.</Text>
  </View>
  {average !== null && !isDirectionSensor ? <Text style={styles.muted}>Μέσος όρος έγκυρων μετρήσεων: {average.toFixed(2)} {displayUnit ?? ''}</Text> : null}
  {displayReadings.length ? <SensorChart readings={displayReadings} directionReadings={directionReadings} unit={displayUnit} period={period} width={screenWidth - 64} selectedId={selectedId} onSelect={setSelectedId} directionMode={isDirectionSensor} windSensor={isWindSpeedSensor || isDirectionSensor} sampleIntervalMs={sampleIntervalMs} totalReadings={displayReadings.length} /> : <Text style={styles.muted}>Δεν έχουν καταγραφεί μετρήσεις σε αυτή την περίοδο.</Text>}
</Panel>
            <Panel title="Εγκατάσταση">
  <InfoRow label="Μέτρηση" value={getMeasurementLabel(sensor.measurement_type)} />
  <InfoRow label="Μονάδα" value={sensor.unit || 'Δεν έχει οριστεί'} />
  <InfoRow label="Θέση" value={sensor.placement || 'Δεν έχει οριστεί'} />
  <InfoRow label="Κωδικός αισθητήρα" value={sensor.code || 'Δεν έχει οριστεί'} />
  <InfoRow label="Χωράφι" value={field?.name || 'Δεν έχει συνδεθεί με χωράφι'} />
  <InfoRow label="Πομόνα" value={station?.name || 'Δεν έχει προσδιοριστεί'} />
  <InfoRow label="Κωδικός συσκευής" value={sensor.device_id || '—'} />
  <Text style={styles.muted}>Τα στοιχεία περιγράφουν τη δηλωμένη εγκατάσταση· δεν αποδεικνύουν από μόνα τους φυσική εγκατάσταση ή τρέχουσα επικοινωνία.</Text>
</Panel>
          </>
        )}
        <Text style={styles.footer}>Τραβήξτε προς τα κάτω για ανανέωση. Οι μετρήσεις είναι ιστορικές εγγραφές· η επικαιρότητά τους αξιολογείται ξεχωριστά και οι παλιές ενδείξεις δεν παρουσιάζονται ως τρέχουσες.</Text>
      </ScrollView>
      <BottomSheet ref={periodSheetRef} index={-1} snapPoints={PERIOD_SHEET_SNAP_POINTS} enablePanDownToClose
        backdropComponent={props => <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="close" />}
        backgroundStyle={styles.sheetBackground} handleIndicatorStyle={styles.sheetHandle}>
        <BottomSheetScrollView contentContainerStyle={styles.sheetContent}>
          <Text style={styles.sheetTitle}>Χρονικό διάστημα</Text>
          <Text style={styles.sheetSubtitle}>Επιλέξτε έτοιμη περίοδο ή ορίστε δικό σας διάστημα.</Text>
          <View style={styles.periodOptions}>
            {PERIODS.filter(item => item.key !== 'custom').map(item => {
              const active = period === item.key;
              const icons = { '1h': 'clock', '5h': 'clock', '12h': 'sunset', '1d': 'sun', '1w': 'calendar', '1m': 'calendar' };
              return <Pressable key={item.key} onPress={() => { setPeriod(item.key); periodSheetRef.current?.close(); }} style={({ pressed }) => [styles.periodOption, pressed && styles.periodOptionPressed]}>
                <View style={styles.periodOptionIcon}><Feather name={icons[item.key]} size={17} color={active ? Colors.primary : Colors.subtle} /></View>
                <View style={styles.periodOptionCopy}><Text style={styles.periodOptionText}>{item.label}</Text></View>
                <Feather name={active ? 'check-circle' : 'circle'} size={19} color={active ? Colors.primary : Colors.offline} />
              </Pressable>;
            })}
          </View>
          <View style={styles.customPeriod}>
            <Text style={styles.customTitle}>Προσαρμοσμένο διάστημα</Text>
            <View style={styles.customDateRow}>
              <Pressable style={styles.customDateButton} onPress={() => setDatePickerTarget('from')}><Text style={styles.customDateLabel}>ΑΠΟ</Text><Text style={styles.customDateValue}>{customFrom.toLocaleDateString('el-GR')}</Text></Pressable>
              <Pressable style={styles.customDateButton} onPress={() => setDatePickerTarget('to')}><Text style={styles.customDateLabel}>ΕΩΣ</Text><Text style={styles.customDateValue}>{customTo.toLocaleDateString('el-GR')}</Text></Pressable>
            </View>
            {datePickerTarget ? <DateTimePicker value={datePickerTarget === 'from' ? customFrom : customTo} mode="date" display="default" maximumDate={datePickerTarget === 'from' ? customTo : undefined} minimumDate={datePickerTarget === 'to' ? customFrom : undefined} onChange={(event, selectedDate) => { if (event.type === 'set' && selectedDate) { if (datePickerTarget === 'from') setCustomFrom(selectedDate); else setCustomTo(selectedDate); } setDatePickerTarget(null); }} /> : null}
            <Pressable style={styles.applyPeriodButton} onPress={() => { setAppliedCustomFrom(customFrom); setAppliedCustomTo(customTo); setPeriod('custom'); periodSheetRef.current?.close(); }}><Text style={styles.applyPeriodText}>Εφαρμογή περιόδου</Text></Pressable>
          </View>
        </BottomSheetScrollView>
      </BottomSheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 36 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  eyebrow: { color: Colors.primary, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  title: { color: Colors.text, fontSize: 26, fontWeight: '800', marginTop: 4 },
  subtitle: { color: Colors.subtle, marginTop: 4, marginBottom: 16 },
  demoNotice: { backgroundColor: '#fff7e6', borderColor: '#e7c98b', borderWidth: 1, borderRadius: 10, padding: 11, marginBottom: 12 },
  demoTitle: { color: '#76551b', fontSize: 12, fontWeight: '800', marginBottom: 4 },
  demoText: { color: '#76551b', fontSize: 11, lineHeight: 16 },
  panel: { backgroundColor: Colors.white, borderRadius: 14, padding: 16, marginBottom: 12 },
  panelTitle: { color: Colors.text, fontSize: 14, fontWeight: '800', marginBottom: 10 },
  currentRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  currentValue: { color: Colors.text, fontSize: 30, fontWeight: '800' },
  status: { fontSize: 12, fontWeight: '700' },
  body: { color: Colors.text, fontSize: 13, marginBottom: 7 },
  muted: { color: Colors.subtle, fontSize: 12, marginTop: 4, lineHeight: 17 },
  periodSummary: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fbfcfb', borderColor: '#d6dfd8', borderWidth: 1, borderRadius: 12, paddingHorizontal: 11, paddingVertical: 8, marginBottom: 12, shadowColor: Colors.text, shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.045, shadowRadius: 4, elevation: 1 },
  periodSummaryPressed: { opacity: 0.7 }, periodSummaryIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center' }, periodSummaryCopy: { flex: 1, gap: 1 },
  sampleControl: { marginBottom: 10, paddingVertical: 9, paddingHorizontal: 10, borderRadius: 10, backgroundColor: '#f7f9f7' },
  sampleControlHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  sampleControlLabel: { color: Colors.subtle, fontSize: 10, fontWeight: '700' }, sampleControlValue: { color: Colors.text, fontSize: 11, fontWeight: '800' },
  sampleOptions: { gap: 6, paddingRight: 4 }, sampleOption: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, backgroundColor: Colors.white, borderWidth: 1, borderColor: '#e1e8e2' },
  sampleOptionActive: { backgroundColor: '#e8f1eb', borderColor: Colors.primary }, sampleOptionText: { color: Colors.subtle, fontSize: 10, fontWeight: '700' }, sampleOptionTextActive: { color: Colors.primary },
  sampleHint: { color: Colors.subtle, fontSize: 9, lineHeight: 13, marginTop: 7 },
  periodSummaryLabel: { color: Colors.subtle, fontSize: 10 }, periodSummaryValue: { color: Colors.text, fontSize: 13, fontWeight: '700', marginTop: 2 },
  periodOptions: { marginTop: 14 }, periodOption: { minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: Colors.background }, periodOptionPressed: { opacity: 0.65 },
  periodOptionIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center' }, periodOptionCopy: { flex: 1, gap: 2 }, periodOptionText: { color: Colors.text, fontSize: 13, fontWeight: '700' }, periodOptionDescription: { color: Colors.subtle, fontSize: 10, lineHeight: 14 },
  sheetBackground: { backgroundColor: Colors.white, borderTopLeftRadius: 20, borderTopRightRadius: 20 }, sheetHandle: { backgroundColor: '#b8c5bd', width: 42 }, sheetContent: { paddingHorizontal: 20, paddingBottom: 32 },
  sheetTitle: { color: Colors.text, fontSize: 20, fontWeight: '800', marginTop: 6 }, sheetSubtitle: { color: Colors.subtle, fontSize: 12, lineHeight: 17, marginTop: 5 },
  customPeriod: { marginTop: 20, paddingTop: 16, borderTopWidth: 1, borderTopColor: Colors.background }, customTitle: { color: Colors.text, fontSize: 13, fontWeight: '800', marginBottom: 10 },
  customDateRow: { flexDirection: 'row', gap: 10 }, customDateButton: { flex: 1, backgroundColor: Colors.background, borderRadius: 10, padding: 11, gap: 5 },
  customDateLabel: { color: Colors.subtle, fontSize: 9, fontWeight: '800' }, customDateValue: { color: Colors.text, fontSize: 13, fontWeight: '700' },
  applyPeriodButton: { backgroundColor: Colors.primary, borderRadius: 10, paddingVertical: 12, alignItems: 'center', marginTop: 12 }, applyPeriodText: { color: Colors.white, fontSize: 13, fontWeight: '800' },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 14, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: Colors.background },
  infoLabel: { color: Colors.subtle, fontSize: 12, flex: 1 }, infoValue: { color: Colors.text, fontSize: 12, fontWeight: '700', flex: 1.2, textAlign: 'right' },
  directionLegendTitle: { color: Colors.subtle, fontSize: 10, fontWeight: '800', marginTop: 8, marginBottom: 4 },
  directionLegend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  directionLegendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  directionSwatch: { width: 8, height: 8, borderRadius: 4 },
  directionLegendText: { color: Colors.subtle, fontSize: 10, fontWeight: '700' },
  chartValueRow: { flexDirection: 'row', justifyContent: 'space-between', height: 20 },
  chartBound: { color: Colors.subtle, fontSize: 10 },
  chartPlot: { position: 'relative', marginTop: 4, overflow: 'hidden' },
  chartGridLine: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: Colors.background },
  chartSegment: { position: 'absolute', height: 2, backgroundColor: Colors.primary, borderRadius: 2 },
  debugChartNote: { color: Colors.subtle, fontSize: 9, marginTop: 4, textAlign: 'center' },
  chartPointHit: { position: 'absolute', width: 12, height: 12, alignItems: 'center', justifyContent: 'center' },
  chartPoint: { width: 6, height: 6, borderRadius: 3, backgroundColor: Colors.primary, borderWidth: 1, borderColor: Colors.white },
  chartPointSuspect: { backgroundColor: Colors.warning },
  chartPointSelected: { width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: Colors.primary, backgroundColor: Colors.white },
  chartSelectionLine: { position: 'absolute', width: 1, backgroundColor: Colors.primary, opacity: 0.3 },
  chartAxisRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 5 },
  chartResetRow: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 5 },
  axisLabels: { flex: 1, flexDirection: 'row', justifyContent: 'space-between' },
  chartReset: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 7, paddingVertical: 5, borderRadius: 7, backgroundColor: '#edf4ef' },
  chartResetText: { color: Colors.primary, fontSize: 9, fontWeight: '800' },
  axisLabel: { color: Colors.subtle, fontSize: 9, flex: 1, textAlign: 'center' },
  axisFirst: { textAlign: 'left' },
  axisLast: { textAlign: 'right' },
  chartSelected: { marginTop: 12, padding: 10, borderRadius: 10, backgroundColor: Colors.background },
  chartSelectedHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  chartSelectedValue: { color: Colors.text, fontSize: 17, fontWeight: '800' },
  chartFoot: { color: Colors.subtle, fontSize: 10, marginTop: 8 },
  good: { color: Colors.success },
  warning: { color: Colors.warning },
  error: { color: Colors.danger, marginBottom: 12 },
  footer: { color: Colors.subtle, fontSize: 11, lineHeight: 16, marginTop: 4 },
});