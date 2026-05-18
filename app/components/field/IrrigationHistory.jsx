import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { memo } from 'react';
import { Colors } from '../../constants/colors';

function IrrigationRow({ event, isLast }) {
  const triggerColor = {
    manual: Colors.accent,
    scheduled: Colors.primary,
    auto: Colors.highlight,
  }[event.trigger] || Colors.subtle;

  const triggerLabel = {
    manual: 'Χειροκίνητο',
    scheduled: 'Προγραμματισμένο',
    auto: 'Αυτόματο',
  }[event.trigger] || event.trigger;

  const duration = event.ended_at
    ? event.duration_minutes
      ? `${Math.floor(event.duration_minutes / 60)}ω ${Math.floor(event.duration_minutes % 60)}λ`
      : '—'
    : 'Σε εξέλιξη';

  const durationColor = event.ended_at ? Colors.info : Colors.primary;

  const startTime = new Date(event.started_at).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  return (
    <View style={[styles.irrigationRow, !isLast && styles.divider]}>
      <View>
        <Text style={styles.irrigationDate}>{startTime}</Text>
        {event.ended_at && (
          <Text style={styles.irrigationTime}>
            Έως {new Date(event.ended_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </Text>
        )}
      </View>
      <View style={styles.irrigationRight}>
        <Text style={[styles.irrigationDuration, { color: durationColor }]}>{duration}</Text>
        <View style={[styles.triggerPill, { backgroundColor: triggerColor }]}>
          <Text style={styles.triggerPillText}>{triggerLabel}</Text>
        </View>
      </View>
    </View>
  );
}

const IrrigationHistory = memo(function IrrigationHistory({ events }) {
  return (
    <View style={styles.historyCard}>
      {events.length === 0 ? (
        <Text style={styles.emptyText}>Δεν υπάρχουν ακόμη δεδομένα</Text>
      ) : (
        <>
          {events.slice(0, 5).map((event, index) => (
            <IrrigationRow
              key={event.id}
              event={event}
              isLast={index === Math.min(4, events.length - 1)}
            />
          ))}
          {events.length > 5 && (
            <TouchableOpacity style={styles.seeAllButton}>
              <Text style={styles.seeAllText}>
                Προβολή όλων ({events.length}) →
              </Text>
            </TouchableOpacity>
          )}
        </>
      )}
    </View>
  );
});

export default IrrigationHistory;

const styles = StyleSheet.create({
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
  emptyText: {
    fontSize: 14,
    color: Colors.subtle,
    textAlign: 'center',
    paddingVertical: 8,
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
  },
  seeAllButton: {
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: Colors.background,
    alignItems: 'center',
  },
  seeAllText: {
    color: Colors.primary,
    fontWeight: '600',
    fontSize: 14,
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
    borderTopWidth: 1,
    borderTopColor: Colors.background,
  },
});