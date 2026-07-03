import { View, Text, StyleSheet, TouchableOpacity, Pressable } from 'react-native';
import { useState, useEffect, memo } from 'react';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Colors } from '../../constants/colors';

const IrrigationStatus = memo(function IrrigatingStatus({ event, onStopNow, onSetStop, cooldownSeconds, upcomingSchedules = [], recentlyFinished = [],
  onEditSchedule, onDeleteSchedule }) {
  const [elapsed, setElapsed] = useState('');
  const [progress, setProgress] = useState(0);
  const [showUpcoming, setShowUpcoming] = useState(false);
  const [showRecent, setShowRecent] = useState(false);

  useEffect(() => {
    function update() {
      if (!event?.started_at) return;
      const start = new Date(event.started_at);
      const now = new Date();
      const elapsedMs = now - start;
      const elapsedMins = Math.floor(elapsedMs / 60000);
      const hours = Math.floor(elapsedMins / 60);
      const mins = elapsedMins % 60;
      setElapsed(`${hours}ω ${String(mins).padStart(2, '0')}λ`);

      if (event.stop_at) {
        const stop = new Date(event.stop_at);
        const totalMs = event.original_duration_minutes 
          ? event.original_duration_minutes * 60000  // ← use original
          : stop - start;
        const pct = Math.min(100, Math.round((elapsedMs / totalMs) * 100));
        setProgress(pct);
      }
    }

    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [event]);

  const startTime = event?.started_at
  ? new Date(event.started_at).toLocaleString('el-GR', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  : '—';

  const stopTime = event?.stop_at
  ? new Date(event.stop_at).toLocaleString('el-GR', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  : null;

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Πότισμα σε εξέλιξη</Text>
        <TouchableOpacity
          style={[styles.stopButton, cooldownSeconds > 0 && { backgroundColor: Colors.offline }]}
          onPress={cooldownSeconds > 0 ? null : onStopNow}
          disabled={cooldownSeconds > 0}
        >
          <Text style={styles.stopButtonText}>
            {cooldownSeconds > 0 ? `⏱ ${cooldownSeconds}δ` : 'Κλείσιμο'}
          </Text>
        </TouchableOpacity>
      </View>

      {cooldownSeconds > 0 && (
        <Text style={styles.cooldownText}>
          ⏱ Αναμονή {cooldownSeconds}δ για προστασία αντλίας
        </Text>
      )}

      <View style={styles.timeRow}>
        <View style={styles.timeItem}>
          <Text style={styles.timeLabel}>Έναρξη</Text>
          <Text style={styles.timeValue}>{startTime}</Text>
        </View>
        <View style={styles.timeItem}>
          <Text style={styles.timeLabel}>Ποτίζει</Text>
          <Text style={styles.timeValue}>{elapsed}</Text>
        </View>
        {stopTime && (
          <Pressable 
            style={[styles.timeItem, {backgroundColor: Colors.white+'30', padding: 5, borderRadius: 6}]}
            onPress={() => {
            DateTimePickerAndroid.open({
                value: new Date(),
                mode: 'date',
                minimumDate: new Date(),
                onChange: (e, date) => {
                if (date) {
                    DateTimePickerAndroid.open({
                    value: date,
                    mode: 'time',
                    is24Hour: true,
                    onChange: (e2, time) => {
                        if (time) {
                        const combined = new Date(date);
                        combined.setHours(time.getHours());
                        combined.setMinutes(time.getMinutes());
                        combined.setSeconds(0);
                        onSetStop(combined);
                        }
                    }
                    });
                }
                }
            });
            }}>
            <Text style={styles.timeLabel}>Λήξη</Text>
            <Text style={styles.timeValue}>{stopTime}</Text>
          </Pressable>
        )}
      </View>

      {event?.stop_at && (
        <View style={styles.progressContainer}>
          <View style={styles.progressBar}>
            <View style={[styles.progressFill, { width: `${progress}%` }]} />
          </View>
          <Text style={styles.progressText}>{progress}%</Text>
        </View>
      )}

      {!event?.stop_at && (
        <TouchableOpacity
            style={styles.setStopButton}
            onPress={() => {
            DateTimePickerAndroid.open({
                value: new Date(),
                mode: 'date',
                minimumDate: new Date(),
                onChange: (e, date) => {
                if (date) {
                    DateTimePickerAndroid.open({
                    value: date,
                    mode: 'time',
                    is24Hour: true,
                    onChange: (e2, time) => {
                        if (time) {
                        const combined = new Date(date);
                        combined.setHours(time.getHours());
                        combined.setMinutes(time.getMinutes());
                        combined.setSeconds(0);
                        onSetStop(combined);
                        }
                    }
                    });
                }
                }
            });
            }}
        >
            <Text style={styles.setStopButtonText}>⏰ Ορισμός ώρας διακοπής</Text>
        </TouchableOpacity>
        )}
    </View>
  );
});

export default IrrigationStatus;

const styles = StyleSheet.create({
  container: {
    backgroundColor: Colors.primary,
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 15,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.white,
  },
  cooldownText: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.8)',
    marginBottom: 12,
  },
  scheduleSection: {
    marginTop: 12,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: 10,
    overflow: 'hidden',
  },
  sectionToggle: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
  },
  sectionToggleText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 13,
  },
  sectionToggleArrow: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 12,
  },
  scheduleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  scheduleInfo: {
    flex: 1,
  },
  scheduleTime: {
    color: Colors.white,
    fontSize: 13,
    fontWeight: '600',
  },
  scheduleDuration: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 11,
    marginTop: 2,
  },
  scheduleActions: {
    flexDirection: 'row',
    gap: 8,
  },
  scheduleActionButton: {
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderRadius: 6,
    padding: 6,
  },
  scheduleActionText: {
    fontSize: 14,
  },
  stopButton: {
    backgroundColor: Colors.danger,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  stopButtonText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 13,
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    marginBottom: 12,
  },
  timeItem: { alignItems: 'center' },
  timeLabel: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.7)',
    marginBottom: 4,
  },
  timeValue: {
    fontSize: 14,
    fontWeight: '700',
    color: Colors.white,
  },
  progressContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  progressBar: {
    flex: 1,
    height: 8,
    backgroundColor: 'rgba(255,255,255,0.3)',
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: Colors.white,
    borderRadius: 4,
  },
  progressText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.white,
    minWidth: 35,
    textAlign: 'right',
  },
  stopSchedule: {
    marginTop: 8,
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderRadius: 10,
    padding: 12,
  },
  stopScheduleLabel: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.8)',
    marginBottom: 12,
    fontWeight: '600',
  },
  durationRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 32,
    marginBottom: 12,
  },
  durationInput: {
    alignItems: 'center',
    gap: 4,
  },
  arrow: {
    fontSize: 16,
    color: Colors.white,
    padding: 4,
  },
  durationValue: {
    fontSize: 32,
    fontWeight: 'bold',
    color: Colors.white,
    minWidth: 50,
    textAlign: 'center',
  },
  durationLabel: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.7)',
  },
  setStopButton: {
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
  },
  setStopButtonText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 14,
  },
});