import { SafeAreaView } from 'react-native-safe-area-context';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Switch, Alert } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Colors } from '../../constants/colors';

// Dummy data — will come from Supabase later
const DUMMY_FIELDS = {
  '1': {
    id: '1',
    name: 'North Cotton Field',
    crop: 'Cotton',
    seed: 'Gossypium hirsutum',
    irrigation_type: 'water_gun',
    area: 42,
    owner: 'Odysseas',
    rented: false,
    status: 'danger',
    statusMessage: 'Water pressure low!',
    lastSeen: '2 min ago',
    power: true,
    sensors: {
      temperature: 31,
      humidity: 58,
      windSpeed: 12,
      waterPressure: 0.8,
      soilMoisture: 38,
      rain: false,
      rainMm: 0,
      atmosphericPressure: 1013,
    },
    irrigationHistory: [
      { date: 'Today', start: '06:00', end: '08:30', duration: 150, trigger: 'manual' },
      { date: 'Yesterday', start: '05:45', end: '08:15', duration: 150, trigger: 'scheduled' },
      { date: 'May 12', start: '06:00', end: '09:00', duration: 180, trigger: 'scheduled' },
    ],
  },
  '2': {
    id: '2',
    name: 'Wheat Plot B',
    crop: 'Wheat',
    seed: 'Triticum aestivum',
    irrigation_type: 'drip',
    area: 28,
    owner: 'Odysseas',
    rented: true,
    status: 'warning',
    statusMessage: 'High wind speed',
    lastSeen: '3 min ago',
    power: true,
    sensors: {
      temperature: 29,
      humidity: 61,
      windSpeed: 28,
      waterPressure: 3.1,
      soilMoisture: 45,
      rain: false,
      rainMm: 0,
      atmosphericPressure: 1011,
    },
    irrigationHistory: [
      { date: 'Today', start: '05:30', end: '07:00', duration: 90, trigger: 'scheduled' },
      { date: 'Yesterday', start: '05:30', end: '07:00', duration: 90, trigger: 'scheduled' },
    ],
  },
  '3': {
    id: '3',
    name: 'South Olive Grove',
    crop: 'Olives',
    seed: 'Koroneiki',
    irrigation_type: 'drip',
    area: 65,
    owner: 'Odysseas',
    rented: false,
    status: 'ok',
    statusMessage: 'All systems normal',
    lastSeen: '4 min ago',
    power: true,
    sensors: {
      temperature: 28,
      humidity: 63,
      windSpeed: 8,
      waterPressure: 3.4,
      soilMoisture: 52,
      rain: false,
      rainMm: 0,
      atmosphericPressure: 1014,
    },
    irrigationHistory: [
      { date: 'Yesterday', start: '04:00', end: '06:00', duration: 120, trigger: 'scheduled' },
      { date: 'May 12', start: '04:00', end: '06:00', duration: 120, trigger: 'scheduled' },
    ],
  },
};

const STATUS_CONFIG = {
  ok: { color: Colors.success, icon: '✅', label: 'OK' },
  warning: { color: Colors.warning, icon: '⚠️', label: 'Warning' },
  danger: { color: Colors.danger, icon: '🚨', label: 'Alert' },
  offline: { color: Colors.offline, icon: '📵', label: 'Offline' },
};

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
        <Text style={styles.sensorValue}>{value}</Text>
        {unit && <Text style={styles.sensorUnit}>{unit}</Text>}
      </View>
    </View>
  );
}

function IrrigationRow({ event }) {
  const triggerColor = {
    manual: Colors.accent,
    scheduled: Colors.primary,
    auto: Colors.highlight,
  }[event.trigger] || Colors.subtle;

  return (
    <View style={styles.irrigationRow}>
      <View>
        <Text style={styles.irrigationDate}>{event.date}</Text>
        <Text style={styles.irrigationTime}>{event.start} → {event.end}</Text>
      </View>
      <View style={styles.irrigationRight}>
        <Text style={styles.irrigationDuration}>
          {Math.floor(event.duration / 60)}h {event.duration % 60}m
        </Text>
        <View style={[styles.triggerPill, { backgroundColor: triggerColor }]}>
          <Text style={styles.triggerPillText}>{event.trigger}</Text>
        </View>
      </View>
    </View>
  );
}

