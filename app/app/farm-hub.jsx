import { useMemo } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Colors } from '../constants/colors';
import { useFarm } from '../context/FarmContext';
import { useAppData } from '../context/AppDataContext';

function OverviewMetric({ icon, value, label }) {
  return (
    <View style={styles.metric}>
      <View style={styles.metricIcon}><Feather name={icon} size={17} color={Colors.primary} /></View>
      <Text style={styles.metricValue}>{value}</Text>
      <Text style={styles.metricLabel}>{label}</Text>
    </View>
  );
}

function SectionLink({ icon, title, description, action, onPress, last = false }) {
  return (
    <Pressable onPress={onPress} style={[styles.linkRow, !last && styles.rowBorder]}>
      <View style={styles.linkIcon}><Feather name={icon} size={18} color={Colors.primary} /></View>
      <View style={styles.linkCopy}>
        <Text style={styles.linkTitle}>{title}</Text>
        <Text style={styles.muted}>{description}</Text>
      </View>
      <View style={styles.linkAction}>
        <Text style={styles.actionText}>{action}</Text>
        <Feather name="chevron-right" size={17} color={Colors.subtle} />
      </View>
    </Pressable>
  );
}

export default function FarmHubScreen() {
  const router = useRouter();
  const { activeFarm, loading: farmLoading } = useFarm();
  const { dashboard, loading: dataLoading, error } = useAppData();
  const fields = dashboard.farmId === activeFarm?.id ? dashboard.fields : [];
  const stations = dashboard.farmId === activeFarm?.id ? dashboard.stations : [];

  const totalArea = useMemo(
    () => fields.reduce((sum, field) => sum + (Number.isFinite(Number(field.area_stremma)) ? Number(field.area_stremma) : 0), 0),
    [fields]
  );
  const areaKnownCount = fields.filter(field => field.area_stremma != null && Number.isFinite(Number(field.area_stremma))).length;
  const cropGroups = useMemo(() => {
    const groups = new Map();
    for (const field of fields) {
      const crop = field.crop_type?.trim() || 'Χωρίς καταχωρισμένη καλλιέργεια';
      const current = groups.get(crop) ?? { name: crop, count: 0, area: 0, areaCount: 0 };
      current.count += 1;
      if (field.area_stremma != null && Number.isFinite(Number(field.area_stremma))) {
        current.area += Number(field.area_stremma);
        current.areaCount += 1;
      }
      groups.set(crop, current);
    }
    return [...groups.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'el'));
  }, [fields]);

  if (farmLoading || (dataLoading && !dashboard.farmId)) {
    return <SafeAreaView style={styles.safe}><View style={styles.center}><ActivityIndicator color={Colors.primary} /><Text style={styles.muted}>Φόρτωση εκμετάλλευσης…</Text></View></SafeAreaView>;
  }

  if (!activeFarm) {
    return <SafeAreaView style={styles.safe}><View style={styles.content}>
      <Pressable onPress={() => router.back()} style={styles.back}><Feather name="arrow-left" size={17} color={Colors.primary} /><Text style={styles.backText}>Πίσω</Text></Pressable>
      <Text style={styles.title}>Εκμετάλλευση</Text>
      <View style={styles.card}><Text style={styles.emptyTitle}>Δεν έχει επιλεγεί εκμετάλλευση</Text><Text style={styles.muted}>Επίλεξε ή δημιούργησε μία εκμετάλλευση για να δεις τη σύνοψή της.</Text><Pressable style={styles.primaryButton} onPress={() => router.push('/farms')}><Text style={styles.primaryButtonText}>Επιλογή εκμετάλλευσης</Text></Pressable></View>
    </View></SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable onPress={() => router.back()} style={styles.back}><Feather name="arrow-left" size={17} color={Colors.primary} /><Text style={styles.backText}>Λογαριασμός</Text></Pressable>
        <View style={styles.header}>
          <View style={styles.headerIcon}><Feather name="home" size={23} color={Colors.primary} /></View>
          <View style={styles.headerCopy}>
            <Text style={styles.eyebrow}>Η ΕΚΜΕΤΑΛΛΕΥΣΗ ΣΟΥ</Text>
            <Text style={styles.title}>{activeFarm.name}</Text>
            <Text style={styles.subtitle}>{[activeFarm.timezone, activeFarm.country_code].filter(Boolean).join(' · ')}</Text>
          </View>
          <Pressable onPress={() => router.push('/farms')} hitSlop={8} style={styles.switchButton}><Feather name="repeat" size={17} color={Colors.primary} /></Pressable>
        </View>

        {error ? <View style={styles.errorCard}><Feather name="alert-circle" size={17} color={Colors.danger} /><Text style={styles.errorText}>Δεν ήταν δυνατή η φόρτωση των στοιχείων της εκμετάλλευσης. {error}</Text></View> : null}

        <View style={styles.metricsCard}>
          <OverviewMetric icon="map" value={areaKnownCount ? `${totalArea.toLocaleString('el-GR', { maximumFractionDigits: 2 })} στρ.` : '—'} label="Συνολική έκταση" />
          <View style={styles.metricDivider} />
          <OverviewMetric icon="layers" value={String(fields.length)} label={fields.length === 1 ? 'Χωράφι' : 'Χωράφια'} />
          <View style={styles.metricDivider} />
          <OverviewMetric icon="droplet" value={String(stations.length)} label={stations.length === 1 ? 'Πομόνα' : 'Πομόνες'} />
        </View>
        {areaKnownCount > 0 && areaKnownCount < fields.length ? <Text style={styles.areaNote}>Η έκταση υπολογίζεται από τα {areaKnownCount} χωράφια με καταχωρισμένα στρέμματα.</Text> : null}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>ΚΑΛΛΙΕΡΓΕΙΕΣ</Text>
          <View style={styles.card}>
            {dataLoading && !fields.length ? <View style={styles.loadingInline}><ActivityIndicator color={Colors.primary} /><Text style={styles.muted}>Φόρτωση χωραφιών…</Text></View> : cropGroups.length ? cropGroups.map((crop, index) => (
              <View key={crop.name} style={[styles.cropRow, index < cropGroups.length - 1 && styles.rowBorder]}>
                <View style={styles.cropMark}><Feather name="feather" size={16} color={Colors.primary} /></View>
                <View style={styles.cropCopy}>
                  <Text style={styles.cropName}>{crop.name}</Text>
                  <Text style={styles.muted}>{crop.count} {crop.count === 1 ? 'χωράφι' : 'χωράφια'}</Text>
                </View>
                {crop.areaCount ? <Text style={styles.cropArea}>{crop.area.toLocaleString('el-GR', { maximumFractionDigits: 2 })} στρ.</Text> : null}
              </View>
            )) : <View style={styles.emptyState}><Text style={styles.emptyTitle}>Δεν έχουν καταχωριστεί χωράφια</Text><Text style={styles.muted}>Πρόσθεσε χωράφια και στοιχεία καλλιέργειας για να εμφανιστεί εδώ η εικόνα της παραγωγής σου.</Text></View>}
            <Pressable style={styles.bottomAction} onPress={() => router.push('/(tabs)/fields')}><Text style={styles.actionText}>Προβολή χωραφιών</Text><Feather name="arrow-right" size={16} color={Colors.primary} /></Pressable>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>ΟΡΓΑΝΩΣΗ ΕΚΜΕΤΑΛΛΕΥΣΗΣ</Text>
          <View style={styles.card}>
            <SectionLink icon="layers" title="Χωράφια & καλλιέργειες" description="Στοιχεία, ποικιλίες και συνδέσεις" action="Προβολή" onPress={() => router.push('/(tabs)/fields')} />
            <SectionLink icon="droplet" title="Πομόνες & δίκτυο" description="Εξοπλισμός και συνδεδεμένες βάνες" action="Προβολή" onPress={() => router.push('/(tabs)/network')} />
            <SectionLink icon="settings" title="Δομή εκμετάλλευσης" description="Προσθήκη και επεξεργασία στοιχείων" action="Διαχείριση" onPress={() => router.push('/farm-management')} />
            <SectionLink icon="users" title="Μέλη & δικαιώματα" description="Άτομα, ρόλοι και προσκλήσεις" action="Διαχείριση" onPress={() => router.push('/members')} last />
          </View>
        </View>
        <Pressable style={styles.switchFarmLink} onPress={() => router.push('/farms')}><Feather name="repeat" size={16} color={Colors.primary} /><Text style={styles.switchFarmText}>Αλλαγή εκμετάλλευσης</Text></Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 42 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 18 },
  backText: { color: Colors.primary, fontSize: 12, fontWeight: '700' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 20 },
  headerIcon: { width: 48, height: 48, borderRadius: 14, backgroundColor: Colors.primary + '12', alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1, gap: 3 },
  eyebrow: { color: Colors.subtle, fontSize: 9, fontWeight: '800', letterSpacing: 0.8 },
  title: { color: Colors.text, fontSize: 24, fontWeight: '800' },
  subtitle: { color: Colors.subtle, fontSize: 11 },
  switchButton: { width: 38, height: 38, borderRadius: 12, backgroundColor: Colors.white, alignItems: 'center', justifyContent: 'center' },
  metricsCard: { flexDirection: 'row', backgroundColor: Colors.white, borderRadius: 15, paddingVertical: 15, paddingHorizontal: 7, elevation: 1 },
  metric: { flex: 1, alignItems: 'center', gap: 4 },
  metricIcon: { width: 30, height: 30, borderRadius: 9, backgroundColor: Colors.primary + '10', alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  metricValue: { color: Colors.text, fontSize: 15, fontWeight: '800' },
  metricLabel: { color: Colors.subtle, fontSize: 9, fontWeight: '600', textAlign: 'center' },
  metricDivider: { width: 1, backgroundColor: Colors.background, marginVertical: 4 },
  areaNote: { color: Colors.subtle, fontSize: 10, lineHeight: 15, marginTop: 7, marginHorizontal: 3 },
  section: { marginTop: 23 },
  sectionTitle: { color: Colors.subtle, fontSize: 10, fontWeight: '800', letterSpacing: 0.8, marginLeft: 4, marginBottom: 8 },
  card: { backgroundColor: Colors.white, borderRadius: 14, paddingHorizontal: 14, elevation: 1 },
  cropRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  cropMark: { width: 34, height: 34, borderRadius: 10, backgroundColor: Colors.primary + '10', alignItems: 'center', justifyContent: 'center' },
  cropCopy: { flex: 1, gap: 2 },
  cropName: { color: Colors.text, fontSize: 13, fontWeight: '700' },
  cropArea: { color: Colors.text, fontSize: 11, fontWeight: '700' },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: Colors.background },
  bottomAction: { borderTopWidth: 1, borderTopColor: Colors.background, paddingVertical: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  loadingInline: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 16 },
  emptyState: { paddingVertical: 16, gap: 5 },
  emptyTitle: { color: Colors.text, fontSize: 13, fontWeight: '800' },
  muted: { color: Colors.subtle, fontSize: 11, lineHeight: 16 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 13 },
  linkIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center' },
  linkCopy: { flex: 1, gap: 3 },
  linkTitle: { color: Colors.text, fontSize: 12, fontWeight: '700' },
  linkAction: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  actionText: { color: Colors.primary, fontSize: 10, fontWeight: '800' },
  switchFarmLink: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, paddingVertical: 17 },
  switchFarmText: { color: Colors.primary, fontSize: 12, fontWeight: '800' },
  errorCard: { flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: '#fff2f1', borderRadius: 12, padding: 12, marginBottom: 14 },
  errorText: { flex: 1, color: Colors.danger, fontSize: 11, lineHeight: 16 },
  primaryButton: { backgroundColor: Colors.primary, borderRadius: 10, padding: 12, alignItems: 'center', marginTop: 14 },
  primaryButtonText: { color: Colors.white, fontSize: 12, fontWeight: '800' },
});
