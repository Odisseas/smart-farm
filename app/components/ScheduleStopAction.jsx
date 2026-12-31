import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useAppAlert } from '../context/DialogContext';
import { Colors } from '../constants/colors';
import { supabase } from '../lib/supabase';

function makeIdempotencyKey() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, character => {
    const random = Math.floor(Math.random() * 16);
    return (character === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });
}

export default function ScheduleStopAction({ farmId, schedule, onComplete, compact = false, disabled = false, menuItem = false }) {
  const appAlert = useAppAlert();
  const [canManage, setCanManage] = useState(false);
  const [permissionChecked, setPermissionChecked] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    if (!farmId) return () => { active = false; };
    supabase.rpc('has_farm_permission', {
      p_farm_id: farmId,
      p_permission: 'farm.irrigation.schedules.manage',
    }).then(({ data, error }) => {
      if (active) {
        setCanManage(!error && Boolean(data));
        setPermissionChecked(true);
      }
    });
    return () => { active = false; };
  }, [farmId]);

  const paused = schedule?.status === 'paused';
  const deletable = ['pending', 'held'].includes(schedule?.status);
  if ((permissionChecked && !canManage) || schedule?.source_kind === 'simulation' || (!paused && !deletable)) return null;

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
      disabled={disabled || busy || !permissionChecked}
      onPress={confirmStop}
      style={({ pressed }) => [
        menuItem ? styles.menuAction : styles.action,
        compact && styles.compact,
        (disabled || busy || !permissionChecked) && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      {menuItem ? (
        <>
          <View style={styles.menuIcon}><Feather name="archive" size={17} color={Colors.danger} /></View>
          <View style={styles.menuCopy}>
            <Text style={styles.menuTitle}>{busy ? 'Επεξεργασία…' : 'Διακοπή προγράμματος'}</Text>
            <Text style={styles.menuDescription}>{paused ? "Διακοπή και αρχειοθέτηση του προγράμματος." : "Διακοπή, αρχειοθέτηση ή οριστική διαγραφή."}</Text>
          </View>
          <Feather name="chevron-right" size={17} color={Colors.subtle} />
        </>
      ) : <Text style={styles.label}>{busy ? 'Επεξεργασία…' : 'Διακοπή'}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  action: { width: '100%', minHeight: 48, paddingVertical: 8, paddingHorizontal: 6, borderRadius: 11, backgroundColor: Colors.danger + '12', alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  menuAction: { minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 9 },
  menuIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: Colors.danger + '12', alignItems: 'center', justifyContent: 'center' },
  menuCopy: { flex: 1, gap: 3 },
  menuTitle: { color: Colors.danger, fontSize: 12, fontWeight: '800' },
  menuDescription: { color: Colors.subtle, fontSize: 10, lineHeight: 14 },
  compact: { paddingVertical: 8, paddingHorizontal: 6 },
  label: { color: Colors.danger, fontSize: 11, fontWeight: '800', textAlign: 'center' },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
});
