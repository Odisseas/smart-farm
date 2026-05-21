import { View, Text, StyleSheet } from 'react-native';
import { memo } from 'react';
import { Colors } from '../../constants/colors';
import { kmhToBeaufort, getBeaufortDescription } from '../../lib/api';

function SensorCard({ title, value, unit, status }) {
  const statusColor = {
    ok: Colors.success,
    warning: Colors.warning,
    danger: Colors.danger,
    offline: Colors.offline,
  }[status] || Colors.subtle;

  return (
    <View style={styles.sensorCard}>
      <View style={styles.sensorCardHeader}>
        <Text style={styles.sensorCardTitle}>{title}</Text>
        <View style={[styles.sensorDot, { backgroundColor: statusColor }]} />
      </View>
      <View style={styles.sensorValueRow}>
        <Text style={styles.sensorValue}>{value ?? '—'}</Text>
        {unit && <Text style={styles.sensorUnit}>{unit}</Text>}
      </View>
    </View>
  );
}

const SensorGrid = memo(function SensorGrid({ reading }) {
  const windSpeedKmh = reading?.wind_speed_kmh || 0;
  const windSpeedBf = kmhToBeaufort(windSpeedKmh);
  const windDescription = getBeaufortDescription(windSpeedBf);
  return (
    <View style={styles.sensorGrid}>
      <SensorCard title="Θερμοκρασία" value={reading?.temperature_c} unit="°C" status={reading ? 'ok' : 'offline'} />
      <SensorCard title="Υγρασία" value={reading?.humidity_pct} unit="%" status={reading ? 'ok' : 'offline'} />
      <SensorCard title="Αέρας" value={windSpeedBf} unit="Bf" status={windSpeedBf > 5 ? 'warning' : 'ok'} />
      <SensorCard
        title="Πίεση Πομόνας"
        value={reading?.water_pressure_bar}
        unit="bar"
        status={!reading ? 'offline' : reading.water_pressure_bar < 1.5 ? 'danger' : 'ok'}
      />
      <SensorCard
        title="Υγρασία Εδάφους"
        value={reading?.soil_moisture_pct}
        unit="%"
        status={!reading ? 'offline' : reading.soil_moisture_pct < 30 ? 'warning' : 'ok'}
      />
      <SensorCard
        title="Βροχή"
        value={reading?.rain_detected ? `${reading.rain_mm}mm` : '-'}
        status={reading?.rain_detected ? 'warning' : 'ok'}
      />
      <SensorCard title="Ατμ. Πίεση" value={reading?.pressure_hpa} unit="hPa" status={reading ? 'ok' : 'offline'} />
    </View>
  );
});

export default SensorGrid;

const styles = StyleSheet.create({
  sensorGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 15,
    marginBottom: 24,
  },
  sensorCard: {
    backgroundColor: Colors.white,
    borderRadius: 12,
    padding: 14,
    width: '47%',
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  sensorCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  sensorCardTitle: {
    fontSize: 12,
    color: Colors.subtle,
    fontWeight: '500',
  },
  sensorDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  sensorValueRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
  },
  sensorValue: {
    fontSize: 26,
    fontWeight: 'bold',
    color: Colors.text,
  },
  sensorUnit: {
    fontSize: 13,
    color: Colors.subtle,
  },
});