import { View, Text, StyleSheet, Pressable } from 'react-native';
import { Colors } from '../../constants/colors';
import { Icons } from '../../constants/icons';
import TabIcon from '../TabIcon';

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
  onSchedule,
}) {
  // Case 1 — Different field irrigating from same station
  const differentFieldIrrigating = irrigating && activeEvent && activeEvent.field_id !== field.id;
  
  // Case 2 — This field is irrigating (handled by IrrigatingStatus, but relay card still shows)
  const thisFieldIrrigating = irrigating && activeEvent && activeEvent.field_id === field.id;

  // Case 3 — Imminent schedule (within 5 mins)
  const imminentSchedule = !irrigating && upcomingSchedules.length > 0;

  return (
    <View style={[
      styles.relayCard,
      differentFieldIrrigating && { borderLeftWidth: 8, borderLeftColor: Colors.info+'90' },
      imminentSchedule && { borderLeftWidth: 8, borderLeftColor: Colors.info+'90' },
      thisFieldIrrigating && { borderLeftWidth: 8, borderLeftColor: Colors.primary+'90' },
    ]}>
      <View style={styles.relayCardLeft}>
        <View style={[styles.statusIndicator, {
          backgroundColor: 
            differentFieldIrrigating ? Colors.info :
            thisFieldIrrigating ? Colors.primary :
            imminentSchedule ? Colors.info :
            cooldownSeconds > 0 ? Colors.warning : 
            Colors.offline
        }]} />
        <View style={{ flex: 1 }}>
          <Text style={styles.relayTitle}>Έλεγχος Ποτίσματος</Text>
          
          {differentFieldIrrigating ? (
            <>
              <Text style={styles.relaySubtitle}>Ο σταθμός ποτίζει αυτή τη στιγμή:</Text>
              <Pressable onPress={() => onNavigateToField(activeEvent.field_id)}>
                <Text style={[styles.relaySubtitle, { color: Colors.primary, fontWeight: '700', marginTop: 4 }]}>
                  → {stationFields.find(f => f.id === activeEvent.field_id)?.name ?? 'Άλλο χωράφι'}
                </Text>
              </Pressable>
            </>
          ) : imminentSchedule ? (
            <Text style={styles.relaySubtitle}>
              Έναρξη στις {new Date(upcomingSchedules[0].scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}
            </Text>
          ) : thisFieldIrrigating ? (
            <Text style={styles.relaySubtitle}>Σε εξέλιξη</Text>
          ) : cooldownSeconds > 0 ? (
            <Text style={styles.relaySubtitle}>Αναμονή {cooldownSeconds}δ για προστασία αντλίας</Text>
          ) : (
            <Text style={styles.relaySubtitle}>Πότισμα σταματημένο</Text>
          )}
        </View>
      </View>

      <View style={styles.relayActions}>
        {/* Schedule button — shows when irrigating (this field or different) */}
        {irrigating && onSchedule && (
          <Pressable
            style={({ pressed }) => [styles.scheduleButton, pressed && { opacity: 0.7 }]}
            onPress={onSchedule}
          >
            <Text style={styles.scheduleButtonText}><TabIcon icon={Icons.add} /></Text>
          </Pressable>
        )}

        {/* Cancel imminent schedule */}
        {imminentSchedule && (
          <Pressable
            style={({ pressed }) => [styles.relayActionButton, { backgroundColor: Colors.danger }, pressed && { opacity: 0.8 }]}
            onPress={() => onCancelSchedule(upcomingSchedules[0].id)}
          >
            <Text style={styles.relayActionButtonText}>Ακύρωση</Text>
          </Pressable>
        )}

        {/* Start button — only when nothing is happening */}
        {!irrigating && !imminentSchedule && (
          <Pressable
            style={({ pressed }) => [
              styles.relayActionButton,
              cooldownSeconds > 0 && styles.relayActionButtonDisabled,
              pressed && { opacity: 0.8 }
            ]}
            onPress={onStart}
            disabled={cooldownSeconds > 0}
          >
            <Text style={styles.relayActionButtonText}>
              {cooldownSeconds > 0 ? `${cooldownSeconds}δ` : 'Έναρξη'}
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  relayCard: {
    backgroundColor: Colors.white,
    borderRadius: 8,
    padding: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 1,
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
  relayActions: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  scheduleButton: {
    backgroundColor: Colors.background,
    borderRadius: 10,
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scheduleButtonText: {
    fontSize: 18,
  },
  relayActionButton: {
    backgroundColor: Colors.info,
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