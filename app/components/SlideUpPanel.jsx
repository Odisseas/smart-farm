import { View, Text, StyleSheet, TouchableOpacity, FlatList, Platform , Animated, TouchableWithoutFeedback, Modal, Image } from 'react-native';
import { useState, useRef, useEffect, useMemo } from 'react';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Colors } from '../constants/colors';
import { setRelayState, getUpcomingSchedules, getAllUpcomingSchedules, cancelSchedule } from '../lib/api';
import { supabase } from '../lib/supabase';

export default function SlideUpPanel({ visible, onClose, station, fields, currentFieldId, onComplete }) {
  const slideAnim = useRef(new Animated.Value(600)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const [selectedFieldId, setSelectedFieldId] = useState(currentFieldId ?? null);
  const [mode, setMode] = useState('now');
  const [startDate, setStartDate] = useState(new Date());
  const [durationHours, setDurationHours] = useState(2);
  const [durationMins, setDurationMins] = useState(0);
  const [loading, setLoading] = useState(false);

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
    console.log('handleStartNow called, mode:', mode);
    if (!selectedFieldId) return;
    setLoading(true);
    const success = await setRelayState(station.id, selectedFieldId, true);
    setLoading(false);
    if (success) {
      onClose();
      onComplete?.(true); // started now
    }
  }

  async function handleSchedule() {
    console.log('handleSchedule called', selectedFieldId, startDate.toISOString());
    if (!selectedFieldId) return;
    setLoading(true);

    const now = new Date();
    const isPast = startDate <= new Date(Date.now() - 2 * 60 * 1000);
    console.log('isPast:', isPast, 'startDate:', startDate.toISOString(), 'now:', now.toISOString());

    if (isPast) {
      // Start immediately instead
      const success = await setRelayState(station.id, selectedFieldId, true);
      setLoading(false);
      if (success) {
        onClose();
        onComplete?.(true);
      }
      return;
    }

    // Future schedule — save normally
    const { error } = await supabase
      .from('irrigation_schedules')
      .insert({
        field_id: selectedFieldId,
        station_id: station.id,
        scheduled_at: startDate.toISOString(),
        duration_minutes: (durationHours * 60) + durationMins,
        repeat: 'none',
        active: true,
      });

    setLoading(false);
    if (!error) {
      onClose();
      onComplete?.(false);
    }

    console.log('Saving schedule:', {
      field_id: selectedFieldId,
      station_id: station?.id,
      scheduled_at: startDate.toISOString(),
      duration_minutes: (durationHours * 60) + durationMins,
    });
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
    value: stopDate,
    mode: 'date',
    onChange: (e, date) => {
      if (date) {
        DateTimePickerAndroid.open({
          value: date,
          mode: 'time',
          onChange: (e2, time) => {
            if (time) setStopDate(time);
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
            <Text style={styles.sectionLabel}>Διάρκεια ποτίσματος</Text>
            <View style={styles.durationRow}>
              <View style={styles.durationInput}>
                <TouchableOpacity onPress={() => setDurationHours(h => Math.max(0, h - 1))}>
                  <Text style={styles.durationArrow}>▼</Text>
                </TouchableOpacity>
                <Text style={styles.durationValue}>{durationHours}</Text>
                <TouchableOpacity onPress={() => setDurationHours(h => Math.min(24, h + 1))}>
                  <Text style={styles.durationArrow}>▲</Text>
                </TouchableOpacity>
                <Text style={styles.durationLabel}>ώρες</Text>
              </View>

              <View style={styles.durationInput}>
                <TouchableOpacity onPress={() => setDurationMins(m => m === 0 ? 45 : m - 15)}>
                  <Text style={styles.durationArrow}>▼</Text>
                </TouchableOpacity>
                <Text style={styles.durationValue}>{String(durationMins).padStart(2, '0')}</Text>
                <TouchableOpacity onPress={() => setDurationMins(m => m === 45 ? 0 : m + 15)}>
                  <Text style={styles.durationArrow}>▲</Text>
                </TouchableOpacity>
                <Text style={styles.durationLabel}>λεπτά</Text>
              </View>
            </View>
          </View>
        )}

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
                    ? '💧 Άμεση Έναρξη (παρελθοντική ώρα)' 
                    : '📅 Αποθήκευση Προγράμματος'
                  : '💧 Έναρξη Ποτίσματος'}
              </Text>
            </TouchableOpacity>
        ) : null }

      </Animated.View>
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
durationRow: {
  flexDirection: 'row',
  gap: 24,
  justifyContent: 'center',
  marginBottom: 16,
  backgroundColor: Colors.background,
  borderRadius: 12,
  padding: 16,
},
durationInput: {
  alignItems: 'center',
  gap: 8,
},
durationArrow: {
  fontSize: 18,
  color: Colors.primary,
  fontWeight: 'bold',
  padding: 4,
},
durationValue: {
  fontSize: 36,
  fontWeight: 'bold',
  color: Colors.text,
  minWidth: 50,
  textAlign: 'center',
},
durationLabel: {
  fontSize: 12,
  color: Colors.subtle,
  fontWeight: '500',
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