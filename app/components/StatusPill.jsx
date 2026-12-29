import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../constants/colors';

export default function StatusPill({ label, tone = 'neutral', active = false, inverted = false }) {
  const color = tone === 'danger' ? Colors.danger
    : tone === 'warning' ? Colors.warning
      : tone === 'info' ? Colors.info
        : tone === 'good' ? Colors.success : Colors.subtle;

  return (
    <View style={[styles.container, { backgroundColor: inverted ? 'rgba(255,255,255,0.18)' : color + '18' }]}>
      {active
        ? <ActivityIndicator size={11} color={inverted ? Colors.white : Colors.accent} />
        : <View style={[styles.dot, { backgroundColor: inverted ? Colors.white : color }]} />}
      <Text style={[styles.label, { color: inverted ? Colors.white : color }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 15, paddingHorizontal: 10, paddingVertical: 5, alignSelf: 'flex-start' },
  dot: { width: 7, height: 7, borderRadius: 4 },
  label: { fontSize: 11, fontWeight: '700' },
});
