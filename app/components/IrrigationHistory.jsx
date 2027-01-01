import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../constants/colors';

function dateTime(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return '—';
  return new Date(value).toLocaleString('el-GR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
}
function duration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const minutes = Math.floor(seconds / 60);
  return Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}ω ${minutes % 60}λ` : `${minutes}λ`;
}
function getStatus(item, now) {
  const simulated = item.source_kind === 'simulation';
  const expired = simulated && item.status === 'running' && Date.parse(item.planned_end_at) <= now;
  if (simulated) {
    if (expired || item.status === 'completed') return { label: 'Ολοκληρώθηκε', tone: 'info' };
    if (item.status === 'running') return { label: 'Ποτίζει', tone: 'good' };
    if (item.status === 'paused') return { label: 'Σε παύση', tone: 'warning' };
    return { label: 'Διακόπηκε', tone: 'neutral' };
  }
  if (item.status === 'completed') return item.end_received_at
    ? { label: 'Ολοκληρώθηκε', tone: 'info' }
    : { label: 'Χωρίς επιβεβαίωση λήξης', tone: 'warning' };
  if (item.status === 'interrupted') return item.end_received_at
    ? { label: 'Διακόπηκε', tone: 'warning' }
    : { label: 'Μη επιβεβαιωμένη διακοπή', tone: 'warning' };
  if (item.status === 'failed') return { label: 'Απέτυχε', tone: 'danger' };
  return item.start_received_at ? { label: 'Με στοιχείο έναρξης', tone: 'good' } : { label: 'Μη επιβεβαιωμένο', tone: 'warning' };
}
function MemberAttribution({ profile }) {
  if (!profile) return null;
  const name = profile.display_name || 'Μέλος εκμετάλλευσης';
  const initials = name.trim().split(/\\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'Μ';
  return <View style={styles.attribution}>
    {profile.avatar_url ? <Image source={{ uri: profile.avatar_url }} style={styles.avatar} />
      : <View style={styles.avatarFallback}><Text style={styles.avatarInitials}>{initials}</Text></View>}
    <Text style={styles.attributionText} numberOfLines={1}>{name}</Text>
  </View>;
}
function StatusPill({ label, tone }) {
  return <View style={[styles.pill, tone === 'good' && styles.good, tone === 'warning' && styles.warning, tone === 'danger' && styles.danger, tone === 'info' && styles.info]}>
    <Text style={[styles.pillText, tone === 'good' && styles.goodText, tone === 'warning' && styles.warningText, tone === 'danger' && styles.dangerText, tone === 'info' && styles.infoText]}>{label}</Text>
  </View>;
}
export default function IrrigationHistory({ items = [], context = 'field', onItemPress, now = Date.now(), emptyMessage = 'Δεν υπάρχουν καταγεγραμμένες λειτουργίες άρδευσης.' }) {
  if (!items.length) return <Text style={styles.empty}>{emptyMessage}</Text>;
  return <View style={styles.list}>
    {items.map((item, index) => {
      const status = getStatus(item, now);
      const simulated = item.source_kind === 'simulation';
      const hasDuration = simulated ? Number.isFinite(item.duration_seconds) : Boolean(item.started_at && item.ended_at);
      const seconds = simulated ? item.duration_seconds : hasDuration
        ? Math.max(0, (Date.parse(item.ended_at) - Date.parse(item.started_at)) / 1000)
        : item.requested_duration_seconds;
      const title = context === 'dashboard'
        ? item.station?.name ?? item.field?.name ?? 'Άρδευση'
        : context === 'station'
          ? item.field?.name ?? 'Χωράφι'
          : dateTime(item.started_at ?? item.created_at);
      const subtitle = context === 'dashboard'
        ? item.field?.name ?? dateTime(item.started_at)
        : context === 'station'
          ? dateTime(item.started_at)
          : item.ended_at ? `Έως ${dateTime(item.ended_at)}` : 'Δεν έχει καταγραφεί λήξη';
      return <Pressable key={`${item.source_kind ?? 'operation'}-${item.id}`} onPress={() => onItemPress?.(item)} style={({ pressed }) => [styles.row, index > 0 && styles.divider, pressed && styles.pressed]}>
        <View style={styles.copy}>
          <Text style={styles.title} numberOfLines={1}>{title}</Text>
          <Text style={styles.subtitle} numberOfLines={1}>{subtitle}</Text>
          {context !== 'dashboard' ? <Text style={styles.meta}>{hasDuration ? 'Διάρκεια' : 'Διάρκεια αιτήματος'}: {duration(seconds)}</Text> : null}
          {context === 'dashboard' ? <Text style={styles.meta}>{hasDuration ? 'Διάρκεια' : 'Διάρκεια αιτήματος'}: {duration(seconds)}</Text> : null}
          <MemberAttribution profile={item.initiator_profile} />
        </View>
        <View style={styles.trailing}><StatusPill label={status.label} tone={status.tone} /><Text style={styles.chevron}>›</Text></View>
      </Pressable>;
    })}
  </View>;
}
const styles = StyleSheet.create({
  list: { backgroundColor: Colors.white, borderRadius: 12, overflow: 'hidden' },
  row: { minHeight: 66, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 13, paddingVertical: 11 },
  divider: { borderTopWidth: 1, borderTopColor: Colors.background },
  copy: { flex: 1, gap: 3 },
  title: { color: Colors.text, fontSize: 13, fontWeight: '700' },
  subtitle: { color: Colors.subtle, fontSize: 11 },
  meta: { color: Colors.subtle, fontSize: 10 },
  attribution: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, maxWidth: '100%' },
  avatar: { width: 18, height: 18, borderRadius: 9, backgroundColor: Colors.background },
  avatarFallback: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#e5eee8', alignItems: 'center', justifyContent: 'center' },
  avatarInitials: { color: Colors.primary, fontSize: 8, fontWeight: '800' },
  attributionText: { color: Colors.subtle, fontSize: 10, flexShrink: 1 },
  trailing: { alignItems: 'flex-end', gap: 4, maxWidth: '46%' },
  pill: { borderRadius: 18, paddingHorizontal: 9, paddingVertical: 5, backgroundColor: Colors.background },
  pillText: { color: Colors.subtle, fontSize: 10, fontWeight: '800', textAlign: 'center' },
  good: { backgroundColor: '#e2f2e7' }, goodText: { color: Colors.primary },
  warning: { backgroundColor: '#fff1d6' }, warningText: { color: '#8a5a00' },
  danger: { backgroundColor: '#fbe5e7' }, dangerText: { color: Colors.danger },
  info: { backgroundColor: '#e5effb' }, infoText: { color: '#245b9e' },
  chevron: { color: Colors.subtle, fontSize: 18, lineHeight: 18 },
  empty: { color: Colors.subtle, fontSize: 12, lineHeight: 17 },
  pressed: { opacity: 0.72 },
});
