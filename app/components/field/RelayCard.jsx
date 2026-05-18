import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Colors } from '../../constants/colors';

export default function RelayCard({
  irrigating,
  activeEvent,
  field,
  stationFields,
  upcomingSchedules,
  cooldownSeconds,
  onStart,
  onStop,
  onCancelSchedule,
  onNavigateToField,
}) {
  if (irrigating && activeEvent) {
    if (activeEvent.field_id === field.id) return null; // handled by IrrigatingStatus

    // Different field irrigating
    return (
      <View style={styles.relayCard}>
        <View style={styles.relayCardLeft}>
          <View style={[styles.statusIndicator, { backgroundColor: Colors.info }]} />
          <View>
            <Text style={styles.relayTitle}>Σταθμός σε χρήση</Text>
            <Text style={styles.relaySubtitle}>Αυτή τη στιγμή ποτίζει:</Text>
            <TouchableOpacity onPress={() => onNavigateToField(activeEvent.field_id)}>
              <Text style={[styles.relaySubtitle, { color: Colors.primary, fontWeight: '700', marginTop: 4 }]}>
                → {stationFields.find(f => f.id === activeEvent.field_id)?.name ?? 'Άλλο χωράφι'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    );
  }

  if (upcomingSchedules.length > 0) {
    const sched = upcomingSchedules[0];
    return (
      <View style={[styles.relayCard, { borderLeftWidth: 4, borderLeftColor: Colors.info }]}>
        <View style={styles.relayCardLeft}>
          <View style={[styles.statusIndicator, { backgroundColor: Colors.info }]} />
          <View style={{ flex: 1 }}>
            <Text style={styles.relayTitle}>⏳ Πρόγραμμα σε αναμονή</Text>
            <Text style={styles.relaySubtitle}>
              Έναρξη στις {new Date(sched.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </Text>
          </View>
        </View>
        <TouchableOpacity
          style={[styles.relayActionButton, { backgroundColor: Colors.danger }]}
          onPress={() => onCancelSchedule(sched.id)}
        >
          <Text style={styles.relayActionButtonText}>Ακύρωση</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.relayCard}>
      <View style={styles.relayCardLeft}>
        <View style={[styles.statusIndicator, { backgroundColor: cooldownSeconds > 0 ? Colors.warning : Colors.offline }]} />
        <View>
          <Text style={styles.relayTitle}>Έλεγχος Ποτίσματος</Text>
          <Text style={styles.relaySubtitle}>
            {cooldownSeconds > 0
              ? `⏱ Αναμονή ${cooldownSeconds}δ για προστασία αντλίας`
              : 'Πότισμα σταματημένο'}
          </Text>
        </View>
      </View>
      <TouchableOpacity
        style={[styles.relayActionButton, cooldownSeconds > 0 && styles.relayActionButtonDisabled]}
        onPress={onStart}
        disabled={cooldownSeconds > 0}
      >
        <Text style={styles.relayActionButtonText}>
          {cooldownSeconds > 0 ? `${cooldownSeconds}δ` : 'Έναρξη'}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  relayCard: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  relayCardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  statusIndicator: {
    width: 10,
    height: 10,
    borderRadius: 5,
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
  relayActionButton: {
    backgroundColor: Colors.primary,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  relayActionButtonDisabled: {
    backgroundColor: Colors.offline,
  },
  relayActionButtonText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 14,
  },
});