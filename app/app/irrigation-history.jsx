import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Colors } from '../constants/colors';
import { useFarm } from '../context/FarmContext';
import { getIrrigationHistoryData } from '../lib/farmApi';
import IrrigationHistory from '../components/IrrigationHistory';

const PERIODS = [
  { key: '24h', label: '24 ώρες', ms: 24 * 60 * 60 * 1000 },
  { key: '7d', label: '7 ημέρες', ms: 7 * 24 * 60 * 60 * 1000 },
  { key: '30d', label: '30 ημέρες', ms: 30 * 24 * 60 * 60 * 1000 },
  { key: '90d', label: '90 ημέρες', ms: 90 * 24 * 60 * 60 * 1000 },
  { key: 'all', label: 'Όλο το διάστημα' },
  { key: 'custom', label: 'Επιλογή ημερομηνιών' },
];

function FilterChip({ label, selected, onPress }) {
  return <Pressable onPress={onPress} style={[styles.chip, selected && styles.chipSelected]}>
    <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
  </Pressable>;
}

export default function IrrigationHistoryScreen() {
  const params = useLocalSearchParams();
  const fieldId = Array.isArray(params.fieldId) ? params.fieldId[0] : params.fieldId;
  const stationId = Array.isArray(params.stationId) ? params.stationId[0] : params.stationId;
  const router = useRouter();
  const { activeFarm } = useFarm();
  const farmId = activeFarm?.id;
  const [items, setItems] = useState([]);
  const [fields, setFields] = useState([]);
  const [stations, setStations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [period, setPeriod] = useState('30d');
  const [selectedFieldId, setSelectedFieldId] = useState(null);
  const [selectedStationId, setSelectedStationId] = useState(null);
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [datePickerTarget, setDatePickerTarget] = useState(null);

  const load = useCallback(async () => {
    if (!farmId) { setItems([]); setLoading(false); return; }
    setError(null);
    try {
      const result = await getIrrigationHistoryData(farmId, {
        fieldId: fieldId || null,
        stationId: stationId || null,
        demoMode: activeFarm?.is_demo === true,
      });
      setItems(result.items);
      setFields(result.fields);
      setStations(result.stations);
    } catch (loadError) {
      setError(loadError.message || 'Δεν ήταν δυνατή η φόρτωση του ιστορικού.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [farmId, fieldId, stationId, activeFarm?.is_demo]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const scopedField = fields.find(item => item.id === fieldId);
  const scopedStation = stations.find(item => item.id === stationId);
  const farmWide = !fieldId && !stationId;
  const title = fieldId ? 'Ιστορικό αρδεύσεων' : stationId ? 'Ιστορικό αρδεύσεων' : 'Ιστορικό Αρδεύσεων';
  const subtitle = fieldId ? scopedField?.name ?? 'Χωράφι' : stationId ? scopedStation?.name ?? 'Πομόνα' : 'Όλες οι λειτουργίες της εκμετάλλευσης';

  const filteredItems = useMemo(() => {
    const now = Date.now();
    let from = null;
    let to = null;
    const preset = PERIODS.find(item => item.key === period);
    if (preset?.ms) from = now - preset.ms;
    if (period === 'custom') {
      if (customFrom && /^\d{4}-\d{2}-\d{2}$/.test(customFrom)) from = new Date(customFrom + 'T00:00:00').getTime();
      if (customTo && /^\d{4}-\d{2}-\d{2}$/.test(customTo)) to = new Date(customTo + 'T23:59:59.999').getTime();
    }
    return items.filter(item => {
      const started = Date.parse(item.started_at ?? item.created_at ?? '');
      if (!Number.isFinite(started)) return false;
      if (from != null && started < from) return false;
      if (to != null && started > to) return false;
      if (farmWide && selectedFieldId && item.field_id !== selectedFieldId) return false;
      if (farmWide && selectedStationId && item.station_id !== selectedStationId) return false;
      return true;
    });
  }, [items, period, customFrom, customTo, farmWide, selectedFieldId, selectedStationId]);

  const onRefresh = useCallback(() => { setRefreshing(true); load(); }, [load]);
  const openItem = item => router.push({
    pathname: '/irrigation/[id]',
    params: { id: item.id, kind: item.source_kind === 'simulation' ? 'demo' : 'operation' },
  });

  return <SafeAreaView style={styles.safeArea}>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />}>
      <Pressable onPress={() => router.back()} style={styles.back}><Text style={styles.backText}>‹ Πίσω</Text></Pressable>
      <View style={styles.heading}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.subtitle}>{subtitle} · {filteredItems.length} καταγραφές</Text>
      </View>

      <View style={styles.filterSection}>
        <Text style={styles.filterTitle}>Χρονικό διάστημα</Text>
        <View style={styles.chips}>{PERIODS.map(option => <FilterChip key={option.key} label={option.label} selected={period === option.key} onPress={() => setPeriod(option.key)} />)}</View>
        {period === 'custom' ? <View style={styles.dateRow}>
          <View style={styles.dateInput}>
            <Text style={styles.dateLabel}>Από</Text>
            <Pressable onPress={() => setDatePickerTarget('from')} style={styles.dateButton}><Text style={styles.dateButtonText}>{customFrom || 'Επιλογή ημερομηνίας'}</Text></Pressable>
          </View>
          <View style={styles.dateInput}>
            <Text style={styles.dateLabel}>Έως</Text>
            <Pressable onPress={() => setDatePickerTarget('to')} style={styles.dateButton}><Text style={styles.dateButtonText}>{customTo || 'Επιλογή ημερομηνίας'}</Text></Pressable>
          </View>
        </View> : null}
        {datePickerTarget ? <DateTimePicker
          value={datePickerTarget === 'from' && customFrom ? new Date(customFrom + 'T12:00:00') : datePickerTarget === 'to' && customTo ? new Date(customTo + 'T12:00:00') : new Date()}
          mode="date"
          display="default"
          onChange={(event, selectedDate) => {
            if (event.type === 'set' && selectedDate) {
              const value = selectedDate.getFullYear() + '-' + String(selectedDate.getMonth() + 1).padStart(2, '0') + '-' + String(selectedDate.getDate()).padStart(2, '0');
              if (datePickerTarget === 'from') setCustomFrom(value);
              else setCustomTo(value);
            }
            setDatePickerTarget(null);
          }}
        /> : null}
      </View>

      {farmWide ? <>
        <View style={styles.filterSection}>
          <Text style={styles.filterTitle}>Χωράφι</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            <FilterChip label="Όλα" selected={!selectedFieldId} onPress={() => setSelectedFieldId(null)} />
            {fields.map(item => <FilterChip key={item.id} label={item.name} selected={selectedFieldId === item.id} onPress={() => setSelectedFieldId(selectedFieldId === item.id ? null : item.id)} />)}
          </ScrollView>
        </View>
        <View style={styles.filterSection}>
          <Text style={styles.filterTitle}>Πομόνα</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            <FilterChip label="Όλες" selected={!selectedStationId} onPress={() => setSelectedStationId(null)} />
            {stations.map(item => <FilterChip key={item.id} label={item.name} selected={selectedStationId === item.id} onPress={() => setSelectedStationId(selectedStationId === item.id ? null : item.id)} />)}
          </ScrollView>
        </View>
      </> : null}

      {loading ? <View style={styles.center}><ActivityIndicator size="large" color={Colors.primary} /><Text style={styles.muted}>Φόρτωση ιστορικού…</Text></View>
        : error ? <View style={styles.card}><Text style={styles.error}>{error}</Text><Pressable onPress={load}><Text style={styles.retry}>Δοκιμή ξανά</Text></Pressable></View>
          : <IrrigationHistory context="dashboard" items={filteredItems} onItemPress={openItem} emptyMessage="Δεν υπάρχουν καταγεγραμμένες λειτουργίες άρδευσης για τα επιλεγμένα φίλτρα." />}
      <Text style={styles.note}>Περιλαμβάνονται καταγεγραμμένες λειτουργίες που έχουν ολοκληρωθεί ή τερματιστεί. Οι ενδείξεις δεν αποτελούν από μόνες τους ανεξάρτητη απόδειξη ροής νερού.</Text>
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  content: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 44 },
  back: { alignSelf: 'flex-start', paddingVertical: 8, paddingRight: 12 },
  backText: { color: Colors.primary, fontSize: 13, fontWeight: '800' },
  heading: { marginTop: 8, marginBottom: 16, gap: 4 },
  title: { color: Colors.text, fontSize: 23, fontWeight: '900' },
  subtitle: { color: Colors.subtle, fontSize: 12 },
  filterSection: { backgroundColor: Colors.white, borderRadius: 12, padding: 12, marginBottom: 10, gap: 9 },
  filterTitle: { color: Colors.text, fontSize: 12, fontWeight: '800' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: { borderRadius: 18, borderWidth: 1, borderColor: '#e3e8e5', paddingHorizontal: 11, paddingVertical: 7, backgroundColor: Colors.white },
  chipSelected: { backgroundColor: '#e4f1e8', borderColor: Colors.primary },
  chipText: { color: Colors.subtle, fontSize: 11, fontWeight: '700' },
  chipTextSelected: { color: Colors.primary },
  dateRow: { flexDirection: 'row', gap: 9 },
  dateInput: { flex: 1, gap: 4 },
  dateLabel: { color: Colors.subtle, fontSize: 9, fontWeight: '700' },
  dateButton: { borderWidth: 1, borderColor: '#e3e8e5', borderRadius: 8, paddingHorizontal: 9, paddingVertical: 10 },
  dateButtonText: { color: Colors.text, fontSize: 11, fontWeight: '700' },
  center: { alignItems: 'center', justifyContent: 'center', paddingVertical: 34, gap: 10 },
  muted: { color: Colors.subtle, fontSize: 12 },
  card: { backgroundColor: Colors.white, borderRadius: 12, padding: 14 },
  error: { color: Colors.danger, fontSize: 13 },
  retry: { color: Colors.primary, fontWeight: '800', marginTop: 12 },
  note: { color: Colors.subtle, fontSize: 11, lineHeight: 16, marginTop: 14 },
});
