import { View, Text, StyleSheet, TouchableOpacity, Image } from 'react-native';
import { Colors } from '../../constants/colors';
import { Icons } from '../../constants/icons';
import { kmhToBeaufort } from '../../lib/api';

function TabIcon({ icon, size }) {
  return (
    <Image
      source={icon}
      style={{ width: size ?? 24, height: size ?? 24 }}
      resizeMode="contain"
    />
  );
}

const STATUS_CONFIG = {
  ok: { color: Colors.success, icon: <TabIcon icon={Icons.ok} size='30' /> },
  warning: { color: Colors.warning, icon: <TabIcon icon={Icons.attn} size='30' /> },
  danger: { color: Colors.danger, icon: <TabIcon icon={Icons.danger} size='30' /> },
  offline: { color: Colors.offline, icon: <TabIcon icon={Icons.offline} size='30' /> },
};

export default function FieldHeader({ field, status, statusMessage, reading, onBack, speed }) {
  const config = STATUS_CONFIG[status];

  return (
    <>
      {/* Back button */}
      <View style={styles.header}>
        <TouchableOpacity onPress={onBack} style={styles.backButton}>
          <TabIcon icon={Icons.back} />
          <Text style={styles.backButtonText}> Πίσω</Text>
        </TouchableOpacity>
      </View>

      {/* Field name + status */}
      <View style={styles.fieldNameHeader}>
        <View>
          <Text style={styles.fieldName}>{field.name}</Text>
          <Text style={styles.cropType}>{field.crop_type} · {field.seed_variety}</Text>
        </View>
        <View style={styles.statusBadge}>
          <Text style={styles.statusBadgeText}>{config.icon}</Text>
        </View>
      </View>

      {/* Alert banner */}
      {status !== 'ok' && (
        <View style={[styles.alertBanner, { backgroundColor: config.color+'30', borderColor: config.color }]}>
          <Text style={[styles.alertText, {color: config.color}]}>
            {statusMessage}
            {speed ? ` (${kmhToBeaufort(speed)} Bf)` : ''}
          </Text>
        </View>
      )}

      {/* Power banner */}
      <View style={[styles.powerBanner, { backgroundColor: reading?.power_status ? null : Colors.amber }]}>
        <View style={styles.powerTextContainer}>
            <TabIcon icon={Icons.network} size={16} />
            <Text style={[styles.powerText, {color: field?.pump_stations ? Colors.subtle : Colors.background}]}>{field.pump_stations?.name ?? 'Άγνωστο'}</Text>
        </View>
        <View style={styles.powerTextContainer}>
            <TabIcon icon={Icons.station} size={16} />
            <Text style={[styles.powerText, {color: Colors.subtle}]}>ΔΕΗ: <Text style={[styles.powerText, {color: reading?.power_status ? Colors.accent : Colors.background}]}>{reading?.power_status ? 'Online' : 'OFFLINE'}</Text></Text>
            <View style={[styles.statusIndicator, { backgroundColor: reading?.power_status ? Colors.success : Colors.danger }]} />
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    marginTop: 8,
  },
  backButton: {
    flexDirection: 'row',
    padding: 4,
  },
  backButtonText: {
    color: Colors.primary,
    fontSize: 16,
    fontWeight: '600',
  },
  fieldNameHeader: {
    flex: 1,
    gap: 10,
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    flexDirection: 'row',
    marginBottom: 4,
  },
  fieldName: {
    fontSize: 26,
    fontWeight: 'bold',
    color: Colors.text,
  },
  cropType: {
    fontSize: 14,
    color: Colors.subtle,
    marginBottom: 16,
  },
  statusBadge: {
    marginTop: 8,
    borderRadius: 10,
  },
  statusBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  alertBanner: {
    borderLeftWidth: 6,
    borderRadius: 6,
    padding: 12,
    marginBottom: 16,
  },
  alertText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 14,
  },
  powerBanner: {
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  powerTextContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5
  },
  powerText: {
    color: Colors.white,
    fontWeight: '600',
    fontSize: 13,
  },
  statusIndicator: {
    width: 6,
    height: 6,
    borderRadius: 3
  }
});