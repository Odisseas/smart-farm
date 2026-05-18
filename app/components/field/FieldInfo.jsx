import { View, Text, StyleSheet } from 'react-native';
import { memo } from 'react';
import { Colors } from '../../constants/colors';

const IRRIGATION_LABEL = {
  water_gun: '🔫 Water Gun',
  drip: '💧 Drip',
};

function InfoRow({ label, value, isLast }) {
  return (
    <View style={[styles.infoRow, !isLast && styles.divider]}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value ?? '—'}</Text>
    </View>
  );
}

const FieldInfo = memo(function FieldInfo({ field }) {
  return (
    <View style={styles.infoCard}>
      <InfoRow label="Μέγεθος" value={field.area_stremma ? `${field.area_stremma} στρ.` : null} />
      <InfoRow label="Ιδιοκτήτης" value={field.owner} />
      <InfoRow label="Ενοικίαση" value={field.rented ? 'Ναι' : 'Όχι'} />
      <InfoRow label="Ενοικιαστής" value={field.rented ? field.renter : '—'} />
      <InfoRow label="Πότισμα" value={IRRIGATION_LABEL[field.irrigation_type] ?? field.irrigation_type} />
      <InfoRow label="Πομόνα" value={field.pump_stations?.name} />
      <InfoRow label="Καλλιέργεια" value={field.crop_type} />
      <InfoRow label="Σπόρος" value={field.seed_variety} />
      <InfoRow label="Σχόλια" value={field.notes} isLast />
    </View>
  );
});

export default FieldInfo;

const styles = StyleSheet.create({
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
  divider: {
    borderBottomWidth: 1,
    borderBottomColor: Colors.background,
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
});