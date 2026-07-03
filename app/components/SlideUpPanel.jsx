import { View, Text, StyleSheet, TouchableOpacity, FlatList, Platform , Animated, TouchableWithoutFeedback, Modal, Image, ScrollView, Switch, Alert } from 'react-native';
import { useState, useRef, useEffect, useMemo } from 'react';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import WheelPicker from './WheelPicker';
import { Colors } from '../constants/colors';
import { setRelayState, getUpcomingSchedules, getAllUpcomingSchedules, cancelSchedule, getConflictingSchedules } from '../lib/api';
import { supabase } from '../lib/supabase';
import ConfirmDialog from './ConfirmDialog';

export default function SlideUpPanel({ visible, onClose, station, fields, currentFieldId, onComplete, editingSchedule, initialMode = 'now'  }) {
  const slideAnim = useRef(new Animated.Value(600)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const [selectedFieldId, setSelectedFieldId] = useState(currentFieldId ?? null);
  // const [mode, setMode] = useState('now');
  const [startDate, setStartDate] = useState(new Date());
  const [durationHours, setDurationHours] = useState(2);
  const [durationMins, setDurationMins] = useState(0);
  const [loading, setLoading] = useState(false);
  const [autoRestart, setAutoRestart] = useState(false);
  const [dialog, setDialog] = useState({ visible: false, title: '', message: '', options: [] });
  const [mode, setMode] = useState(initialMode);

  useEffect(() => {
    if (visible) setMode(initialMode);
  }, [visible, initialMode]);

  useEffect(() => {
    if (editingSchedule) {
      setMode('schedule');
      setSelectedFieldId(editingSchedule.field_id);
      setStartDate(new Date(editingSchedule.scheduled_at));
      setDurationHours(Math.floor(editingSchedule.duration_minutes / 60));
      setDurationMins(editingSchedule.duration_minutes % 60);
    }
  }, [editingSchedule]);

  useEffect(() => {
    if (visible) {
      Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: 0,
          duration: 300,
          useNativeDriver: true,
        }),
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 300,
          useNativeDriver: true,
        }),
      ]).start();
    } else {
      Animated.parallel([
        Animated.timing(slideAnim, {
          toValue: 600,
          duration: 250,
          useNativeDriver: true,
        }),
        Animated.timing(fadeAnim, {
          toValue: 0,
          duration: 250,
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [visible]);

  async function handleStartNow() {
    // console.log('handleStartNow called, mode:', mode);
    if (!selectedFieldId) return;
    setLoading(true);
    const success = await setRelayState(station.id, selectedFieldId, true, autoRestart);
    setLoading(false);
    if (success) {
      onClose();
      onComplete?.(true); // started now
    }
  }

async function handleSchedule() {
  if (!selectedFieldId) return;
  setLoading(true);

  const schedStart = startDate;
  const schedEnd = new Date(startDate.getTime() + ((durationHours * 60) + durationMins) * 60000);

  // Check for conflicts
  const conflicts = await getConflictingSchedules(
    station.id,
    schedStart.toISOString(),
    schedEnd.toISOString()
  );

  // Filter out the schedule being edited
  const realConflicts = editingSchedule
    ? conflicts.filter(c => c.id !== editingSchedule.id)
    : conflicts;

  if (realConflicts.length > 0) {
    // Check if overlap or just back-to-back
    const isOverlap = realConflicts.some(c => {
      const cStart = new Date(c.scheduled_at);
      const cEnd = new Date(cStart.getTime() + (c.duration_minutes ?? 0) * 60000);
      return cStart < schedEnd && cEnd > schedStart;
    });

    const conflict = realConflicts[0];
    const conflictField = conflict.fields?.name ?? 'άγνωστο χωράφι';
    const conflictStart = new Date(conflict.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
    const conflictEnd = new Date(new Date(conflict.scheduled_at).getTime() + conflict.duration_minutes * 60000)
      .toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

    setLoading(false);

    if (isOverlap) {
      // Full conflict — show options
      setDialog({
        visible: true,
        title: 'Σύγκρουση προγράμματος',
        message: `Υπάρχει ήδη πρόγραμμα για ${conflictField} (${conflictStart} → ${conflictEnd}) που συγκρούεται με το νέο σας πρόγραμμα.`,
        options: [
          {
            label: 'Συγχώνευση',
            recommended: true,
            onPress: () => handleMerge(conflict, schedEnd),
          },
          {
            label: '⏭ Μετάθεση',
            onPress: () => handlePostpone(conflict),
          },
          {
            label: 'Αντικατάσταση',
            style: 'destructive',
            onPress: () => saveSchedule(schedStart, schedEnd),
          },
          {
            label: 'Άκυρο',
            style: 'cancel',
          },
        ],
      });
    } else {
      // Back-to-back warning
      setDialog({
        visible: true,
        title: 'Συνεχόμενα προγράμματα',
        message: `Το νέο πρόγραμμα ξεκινά λίγο μετά το τέλος του προγράμματος για ${conflictField} (λήγει ${conflictEnd}). Είστε σίγουροι;`,
        options: [
          {
            label: 'Ναι, αποθήκευση',
            recommended: true,
            onPress: () => saveSchedule(schedStart, schedEnd),
          },
          {
            label: 'Άκυρο',
            style: 'cancel',
          },
        ],
      });
    }
    return;
  }

  // No conflicts — save directly
  await saveSchedule(schedStart, schedEnd);
}

async function handleMerge(existingSchedule, newEndTime) {
  setLoading(true);
  
  const existingEnd = new Date(
    new Date(existingSchedule.scheduled_at).getTime() + 
    existingSchedule.duration_minutes * 60000
  );
  
  // Extend to whichever ends later
  const mergedEnd = newEndTime > existingEnd ? newEndTime : existingEnd;
  const mergedDuration = Math.round(
    (mergedEnd - new Date(existingSchedule.scheduled_at)) / 60000
  );

  await supabase
    .from('irrigation_schedules')
    .update({ duration_minutes: mergedDuration })
    .eq('id', existingSchedule.id);

  setLoading(false);
  onClose();
  onComplete?.(false);
}

async function handlePostpone(existingSchedule) {
  setLoading(true);

  // Start new schedule right after existing one ends
  const postponedStart = new Date(
    new Date(existingSchedule.scheduled_at).getTime() + 
    existingSchedule.duration_minutes * 60000
  );
  const postponedEnd = new Date(
    postponedStart.getTime() + ((durationHours * 60) + durationMins) * 60000
  );

  await saveSchedule(postponedStart, postponedEnd);
}

async function saveSchedule(start, end) {
  setLoading(true);

  if (editingSchedule) {
    await supabase
      .from('irrigation_schedules')
      .update({ active: false })
      .eq('id', editingSchedule.id);
  }

  const duration = Math.round((end - start) / 60000);

  const { error } = await supabase
    .from('irrigation_schedules')
    .insert({
      field_id: selectedFieldId,
      station_id: station.id,
      scheduled_at: start.toISOString(),
      duration_minutes: duration,
      original_duration_minutes: duration,
      repeat: 'none',
      status: 'pending',
      active: true,
    });

  console.log('Schedule saved, error:', error);
  setLoading(false);

  if (!error) {
    onClose();
    onComplete?.(false);
  }
}

  function formatDateTime(date) {
    return date.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

function openStartPicker() {
  console.log('Opening date picker');
  DateTimePickerAndroid.open({
    value: startDate,
    mode: 'date',
    onChange: (e, date) => {
      console.log('Date picked:', e.type, date);
      if (date) {
        DateTimePickerAndroid.open({
          value: date,
          mode: 'time',
          is24Hour: true,
          onChange: (e2, time) => {
            console.log('Time picked:', e2.type, time);
            if (time) {
              const combined = new Date(date);
              combined.setHours(time.getHours());
              combined.setMinutes(time.getMinutes());
              combined.setSeconds(0);
              combined.setMilliseconds(0);
              setStartDate(combined);
              console.log('Final startDate:', combined.toISOString());
            }
          }
        });
      }
    }
  });
}

function openStopPicker() {
  DateTimePickerAndroid.open({
    value: new Date(),
    mode: 'date',
    minimumDate: new Date(), // can't pick past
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
              onSetStop(combined); // pass full datetime instead of minutes
            }
          }
        });
      }
    }
  });
}

  return (
    <Modal
      transparent
      visible={visible}
      animationType="none"
      onRequestClose={onClose}
    >
      {/* Backdrop */}
      <TouchableWithoutFeedback onPress={onClose}>
        <Animated.View style={[styles.backdrop, { opacity: fadeAnim }]} />
      </TouchableWithoutFeedback>

      {/* Panel */}
      <Animated.View style={[
        styles.panel,
        { transform: [{ translateY: slideAnim }] }
      ]}>
        {/* Handle */}
        <View style={styles.handle} />
        <ScrollView 
          showsVerticalScrollIndicator={false}
          bounces={false}
        >

        {/* Header */}
        <View style={styles.titleWrapper}>
            <View>
                <Text style={styles.title}>Πότισμα</Text>
                <Text style={styles.subtitle}>Πομόνα: {station?.name ?? 'Άγνωστο'}</Text>
            </View>
            <Image                
                source={require('../assets/images/icons/022-multiply.png')}
                style={{
                    width: 40,
                    height: 40,
                    opacity: 0.2,
                }}
            />
        </View>

        {/* Mode Toggle */}
        <View style={styles.modeRow}>
          <TouchableOpacity
            style={[styles.modeButton, mode === 'now' && styles.modeButtonActive]}
            onPress={() => setMode('now')}
          >
            <Text style={[styles.modeButtonText, mode === 'now' && styles.modeButtonTextActive]}>
              Άμεσα
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modeButton, mode === 'schedule' && styles.modeButtonActive]}
            onPress={() => {
              console.log('Switching to schedule mode');
              setMode('schedule')
            }}
          >
            <Text style={[styles.modeButtonText, mode === 'schedule' && styles.modeButtonTextActive]}>
              Προγραμματισμός
            </Text>
          </TouchableOpacity>
        </View>

        {/* Field Selection */}
        <Text style={styles.sectionLabel}>Ποιο χωράφι θα ποτιστεί;</Text>
        {fields.length === 0 || !fields ? (
            <Text>Το χωράφι δεν έχει συνδεθεί σε κάποια πομόνα</Text>
        ) : (
            fields.map(item => (
            <TouchableOpacity
                key={item.id}
                style={[styles.fieldRow, selectedFieldId === item.id && styles.fieldRowSelected]}
                onPress={() => setSelectedFieldId(item.id)}
            >
                <View style={[styles.fieldRadio, selectedFieldId === item.id && styles.fieldRadioSelected]} />
                <View>
                <Text style={styles.fieldName}>{item.name}</Text>
                <Text style={styles.fieldCrop}>{item.crop_type}</Text>
                </View>
            </TouchableOpacity>
            ))
        )}

        {/* Schedule Options */}
        {mode === 'schedule' && (
          <View style={styles.scheduleSection}>
           <TouchableOpacity
              style={styles.dateRow}
              onPress={openStartPicker}
            >
              <Text style={styles.dateLabel}>🕐 Έναρξη</Text>
              <Text style={styles.dateValue}>{formatDateTime(startDate)}</Text>
            </TouchableOpacity>

            {/* Duration selector */}
            <Text style={[styles.sectionLabel, {padding: 10}]}>Διάρκεια ποτίσματος</Text>
            <View 
              onStartShouldSetResponder={() => true}
              onTouchEnd={(e) => e.stopPropagation()}
            >
              <View style={styles.durationPickers}>
                <WheelPicker
                  width={120}
                  selectedValue={durationHours}
                  onValueChange={setDurationHours}
                  items={Array.from({ length: 24 }, (_, i) => ({ label: `${i} ώρες`, value: i }))}
                />
                <WheelPicker
                  width={120}
                  selectedValue={durationMins}
                  onValueChange={setDurationMins}
                  items={Array.from({ length: 60 }, (_, i) => ({ label: `${String(i).padStart(2, '0')} λεπτά`, value: i }))}
                />
              </View>
            </View>
          </View>
        )}

        {/* Automatic switch */}
        {mode === 'now' && (
        <View style={styles.autoRestartRow}>
          <View>
            <Text style={styles.autoRestartLabel}>🔄 Αυτόματη επανεκκίνηση</Text>
            <Text style={styles.autoRestartSub}>Συνέχεια αυτόματα μετά από διακοπή ρεύματος</Text>
          </View>
          <Switch
            value={autoRestart}
            onValueChange={setAutoRestart}
            trackColor={{ false: Colors.offline, true: Colors.primary }}
            thumbColor={Colors.white}
          />
        </View>
      )}
      </ScrollView>

        {/* Action Button */}
        { fields.length > 0 ? (
            <TouchableOpacity
              style={[styles.actionButton, !selectedFieldId && styles.actionButtonDisabled]}
              onPress={() => {
                console.log('Button pressed, mode:', mode, 'selectedFieldId:', selectedFieldId);
                if (mode === 'schedule') {
                  handleSchedule();
                } else {
                  handleStartNow();
                }
              }}
              disabled={!selectedFieldId || loading}
            >
              <Text style={styles.actionButtonText}>
                {loading ? 'Περιμένετε...' : 
                mode === 'schedule' 
                  ? startDate <= new Date() 
                    ? 'Άμεση Έναρξη' 
                    : 'Αποθήκευση Προγράμματος'
                  : 'Έναρξη Ποτίσματος'}
              </Text>
            </TouchableOpacity>
        ) : null }
      </Animated.View>
      <ConfirmDialog
        visible={dialog.visible}
        title={dialog.title}
        message={dialog.message}
        options={dialog.options}
        onClose={() => setDialog(d => ({ ...d, visible: false }))}
      />
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  panel: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: Colors.white,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    paddingBottom: 40,
    maxHeight: '85%', // ← never goes above 85% of screen
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
    elevation: 20,
  },
  handle: {
    width: 40,
    height: 4,
    backgroundColor: Colors.subtle,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 20,
    opacity: 0.4,
  },
  titleWrapper: {
    flexDirection: 'row',
    justifyContent: 'space-between'
  },
  title: {
    fontSize: 20,
    fontWeight: 'bold',
    color: Colors.text,
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 13,
    color: Colors.subtle,
    marginBottom: 20,
  },
  modeRow: {
    flexDirection: 'row',
    backgroundColor: Colors.background,
    borderRadius: 12,
    padding: 4,
    marginBottom: 20,
  },
  modeButton: {
    flex: 1,
    padding: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  modeButtonActive: {
    backgroundColor: Colors.white,
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
  },
  modeButtonText: {
    fontSize: 14,
    color: Colors.subtle,
    fontWeight: '600',
  },
  modeButtonTextActive: {
    color: Colors.primary,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.subtle,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 12,
  },
  fieldRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 12,
    marginBottom: 8,
    backgroundColor: Colors.background,
    gap: 12,
  },
  fieldRowSelected: {
    backgroundColor: Colors.card,
    borderWidth: 1.5,
    borderColor: Colors.primary,
  },
  fieldRadio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: Colors.subtle,
  },
  fieldRadioSelected: {
    borderColor: Colors.primary,
    backgroundColor: Colors.primary,
  },
  fieldName: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.text,
  },
  fieldCrop: {
    fontSize: 12,
    color: Colors.subtle,
    marginTop: 2,
  },
  scheduleSection: {
    marginTop: 16,
    backgroundColor: Colors.background,
    borderRadius: 12,
    overflow: 'hidden',
    marginBottom: 8,
  },
  durationPickers: {
    flexDirection: 'row',
    marginBottom: 12,
  },
  pickerColumn: {
    flex: 1,
  },
  picker: {
    flex: 1,
  },
  dateRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: Colors.white,
  },
  dateLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
  },
  dateValue: {
    fontSize: 14,
    color: Colors.primary,
    fontWeight: '600',
  },
  autoRestartRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: Colors.background,
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
  },
  autoRestartLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
  },
  autoRestartSub: {
    fontSize: 11,
    color: Colors.subtle,
    marginTop: 2,
  },
  actionButton: {
    backgroundColor: Colors.primary,
    borderRadius: 14,
    padding: 18,
    alignItems: 'center',
    marginTop: 20,
  },
  actionButtonDisabled: {
    opacity: 0.4,
  },
  actionButtonText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 16,
  },
});