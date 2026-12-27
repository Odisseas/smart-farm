import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/auth';
import { useUserPreferences } from '../../context/UserPreferencesContext';
import { useAppData } from '../../context/AppDataContext';
import { getWeatherIcon } from '../../lib/weather';
import TabIcon from '../../components/TabIcon';
import { Icons } from '../../constants/icons';
// import * as Haptics from 'expo-haptics';

function getGreeting() {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Καλημέρα';
  if (hour >= 12 && hour < 18) return 'Καλησπέρα';
  if (hour >= 18 && hour < 22) return 'Καλό βράδυ';
  return 'Χαίρεται';
}

function WeatherStrip({ weather }) {
  if (!weather) return null;

  // console.log(weather.warnings);

  return (
    <View style={styles.weatherCard}>
      <View style={styles.weatherMain}>
        <Text style={styles.weatherIcon}><TabIcon icon={Icons[getWeatherIcon(weather.weatherCode)]} size={65}/></Text>
        <View>
          <Text style={styles.weatherTemp}>{weather.temperature}°C</Text>
          <Text style={styles.weatherSub}>
            💨 {weather.windSpeed} km/h · 💧 {weather.humidity}%
          </Text>
        </View>
        {weather.maxRainProbability > 30 && (
          <View style={styles.rainBadge}>
            <Text style={styles.rainBadgeText}>🌧️ {weather.maxRainProbability}%</Text>
          </View>
        )}
      </View>

      {weather.warnings.length > 0 && (
        <View style={styles.weatherWarnings}>
          {weather.warnings.map((w, i) => (
            <View
              key={i}
              style={[styles.weatherWarning, {
                // backgroundColor: w.severity === 'danger'
                //   ? `${Colors.danger}10`
                //   : `${Colors.warning}10`,
              }]}
            >
              <Text style={styles.weatherWarningPill}>{w.type === 'rain' ? 'Βροχή' : null}</Text>
              <Text style={styles.weatherWarningText}>{w.message}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function IrrigatingCard({ station, onPress }) {
  const startTime = station.activeEvent?.started_at
    ? new Date(station.activeEvent.started_at).toLocaleTimeString('el-GR', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,})
    : '—';

  const endTime = station.activeEvent?.stop_at
    ? new Date(station.activeEvent.stop_at).toLocaleTimeString('el-GR', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,})
    : null;

  return (
    <Pressable
      style={({ pressed }) => [styles.irrigatingCard, pressed && { opacity: 0.85 }]}
      onPress={() => {
        // Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
    >
      <View style={styles.irrigatingHeader}>
        <View style={styles.liveDot} />
        <Text style={styles.irrigatingStation}>{station.pump_stations?.name}</Text>
        <View>
        <View style={[styles.irrigatingTime, {flexDirection: 'row', alignItems: 'center', gap: 5}]}>
          <ActivityIndicator size={12}/>
          <Text style={{color: Colors.accent, fontWeight: '800'}}>Ποτίζει</Text>
        </View>
        </View>
      </View>
      <View style={styles.irrigatingField}>
        <TabIcon icon={Icons.downRight} size={14} />
        <Text style={{color: Colors.subtle}}>{station.pump_stations?.active_field?.name ?? '—'}</Text>
        <Text style={{fontSize: 10, color: Colors.light}}>{station.pump_stations?.active_field?.crop_type ?? '—'}</Text>
      </View>
      <View style={styles.irrigatingFooter}>
        <Text style={styles.irrigatingFooterText}>{startTime}</Text>
        <TabIcon icon={Icons.arrow_right} size={10} />
        <Text style={styles.irrigatingFooterText}>{endTime ? `${endTime}` : 'Χωρίς προγραμματισμένη λήξη'}</Text>
      </View>
    </Pressable>
  );
}

function PausedCard({ schedule, onPress }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.pausedCard, pressed && { opacity: 0.8 }]}
      onPress={onPress}
    >
      <View style={styles.pausedHeader}>
        <Text style={styles.pausedStation}>{schedule.pump_stations?.name}</Text>
        <View style={styles.pausedBadge}>
          <Text style={styles.pausedBadgeText}>Παύση</Text>
        </View>
      </View>
      <Text style={styles.pausedField}>
        {schedule.fields?.name} · {schedule.fields?.crop_type}
      </Text>
      <View style={styles.pausedFooter}>
        <Text style={styles.pausedRemaining}>
          Απομένουν: {Math.floor(schedule.remaining_minutes / 60)}ω {Math.floor(schedule.remaining_minutes % 60)}λ
        </Text>
        <Text style={styles.pausedTime}>
          Παύση: {new Date(schedule.paused_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}
        </Text>
      </View>
    </Pressable>
  );
}

function AlertCard({ message, severity, stationId, stationName }) {
  const router = useRouter();
  return (
    <Pressable
      style={[styles.alertCard, {backgroundColor: Colors[severity]+'10', flexDirection: 'row', alignItems: 'center', columnGap: 10, rowGap: 10, flexWrap: 'wrap', borderColor: Colors[severity]+'50'}]}
      onPress={() => {if (stationId) router.push(`/station/${stationId}`);}}>
      <TabIcon icon={Icons[severity]} size={14} />
      <Text style={{color: Colors.text, fontWeight: '900', flex: 1}}>{stationName}</Text>
      <View style={{color: Colors[severity], flexDirection: 'row', alignItems: 'center', gap: 5, paddingLeft: 20}}>
        <Text style={[styles.statusPills, {backgroundColor: Colors[severity]+'20', color: Colors[severity], fontSize: 10 }]}>{message}</Text>
      </View>
    </Pressable>
  );
}

function UpcomingRow({ schedule }) {
  const router = useRouter();
  return (
    <Pressable style={styles.upcomingRow} onPress={() => {if (schedule.field_id) router.push(`/field/${schedule.field_id}`);}}>
      <View style={styles.upcomingLeft}>
        <Text style={styles.upcomingStation}>{schedule.pump_stations?.name}</Text>
        <Text style={styles.upcomingField}>{schedule.fields?.name}</Text>
      </View>
      <View style={styles.upcomingRight}>
        <Text style={styles.upcomingTime}>
          {new Date(schedule.scheduled_at).toLocaleString('el-GR', {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          })}
        </Text>
        <View style={{flex: 1, flexDirection:'row',alignItems:'center',gap:5}}>
          <Text style={styles.upcomingDuration}>
            {Math.floor(schedule.duration_minutes / 60)}ω {schedule.duration_minutes % 60}λ
          </Text>
          <TabIcon icon={Icons.arrow_right} size={10} />
          <Text style={[styles.upcomingDuration, {fontWeight: '800', color: Colors.purple}]}>
            {new Date(schedule.end_at).toLocaleString('el-GR', {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
              hour12: false,
            })}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

function RecentRow({ event, onPress }) {
  return (
    <Pressable style={({ pressed }) => [styles.recentRow, pressed && { opacity: 0.7 }]} onPress={onPress}>
      <View style={styles.recentLeft}>
        <Text style={styles.recentStation}>{event.pump_stations?.name}</Text>
        <Text style={styles.recentField}>{event.fields?.name}</Text>
      </View>
      <View style={styles.recentRight}>
        <Text style={styles.recentTime}>
          {new Date(event.ended_at).toLocaleString('el-GR', {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          })}
        </Text>
        <Text style={styles.recentDuration}>
          {Math.floor(event.duration_minutes / 60)}ω {Math.floor(event.duration_minutes % 60)}λ
        </Text>
      </View>
    </Pressable>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { preferences } = useUserPreferences();
  const { 
    stations, irrigating, upcoming, paused, recent,
    alerts, unknownStations, systemStateKnown, error,
    weather, loading, lastUpdated, loadAll
  } = useAppData();

  const [refreshing, setRefreshing] = useState(false);
  const [userName, setUserName] = useState('');

  async function loadUserName() {
    if (!user?.id) return;
    const { data } = await supabase
      .from('profiles')
      .select('full_name')
      .eq('user_id', user.id)
      .maybeSingle();
    if (data?.full_name) setUserName(data.full_name.split(' ')[0]);
  }

  useEffect(() => {
    loadUserName();
  }, [user]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadAll();
    setRefreshing(false);
  }, [loadAll]);

  const hasAlerts = alerts.length > 0 || (weather?.warnings?.length > 0);
  const hasDangerAlerts = alerts.filter(a => a.severity === 'danger').length > 0;
  const hasWarningAlerts = alerts.filter(a => a.severity === 'warning').length > 0;
  const hasWeather = weather?.warnings?.length > 0;
  const allClear = systemStateKnown
    && irrigating.length === 0
    && paused.length === 0
    && unknownStations.length === 0
    && !hasAlerts;

  if (loading) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
        <View style={styles.loadingContainer}>
          <Text style={styles.loadingText}>Φόρτωση...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.primary} />
        }
      >
        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.greeting}>
              {getGreeting()}{userName ? `, ${userName}` : ''}! 👋
            </Text>
            <View style={styles.subtitle}>
              {allClear ? (
                <View style={styles.statusPills}>
                  <Text>Όλοι οι σταθμοί έχουν επιβεβαιωμένη ασφαλή κατάσταση</Text>
                </View>
              ) : null}
              {!systemStateKnown && stations.length > 0 ? (
                <View style={[styles.statusPills, { backgroundColor: Colors.warning + '20' }]}>
                  <Text style={{ color: Colors.warning, fontWeight: '800', fontSize: 12 }}>
                    Κατάσταση μη επιβεβαιωμένη
                  </Text>
                </View>
              ) : null}
              {stations.length === 0 ? (
                <View style={[styles.statusPills, { backgroundColor: Colors.subtle + '20' }]}>
                  <Text style={{ color: Colors.subtle, fontWeight: '800', fontSize: 12 }}>
                    Δεν έχουν προστεθεί σταθμοί
                  </Text>
                </View>
              ) : null}
              {irrigating.length > 0 ? <View style={[styles.statusPills, {backgroundColor: Colors.accent+'20'}]}><View style={styles.liveDot} /><Text style={{color: Colors.accent, fontWeight: '800', fontSize: 12}}>Ποτίζουν ({irrigating.length})</Text></View> : null }
              {hasDangerAlerts ? <View style={[styles.statusPills, {backgroundColor: Colors.danger+'20'}]}><View style={[styles.liveDot, {backgroundColor: Colors.danger, width: 6, height: 6}]} /><Text style={{color: Colors.danger, fontWeight: '800', fontSize: 12}}>Προβλήματα ({alerts.filter(a => a.severity === 'danger').length})</Text></View> : null }
              {hasWarningAlerts ? <View style={[styles.statusPills, {backgroundColor: Colors.warning+'20'}]}><View style={[styles.liveDot, {backgroundColor: Colors.warning, width: 6, height: 6}]} /><Text style={{color: Colors.warning, fontWeight: '800', fontSize: 12}}>Ειδοποιήσεις ({alerts.filter(a => a.severity === 'warning').length})</Text></View> : null }
              {hasWeather ? <View style={[styles.statusPills, {backgroundColor: Colors.info+'20'}]}><View style={[styles.liveDot, {backgroundColor: Colors.info, width: 6, height: 6}]} /><Text style={{color: Colors.info, fontWeight: '800', fontSize: 12}}>Προγνώσεις ({weather?.warnings?.length})</Text></View> : null }
              {paused.length > 0 ? <View style={[styles.statusPills, {backgroundColor: Colors.hotpink+'20'}]}><View style={[styles.liveDot, {backgroundColor: Colors.hotpink, width: 6, height: 6}]} /><Text style={{color: Colors.hotpink, fontWeight: '800', fontSize: 12}}>Σε παύση ({paused.length})</Text></View> : null }
            </View>            
            {lastUpdated && (
              <Text style={styles.lastUpdated}>
                Τελευταία Ενημέρωση: {lastUpdated.toLocaleTimeString('el-GR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hour12: false })}
              </Text>
            )}
          </View>
        </View>

        {/* Weather */}
        {preferences.weather_enabled && <WeatherStrip weather={weather} />}

        {error ? (
          <View style={styles.section}>
            <AlertCard
              message={`Δεν ήταν δυνατή η ανανέωση των δεδομένων: ${error}`}
              severity="danger"
              stationName="Σφάλμα ενημέρωσης"
            />
          </View>
        ) : null}

        {unknownStations.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Κατάσταση σταθμών προς επιβεβαίωση</Text>
            {unknownStations.map(station => (
              <AlertCard
                key={station.id}
                message={station.reasons.join(' ')}
                severity={station.severity ?? 'danger'}
                stationId={station.id}
                stationName={station.name}
              />
            ))}
          </View>
        )}

        {/* Alerts */}
        {alerts.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Ειδοποιήσεις / Προβλήματα</Text>
            {alerts.map((alert, i) => (
              <AlertCard key={i} {...alert} />
            ))}
          </View>
        )}

        {/* Currently Irrigating */}
        {irrigating.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Σε εξέλιξη</Text>
            {irrigating.map(station => (
              <IrrigatingCard
                key={station.id}
                station={station}
                onPress={() => {
                  const fieldId = station.field_id;
                  if (fieldId) router.push(`/field/${fieldId}`);
                }}
              />
            ))}
          </View>
        )}

        {/* Paused Schedules */}
        {paused.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Σε παύση</Text>
            {paused.map(schedule => (
              <PausedCard
                key={schedule.id}
                schedule={schedule}
                onPress={() => {
                  const fieldId = schedule.field_id;
                  if (fieldId) router.push(`/field/${fieldId}`);
                }}
              />
            ))}
          </View>
        )}

        {/* Upcoming Schedules */}
        {upcoming.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              Επόμενες {preferences.schedule_window_hours} ώρες
            </Text>
            <View style={styles.listCard}>
              {upcoming.map((sched, i) => (
                <View key={sched.id}>
                  <UpcomingRow schedule={sched} />
                  {i < upcoming.length - 1 && <View style={styles.divider} />}
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Recent Irrigations */}
        {recent.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Πρόσφατα ποτίσματα</Text>
            <View style={[styles.listCard], {backgroundColor: Colors.white, overflow: 'hidden', borderRadius: 15}}>
              {recent.map((evt, i) => (
                <View key={evt.id}>
                  <RecentRow
                    event={evt} 
                    onPress={() => evt.field_id && router.push(`/field/${evt.field_id}`)}
                  />
                  {i < recent.length - 1 && <View style={styles.divider} />}
                </View>
              ))}
            </View>
          </View>
        )}

        {/* All clear empty state */}
        {allClear && upcoming.length === 0 && recent.length === 0 && (
          <View style={styles.allClear}>
            <Text style={styles.allClearIcon}>🌱</Text>
            <Text style={styles.allClearText}>Όλα καλά!</Text>
            <Text style={styles.allClearSub}>Δεν υπάρχουν ενεργά ποτίσματα ή ειδοποιήσεις</Text>
          </View>
        )}

      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 32 },
  loadingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  loadingText: { fontSize: 16, color: Colors.subtle },
  header: { marginBottom: 16, marginTop: 8 },
  greeting: { fontSize: 24, fontWeight: 'bold', color: Colors.text },
  subtitle: { fontSize: 14, color: Colors.subtle, marginTop: 6, flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  statusPills: { fontWeight: '700', backgroundColor: Colors.accent+'95', borderRadius: 15, paddingBlock: 4, paddingInline: 12, flexDirection: 'row', alignItems: 'center', gap: 6 },
  lastUpdated: { fontSize: 11, color: Colors.subtle, marginTop: 6, marginLeft: 5 },

  // Weather
  weatherCard: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
    elevation: 1,
    shadowColor: Colors.pastelGreen,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.01,
  },
  weatherMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  weatherIcon: { fontSize: 36 },
  weatherTemp: { fontSize: 24, fontWeight: 'bold', color: Colors.text },
  weatherSub: { fontSize: 13, color: Colors.subtle, marginTop: 2 },
  rainBadge: {
    marginLeft: 'auto',
    backgroundColor: `${Colors.info}22`,
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  rainBadgeText: { color: Colors.info, fontWeight: '700', fontSize: 13 },
  weatherWarnings: { marginTop: 12, gap: 6 },
  weatherWarning: {
    flex: 1,
    alignItems: 'flex-start',
    borderRadius: 6,
    padding: 10,
  },
  weatherWarningText: { fontSize: 13, fontWeight: '500', color: Colors.text+'80' },
  weatherWarningPill: { fontSize: 10, fontWeight: '500', backgroundColor: Colors.info + '35', borderRadius: 12, paddingBlock: 3, paddingInline: 10, color: Colors.info, marginBottom: 5 },

  // Sections
  section: { marginBottom: 20 },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.text,
    marginBottom: 10,
  },

  // Alerts
  alertCard: {
    borderRadius: 6,
    padding: 12,
    marginBottom: 8,
    borderLeftWidth: 6
  },
  alertCardText: { fontSize: 14, fontWeight: '600' },

  // Irrigating
  irrigatingCard: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 16,
    marginBottom: 8,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.01,
    elevation: 1
  },
  irrigatingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: Colors.success,
    opacity: 0.8,
  },
  irrigatingStation: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
    flex: 1,
  },
  irrigatingTime: {
    backgroundColor: Colors.accent+'20',
    fontSize: 12,
    borderRadius: 12,
    paddingBlock: 4,
    paddingInline: 8,
    color: 'green',
  },
  irrigatingField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    fontSize: 14,
    color: Colors.light,
    marginBottom: 12,
    paddingInline: 4
  },
  irrigatingFooter: {
    flex: 1,
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
    borderTopWidth: 1,
    borderTopColor: Colors.accent+'20',
    paddingTop: 10,
  },
  irrigatingFooterText: {
    fontSize: 12,
    color: Colors.text+'5f',
    textAlign: 'right',
  },

  // List card
  listCard: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    overflow: 'hidden',
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.01,
    shadowRadius: 8,
    elevation: 1,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.background,
    marginHorizontal: 16,
  },

  // Upcoming
  upcomingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 14,
  },
  upcomingLeft: { flex: 1 },
  upcomingStation: { fontSize: 14, fontWeight: '600', color: Colors.text },
  upcomingField: { fontSize: 12, color: Colors.subtle, marginTop: 2 },
  upcomingRight: { alignItems: 'flex-end' },
  upcomingTime: { fontSize: 13, fontWeight: '600', borderRadius: 12, paddingInline: 8, paddingBlock: 2, backgroundColor: Colors.purple+'20', color: Colors.purple },
  upcomingDuration: { fontSize: 11, color: Colors.subtle, marginTop: 2 },

  // Recent
  recentRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 14,
  },
  recentLeft: { flex: 1 },
  recentStation: { fontSize: 14, fontWeight: '600', color: Colors.text },
  recentField: { fontSize: 12, color: Colors.subtle, marginTop: 2 },
  recentRight: { alignItems: 'flex-end' },
  recentTime: { fontSize: 13, fontWeight: '600',  borderRadius: 12, paddingInline: 8, paddingBlock: 2, backgroundColor: Colors.subtle+'15', color: Colors.subtle },
  recentDuration: { fontSize: 11, color: Colors.accent, marginTop: 2 },

  // Paused
  pausedCard: {
    backgroundColor: Colors.white,
    borderRadius: 10,
    padding: 16,
    marginBottom: 8,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.01,
    shadowRadius: 8,
    elevation: 1
  },
  pausedHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  pausedStation: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.text,
  },
  pausedBadge: {
    backgroundColor: Colors.hotpink + '22',
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pausedBadgeText: {
    color: Colors.hotpink,
    fontSize: 12,
    fontWeight: '700',
  },
  pausedField: {
    fontSize: 13,
    color: Colors.subtle,
    marginBottom: 10,
  },
  pausedFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: Colors.background,
    paddingTop: 10,
  },
  pausedRemaining: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.hotpink,
  },
  pausedTime: {
    fontSize: 12,
    color: Colors.subtle,
  },

  // All clear
  allClear: {
    alignItems: 'center',
    paddingVertical: 48,
  },
  allClearIcon: { fontSize: 64, marginBottom: 16 },
  allClearText: { fontSize: 22, fontWeight: 'bold', color: Colors.text, marginBottom: 8 },
  allClearSub: { fontSize: 14, color: Colors.subtle, textAlign: 'center' },
});