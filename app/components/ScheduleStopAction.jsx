import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useAppAlert } from '../context/DialogContext';
import { Colors } from '../constants/colors';
import { supabase } from '../lib/supabase';

function makeIdempotencyKey() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, character => {
    const random = Math.floor(Math.random() * 16);
    return (character === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });
}

export default function ScheduleStopAction({ farmId, schedule, onComplete, compact = false, disabled = false }) {
  const appAlert = useAppAlert();
  const [canManage, setCanManage] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    if (!farmId) return () => { active = false; };
    supabase.rpc('has_farm_permission', {
      p_farm_id: farmId,
      p_permission: 'farm.irrigation.schedules.manage',
    }).then(({ data, error }) => {
      if (active && !error) setCanManage(Boolean(data));
    });
    return () => { active = false; };
  }, [farmId]);

  const paused = schedule?.status === 'paused';
  const deletable = ['pending', 'held'].includes(schedule?.status);
  if (!canManage || schedule?.source_kind === 'simulation' || (!paused && !deletable)) return null;

  const runAction = async keepRecord => {
    setBusy(true);
    try {
      const { error } = await supabase.rpc('delete_irrigation_schedule', {
        p_farm_id: farmId,
        p_schedule_id: schedule.id,
        p_keep_record: keepRecord,
        p_reason: paused ? 'Paused schedule stopped by user' : keepRecord
          ? 'Schedule stopped and archived by user'
          : 'Schedule permanently deleted by user',
        p_idempotency_key: makeIdempotencyKey(),
      });
      if (error) throw error;
      await onComplete?.(paused || keepRecord
        ? 'Το πρόγραμμα σταμάτησε και αρχειοθετήθηκε.'
        : 'Το πρόγραμμα διαγράφηκε οριστικά.');
    } catch (error) {
      appAlert('Δεν ήταν δυνατή η διακοπή', error.message || 'Ο διακομιστής απέρριψε το αίτημα.');
    } finally {
      setBusy(false);
    }
  };

  const confirmStop = () => {
    appAlert(
      paused ? 'Διακοπή προγράμματος' : 'Διακοπή προγραμματισμένου ποτίσματος',
      paused
        ? 'Το πρόγραμμα θα σταματήσει και θα διατηρηθεί στο ιστορικό.'
        : 'Τι θέλετε να γίνει με αυτό το πρόγραμμα;',
      [
        { text: 'Πίσω', style: 'cancel' },
        {
          text: 'Διακοπή και αρχειοθέτηση',
          onPress: () => runAction(true),
        },
        ...(!paused ? [{
          text: 'Διαγραφή οριστικά',
          style: 'destructive',
          onPress: () => runAction(false),
        }] : []),
      ],
    );
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Διακοπή προγράμματος"
      disabled={disabled || busy}
      onPress={confirmStop}
      style={({ pressed }) => [styles.action, compact && styles.compact, (disabled || busy) && styles.disabled, pressed && styles.pressed]}
    >
      <Text style={styles.label}>{busy ? 'Επεξεργασία…' : 'Διακοπή'}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  action: { paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8, backgroundColor: Colors.danger + '12', alignSelf: 'flex-start' },
  compact: { paddingVertical: 5, paddingHorizontal: 8 },
  label: { color: Colors.danger, fontSize: 12, fontWeight: '800' },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
});
