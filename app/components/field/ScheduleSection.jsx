import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Pressable } from 'react-native';
import { useState, memo } from 'react';
import { Colors } from '../../constants/colors';
import { Icons } from '../../constants/icons';
import TabIcon from '../../components/TabIcon';

function ScheduleRow({ schedule, onEdit, onDelete }) {
  const startDate = new Date(schedule.scheduled_at);
  const endDate = new Date(
    startDate.getTime() + schedule.duration_minutes * 60 * 1000
  );
  
  return (
    <Pressable style={styles.row} onPress={() => onEdit(schedule)}>
      <View style={styles.rowInfo}>
        <View style={[styles.rowTime, { padding: 0 }]}>
          <ActivityIndicator size={'small'} color={Colors.light + '95'} />
          <Text>{startDate.toLocaleString('el-GR', {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          })}</Text>
          <TabIcon icon={Icons.arrow_right} size={14} />
          <Text>{endDate.toLocaleString('el-GR', {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          })}</Text>
        </View>
        <Text style={styles.rowDuration}>
          {Math.floor(schedule.duration_minutes / 60)}ω {Math.floor(schedule.duration_minutes % 60)}λ
        </Text>
      </View>
      <View style={styles.rowActions}>
        <Pressable style={styles.deleteButton} onPress={() => onDelete(schedule.id)}>
          <Text style={styles.deleteButtonText}><TabIcon icon={Icons.cancel} size={35} /></Text>
        </Pressable>
      </View>
    </Pressable>
  );
}

function PausedRow({ schedule, onResume, onDelete }) {
  return (
    <View style={styles.row}>
      <View style={styles.rowInfo}>
        <Text style={styles.rowTime}>
          {schedule.fields?.name ?? '—'}
        </Text>
        <Text style={[styles.rowDuration, {marginLeft: 0}]}>
          Απομένουν: {Math.floor(schedule.remaining_minutes / 60)}ω {Math.floor(schedule.remaining_minutes % 60)}λ
        </Text>
        {schedule.paused_at && (
          <Text style={[styles.rowDuration, { color: Colors.hotpink, marginLeft:  0}]}>
            Παύση: {new Date(schedule.paused_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}
          </Text>
        )}
      </View>
      <View style={[styles.rowActions, {flexDirection: 'row', alignItems: 'center', gap: 5}]}>
        <TouchableOpacity
          style={[styles.editButton, { backgroundColor: Colors.primary + 'ff' }]}
          onPress={onResume}
        >
          <Text style={[styles.editButtonText, {color: Colors.white}]}>Συνέχεια</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.deleteButton}
          onPress={onDelete}
        >
          <TabIcon icon={Icons.cancel} size={40} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

function RecentRow({ event }) {
  return (
    <View style={styles.row}>
      <View style={styles.rowInfo}>
        <View style={styles.rowTime}>
          <TabIcon icon={Icons.ok} size={16} /> 
          <Text>{new Date(event.started_at).toLocaleString('el-GR', {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          })}</Text>
          <TabIcon icon={Icons.arrow_right} size={14} />
          <Text>{new Date(event.ended_at).toLocaleString('el-GR', {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          })}</Text>
        </View>
        <Text style={styles.rowDuration}>
          {Math.floor(event.duration_minutes / 60)}ω {Math.floor(event.duration_minutes % 60)}λ
        </Text>
      </View>
    </View>
  );
}

function CollapsibleSection({ title, count, color, children, defaultExpanded = false }) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  return (
    <View style={[styles.section, { backgroundColor: color + '20' }]}>
      <TouchableOpacity
        style={styles.sectionHeader}
        onPress={() => setExpanded(e => !e)}
      >
        <View style={styles.sectionHeaderLeft}>
          <View style={[styles.sectionDot, { backgroundColor: color + '90' }]} />
          <View style={[styles.countBadge, { backgroundColor: color }]}>
            <Text style={styles.countText}>{title} · {count}</Text>
          </View>
        </View>
        <Text style={styles.arrow}>{expanded ? <TabIcon icon={Icons.up} size={14}/> : <TabIcon icon={Icons.down} size={14}/>}</Text>
      </TouchableOpacity>

      {expanded && (
        <View style={styles.sectionContent}>
          {children}
        </View>
      )}
    </View>
  );
}

const ScheduleSection = memo(function ScheduleSection({ upcomingSchedules, recentlyFinished, pausedSchedules = [], onEdit, onDelete, onResume }) {
  if (upcomingSchedules.length === 0 && recentlyFinished.length === 0 && pausedSchedules.length === 0) return null;

  console.log('onResume prop:', typeof onResume);

  return (
    <View style={styles.container}>
      {/* Paused Schedules */}
      {pausedSchedules.length > 0 && (
        <CollapsibleSection
          title="Σε παύση"
          count={pausedSchedules.length}
          color={Colors.hotpink}
          defaultExpanded={true}
        >
          {pausedSchedules.map(sched => (
            <PausedRow
              key={sched.id}
              schedule={sched}
              onResume={() => onResume(sched.id)}
              onDelete={() => onDelete(sched.id)}
            />
          ))}
        </CollapsibleSection>
      )}

      {/* Upcoming */}
      {upcomingSchedules.length > 0 && (
        <CollapsibleSection
          title="Προγραμματισμένα"
          count={upcomingSchedules.length}
          color={Colors.purple}
        >
          {upcomingSchedules.map(sched => (
            <ScheduleRow
              key={sched.id}
              schedule={sched}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          ))}
        </CollapsibleSection>
      )}

      {/* Recently Finished */}
      {recentlyFinished.length > 0 && (
        <CollapsibleSection
          title="Πρόσφατα"
          count={recentlyFinished.length}
          color={Colors.success}
        >
          {recentlyFinished.map(evt => (
            <RecentRow key={evt.id} event={evt} />
          ))}
        </CollapsibleSection>
      )}
    </View>
  );
});

export default ScheduleSection;

const styles = StyleSheet.create({
  container: {
    marginBottom: 16,
    borderRadius: 12,
    overflow: 'hidden',
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 14,
  },
  sectionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.text,
  },
  countBadge: {
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 5
  },
  countText: {
    color: Colors.white,
    fontSize: 11,
    fontWeight: '700',
  },
  arrow: {
    fontSize: 11,
    color: Colors.subtle,
  },
  sectionContent: {
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'flex-start',
    gap: 4,
    backgroundColor: Colors.teal + '10',
    padding: 14,
  },
  rowInfo: {
    flex: 1,
    justifyContent: 'flex-start',
    flexWrap: 'wrap',
    gap: 5
  },
  rowTime: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 5,
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
  },
  rowDuration: {
    marginLeft: 28,
    fontSize: 12,
    color: Colors.subtle,
  },
  rowActions: {
  },
  editButton: {
    backgroundColor: Colors.info,
    borderRadius: 8,
    paddingBlock: 6,
    paddingInline: 12
  },
  editButtonText: {
    fontSize: 14,
  },
  deleteButton: {
  },
  deleteButtonText: {
    fontSize: 14,
    color: Colors.white,
  },
});