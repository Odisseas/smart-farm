import { Feather } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';

export const WIND_SECTORS = [
  { label: 'Β', color: '#d65a4a' }, { label: 'ΒΑ', color: '#df873d' },
  { label: 'Α', color: '#c4a735' }, { label: 'ΝΑ', color: '#4d9b70' },
  { label: 'Ν', color: '#328b9b' }, { label: 'ΝΔ', color: '#4778b8' },
  { label: 'Δ', color: '#7866ae' }, { label: 'ΒΔ', color: '#ad6394' },
];

export function isWindDirectionType(type) {
  return ['wind_direction', 'wind_direction_deg', 'wind_bearing'].includes(type);
}

export function getWindDirection(value) {
  const bearing = ((Number(value) % 360) + 360) % 360;
  const index = Math.floor((bearing + 22.5) / 45) % 8;
  return { bearing, ...WIND_SECTORS[index] };
}

export default function WindDirectionIndicator({ value, compact = false, size = 22 }) {
  if (value == null || !Number.isFinite(Number(value))) return null;
  const direction = getWindDirection(value);
  return (
    <View style={[styles.container, compact && styles.compact]} accessibilityRole="image" accessibilityLabel={`Άνεμος από ${direction.label}, προς ${WIND_SECTORS[(Math.round(direction.bearing / 45) + 4) % 8].label}`}>
      <Feather name="arrow-up" size={size} color={direction.color} style={{ transform: [{ rotate: `${(direction.bearing + 180) % 360}deg` }] }} />
      <Text style={[styles.label, { color: direction.color }, compact && styles.compactLabel]}>{direction.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  compact: { gap: 3 },
  label: { fontSize: 13, fontWeight: '800' },
  compactLabel: { fontSize: 11 },
});