export default function FieldDetailScreen() {
  const { id } = useLocalSearchParams();
  const router = useRouter();
  const field = DUMMY_FIELDS[id];
  const [irrigating, setIrrigating] = useState(false);

  if (!field) {
    return (
      <View style={styles.notFound}>
        <Text style={styles.notFoundText}>Field not found</Text>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={styles.backLink}>← Go back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const config = STATUS_CONFIG[field.status];

  function handleRelayToggle(value) {
    const action = value ? 'start' : 'stop';
    Alert.alert(
      value ? 'Start Irrigation?' : 'Stop Irrigation?',
      value
        ? `This will start irrigation on ${field.name}.`
        : `This will stop irrigation on ${field.name}.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: value ? 'Start' : 'Stop',
          style: value ? 'default' : 'destructive',
          onPress: () => setIrrigating(value),
        },
      ]
    );
  }

  return (

  <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Text style={styles.backButtonText}>← Back</Text>
        </TouchableOpacity>
        <View style={[styles.statusBadge, { backgroundColor: config.color }]}>
          <Text style={styles.statusBadgeText}>{config.icon} {config.label}</Text>
        </View>
      </View>

      <Text style={styles.fieldName}>{field.name}</Text>
      <Text style={styles.cropType}>{field.crop} · {field.seed}</Text>

      {/* Status Message */}
      {field.status !== 'ok' && (
        <View style={[styles.alertBanner, { backgroundColor: config.color }]}>
          <Text style={styles.alertText}>{field.statusMessage}</Text>
        </View>
      )}

      {/* Relay Control */}
      <View style={styles.relayCard}>
        <View>
          <Text style={styles.relayTitle}>Irrigation Control</Text>
          <Text style={styles.relaySubtitle}>
            {irrigating ? '💧 Currently irrigating' : '⏸ Irrigation stopped'}
          </Text>
        </View>
        <Switch
          value={irrigating}
          onValueChange={handleRelayToggle}
          trackColor={{ false: Colors.offline, true: Colors.primary }}
          thumbColor={Colors.white}
        />
      </View>

      {/* Power Status */}
      <View style={[styles.powerBanner, {
        backgroundColor: field.power ? Colors.success : Colors.danger
      }]}>
        <Text style={styles.powerText}>
          ⚡ Grid Power: {field.power ? 'Online' : 'OFFLINE'}
        </Text>
        <Text style={styles.powerText}>🕐 Last seen: {field.lastSeen}</Text>
      </View>

      {/* Sensor Readings */}
      <Text style={styles.sectionTitle}>Live Sensor Readings</Text>
      <View style={styles.sensorGrid}>
        <SensorCard
          title="Temperature"
          value={field.sensors.temperature}
          unit="°C"
          status="ok"
        />
        <SensorCard
          title="Humidity"
          value={field.sensors.humidity}
          unit="%"
          status="ok"
        />
        <SensorCard
          title="Wind Speed"
          value={field.sensors.windSpeed}
          unit="km/h"
          status={field.sensors.windSpeed > 25 ? 'warning' : 'ok'}
        />
        <SensorCard
          title="Water Pressure"
          value={field.sensors.waterPressure}
          unit="bar"
          status={field.sensors.waterPressure < 1.5 ? 'danger' : 'ok'}
        />
        <SensorCard
          title="Soil Moisture"
          value={field.sensors.soilMoisture}
          unit="%"
          status={field.sensors.soilMoisture < 40 ? 'warning' : 'ok'}
        />
        <SensorCard
          title="Rain"
          value={field.sensors.rain ? `${field.sensors.rainMm}mm` : 'None'}
          status={field.sensors.rain ? 'warning' : 'ok'}
        />
        <SensorCard
          title="Atm. Pressure"
          value={field.sensors.atmosphericPressure}
          unit="hPa"
          status="ok"
        />
      </View>

      {/* Irrigation History */}
      <Text style={styles.sectionTitle}>Irrigation History</Text>
      <View style={styles.historyCard}>
        {field.irrigationHistory.map((event, index) => (
          <View key={index}>
            <IrrigationRow event={event} />
            {index < field.irrigationHistory.length - 1 && (
              <View style={styles.divider} />
            )}
          </View>
        ))}
      </View>

      {/* Field Info */}
      <Text style={styles.sectionTitle}>Field Information</Text>
      <View style={styles.infoCard}>
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>Area</Text>
          <Text style={styles.infoValue}>{field.area} στρ.</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>Owner</Text>
          <Text style={styles.infoValue}>{field.owner}</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>Rented</Text>
          <Text style={styles.infoValue}>{field.rented ? 'Yes' : 'No'}</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>Irrigation</Text>
          <Text style={styles.infoValue}>
            {field.irrigation_type === 'water_gun' ? '🔫 Water Gun' : '💧 Drip'}
          </Text>
        </View>
      </View>

      {/* Action Buttons */}
      <Text style={styles.sectionTitle}>Actions</Text>
      <TouchableOpacity style={styles.actionButton}>
        <Text style={styles.actionButtonText}>✏️ Edit Field Details</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[styles.actionButton, { backgroundColor: Colors.accent }]}>
        <Text style={styles.actionButtonText}>📋 Fertilization Log</Text>
      </TouchableOpacity>

    </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  content: {
    padding: 16,
    paddingBottom: 48,
  },
  notFound: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notFoundText: {
    fontSize: 18,
    color: Colors.text,
    marginBottom: 12,
  },
  backLink: {
    color: Colors.primary,
    fontSize: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    marginTop: 8,
  },
  backButton: {
    padding: 4,
  },
  backButtonText: {
    color: Colors.primary,
    fontSize: 16,
    fontWeight: '600',
  },
  statusBadge: {
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  statusBadgeText: {
    color: Colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
  fieldName: {
    fontSize: 26,
    fontWeight: 'bold',
    color: Colors.text,
    marginBottom: 4,
  },
  cropType: {
    fontSize: 14,
    color: Colors.subtle,
    marginBottom: 16,
  },
  alertBanner: {
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  alertText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 14,
  },
  relayCard: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 20,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  relayTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
    marginBottom: 4,
  },
  relaySubtitle: {
    fontSize: 13,
    color: Colors.subtle,
  },
  powerBanner: {
    borderRadius: 10,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  powerText: {
    color: Colors.white,
    fontWeight: '600',
    fontSize: 13,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.text,
    marginBottom: 12,
  },
  sensorGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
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
  historyCard: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 16,
    marginBottom: 24,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  irrigationRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
  },
  irrigationDate: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
  },
  irrigationTime: {
    fontSize: 12,
    color: Colors.subtle,
    marginTop: 2,
  },
  irrigationRight: {
    alignItems: 'flex-end',
    gap: 4,
  },
  irrigationDuration: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.text,
  },
  triggerPill: {
    borderRadius: 20,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  triggerPillText: {
    color: Colors.white,
    fontSize: 11,
    fontWeight: '600',
  },
  divider: {
    height: 1,
    backgroundColor: Colors.background,
  },
  infoCard: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 16,
    marginBottom: 24,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
  },
  infoLabel: {
    fontSize: 14,
    color: Colors.subtle,
  },
  infoValue: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
  },
  actionButton: {
    backgroundColor: Colors.primary,
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    marginBottom: 12,
  },
  actionButtonText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 15,
  },
});