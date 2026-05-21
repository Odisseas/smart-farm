import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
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
    <View style={styles.row}>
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
        <TouchableOpacity style={styles.editButton} onPress={() => onEdit(schedule)}>
          <Text style={styles.editButtonText}>Αλλαγή</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.deleteButton} onPress={() => onDelete(schedule.id)}>
          <Text style={styles.deleteButtonText}>Ακύρωση</Text>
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

function CollapsibleSection({ title, count, color, children }) {
  const [expanded, setExpanded] = useState(false);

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

const ScheduleSection = memo(function ScheduleSection({ upcomingSchedules, recentlyFinished, onEdit, onDelete }) {
  if (upcomingSchedules.length === 0 && recentlyFinished.length === 0) return null;

  return (
    <View style={styles.container}>
      {upcomingSchedules.length > 0 && (
        <CollapsibleSection
          title="Προγραμματισμένα"
          count={upcomingSchedules.length}
          color={Colors.info}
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

      {recentlyFinished.length > 0 && (
        <CollapsibleSection
          title="Πρόσφατα ποτίσματα"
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
    backgroundColor: Colors.teal + '10',
    padding: 14,
  },
  rowInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 25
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
    fontSize: 12,
    color: Colors.subtle,
    marginTop: 2,
  },
  rowActions: {
    marginTop: 15,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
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
    backgroundColor: Colors.danger,
    borderRadius: 8,
    paddingBlock: 6,
    paddingInline: 12
  },
  deleteButtonText: {
    fontSize: 14,
    color: Colors.white,
  },
});