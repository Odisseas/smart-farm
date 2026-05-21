import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { memo } from 'react';
import { Colors } from '../../constants/colors';
import { Icons } from '../../constants/icons';
import TabIcon from '../TabIcon';

function IrrigationRow({ event, isLast }) {
  const triggerColor = {
    manual: Colors.teal,
    scheduled: Colors.info,
    auto: Colors.highlight,
  }[event.trigger] || Colors.subtle;

  const triggerLabel = {
    manual: 'Χειροκίνητο',
    scheduled: 'Πρόγραμμα',
    auto: 'Αυτόματο',
  }[event.trigger] || event.trigger;

  const duration = event.ended_at
    ? event.duration_minutes
      ? `${Math.floor(event.duration_minutes / 60)}ω ${Math.floor(event.duration_minutes % 60)}λ`
      : '—'
    : <ActivityIndicator size={'small'} color={Colors.info} />;

  const durationColor = event.ended_at ? Colors.info : Colors.primary;

  const startTime = new Date(event.started_at).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });

  return (
    <View style={[styles.irrigationRow, !isLast && styles.divider]}>
      <View>
        <Text style={styles.irrigationDate}>{startTime}</Text>
        {event.ended_at && (
          <View style={styles.irrigationTime}>
            <TabIcon icon={Icons.arrow_right} size={12} />
            <Text> Έως </Text>
            <Text>{new Date(event.ended_at).toLocaleString('el-GR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}</Text>
          </View>
        )}
      </View>
      <View style={styles.irrigationRight}>
        <View style={[styles.triggerPill, { backgroundColor: triggerColor + '35' }]}>
          <Text style={styles.triggerPillText}>{triggerLabel}</Text>
        </View>
        <Text style={[styles.irrigationDuration, { color: durationColor }]}>{duration}</Text>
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
    flexDirection: 'row',
    alignItems: 'center',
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
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  triggerPillText: {
    color: Colors.text,
    fontSize: 11,
    fontWeight: '600',
  },
  divider: {
    borderTopWidth: 2,
    borderTopColor: Colors.background,
  },
});