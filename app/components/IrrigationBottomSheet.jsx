import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import BottomSheet, { BottomSheetBackdrop, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Colors } from '../constants/colors';
import { supabase } from '../lib/supabase';
import { getDemoIrrigationSimulations } from '../lib/farmApi';
import WheelPicker from './WheelPicker';
import ScheduleStopAction from './ScheduleStopAction';

const ACTIVE_OPERATION_STATUSES = new Set(['starting', 'running', 'stop_pending', 'state_uncertain']);

function makeIdempotencyKey() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, character => {
    const random = Math.floor(Math.random() * 16);
    return (character === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });
}

function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('el-GR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    : '—';
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}ω ${minutes % 60}λ` : `${minutes}λ`;
}

function formatRemaining(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  return seconds < 60 ? `${seconds}δ` : formatDuration(seconds);
}

function operationLabel(operation, status) {
  if (!operation) return 'Δεν υπάρχει ενεργή λειτουργία';
  const labels = {
    starting: 'Έναρξη σε αναμονή επιβεβαίωσης',
    start_confirmed_recent: 'Η έναρξη επιβεβαιώθηκε πρόσφατα',
    start_evidence_stale: 'Η επιβεβαίωση έναρξης έχει λήξει',
    stop_pending: 'Το αίτημα διακοπής εκκρεμεί',
    state_uncertain: 'Η κατάσταση είναι αβέβαιη',
    interrupted: 'Η λειτουργία διακόπηκε · απαιτείται νέα προετοιμασία για συνέχιση',
    uncertain: 'Δεν υπάρχουν επαρκή στοιχεία έναρξης',
  };
  return labels[status] ?? labels[operation.status] ?? 'Άγνωστη κατάσταση λειτουργίας';
}

function Section({ title, children }) {
  return <View style={styles.section}><Text style={styles.sectionTitle}>{title}</Text>{children}</View>;
}

function ActionButton({ label, onPress, disabled, secondary, danger, loading }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.actionButton,
        secondary && styles.secondaryButton,
        danger && styles.dangerButton,
        (disabled || loading) && styles.disabledButton,
        pressed && !disabled && !loading && styles.pressed,
      ]}
    >
      {loading ? <ActivityIndicator color={secondary ? Colors.primary : Colors.white} /> : (
        <Text style={[styles.actionText, secondary && styles.secondaryText]}>{label}</Text>
      )}
    </Pressable>
  );
}

function ChoiceRow({ label, selected, onPress, disabled }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[styles.choiceRow, selected && styles.choiceSelected, disabled && styles.disabledChoice]}>
      <View style={[styles.radio, selected && styles.radioSelected]} />
      <Text style={styles.choiceText}>{label}</Text>
    </Pressable>
  );
}

export default function IrrigationBottomSheet({ sheetRef, farmId, field, dashboard, demoMode = false, scheduleWindowHours = 12, initialSchedule = null, initialSimulation = null, onComplete, onSimulationChange, onClose }) {
  const insets = useSafeAreaInsets();
  const snapPoints = useMemo(() => ['72%', '92%'], []);
  const [permissions, setPermissions] = useState({ operate: false, schedules: false });
  const [checkingPermissions, setCheckingPermissions] = useState(true);
  const [mode, setMode] = useState('overview');
  const [activeTab, setActiveTab] = useState('instant');
  const [showMoreActions, setShowMoreActions] = useState(false);
  const [templatePromptVisible, setTemplatePromptVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);
  const [durationHours, setDurationHours] = useState(2);
  const [durationMins, setDurationMins] = useState(0);
  const [scheduleAt, setScheduleAt] = useState(() => new Date(Date.now() + 15 * 60 * 1000));
  const [scheduleDurationHours, setScheduleDurationHours] = useState(1);
  const [scheduleDurationMins, setScheduleDurationMins] = useState(0);
  const [scheduleHourLimit, setScheduleHourLimit] = useState(23);
  const [scheduleTemplates, setScheduleTemplates] = useState([]);
  const [templateName, setTemplateName] = useState('');
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [preparationConfirmed, setPreparationConfirmed] = useState(false);
  const [schedulePreparationConfirmed, setSchedulePreparationConfirmed] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState(null);
  const [preparingScheduleId, setPreparingScheduleId] = useState(null);
  const [operationResolution, setOperationResolution] = useState('none');
  const [datePickerMode, setDatePickerMode] = useState(null);
  const [extensionMinutes, setExtensionMinutes] = useState('30');
  const [stationSchedules, setStationSchedules] = useState([]);
  const [demoSimulations, setDemoSimulations] = useState([]);
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoNow, setDemoNow] = useState(Date.now());
  const [demoResumeConfirmed, setDemoResumeConfirmed] = useState(false);
  const [loadingExtensionSchedules, setLoadingExtensionSchedules] = useState(false);
  const [extensionResolution, setExtensionResolution] = useState('none');
  const [extensionMoveTimes, setExtensionMoveTimes] = useState({});
  const [extensionPickerScheduleId, setExtensionPickerScheduleId] = useState(null);
  const [extensionPickerMode, setExtensionPickerMode] = useState(null);
  const sheetOpenRef = useRef(false);

  const manualDurationMinutes = Number(durationHours) * 60 + Number(durationMins);
  const irrigation = field?.irrigation ?? {};
  const assignedStation = field?.station ?? null;
  const assignedJunctions = (field?.junctions ?? [])
    .filter(row => !row.retired_at && assignedStation && row.station_id === assignedStation.id)
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const preparationSetKey = assignedJunctions.map(row => row.id).join(':');
  const currentOperation = irrigation.operation ?? null;
  const currentOperationStation = irrigation.station ?? assignedStation;
  const activeStationOperation = assignedStation?.operation?.record
    && ACTIVE_OPERATION_STATUSES.has(assignedStation.operation.record.status)
    ? assignedStation.operation.record
    : null;
  const allSchedules = [
    ...(irrigation.schedules ?? []),
    ...(irrigation.currentSchedule ? [irrigation.currentSchedule] : []),
  ].filter((row, index, list) => list.findIndex(item => item.id === row.id) === index)
    .sort((a, b) => (Date.parse(a.scheduled_at) || 0) - (Date.parse(b.scheduled_at) || 0));
  const scheduleNow = Date.now();
  const scheduleHorizonEnd = scheduleNow + Math.max(1, Number(scheduleWindowHours) || 12) * 60 * 60 * 1000;
  const visibleSchedules = allSchedules.filter(schedule => {
    if (['starting', 'running', 'cancelling'].includes(schedule.status)) return true;
    const scheduledAt = Date.parse(schedule.scheduled_at);
    const scheduledEnd = Date.parse(schedule.scheduled_end_at);
    const insideUpcomingWindow = Number.isFinite(scheduledAt) && scheduledAt >= scheduleNow && scheduledAt <= scheduleHorizonEnd;
    const dueNow = ['pending', 'held'].includes(schedule.status)
      && Number.isFinite(scheduledAt) && scheduledAt <= scheduleNow
      && Number.isFinite(scheduledEnd) && scheduledEnd > scheduleNow;
    return insideUpcomingWindow || dueNow || ['held', 'paused'].includes(schedule.status);
  });

  const loadDemoSimulations = useCallback(async () => {
    if (!demoMode || !farmId || !assignedStation?.id) {
      setDemoSimulations([]);
      return;
    }
    setDemoLoading(true);
    try {
      const data = await getDemoIrrigationSimulations(farmId, { stationId: assignedStation.id, limit: 10, activeOnly: true });
      setDemoSimulations(data);
    } catch {
      setNotice('Δεν ήταν δυνατή η φόρτωση των προσομοιώσεων. Δοκιμάστε ξανά.');
    }
    setDemoLoading(false);
  }, [demoMode, farmId, assignedStation?.id]);

  useEffect(() => {
    if (!demoMode) return undefined;
    loadDemoSimulations();
    const clock = setInterval(() => setDemoNow(Date.now()), 1000);
    return () => clearInterval(clock);
  }, [demoMode, loadDemoSimulations]);

  const activeDemoSimulation = demoSimulations.find(item =>
    item.status === 'running' && Date.parse(item.planned_end_at) > demoNow
  ) ?? null;
  const pausedDemoSimulation = demoSimulations.find(item =>
    item.status === 'paused'
    && item.field_id === field?.id
    && (!initialSimulation?.id || item.id === initialSimulation.id)
  ) ?? null;
  const demoRemainingSeconds = activeDemoSimulation && field && activeDemoSimulation.field_id === field.id
    ? Math.max(0, Math.ceil((Date.parse(activeDemoSimulation.planned_end_at) - demoNow) / 1000))
    : Math.max(0, Number(pausedDemoSimulation?.remaining_duration_seconds) || 0);
  const demoCanSubmitStart = permissions.operate && Boolean(assignedStation) && assignedJunctions.length > 0
    && preparationConfirmed && Number.isInteger(manualDurationMinutes)
    && manualDurationMinutes > 0 && manualDurationMinutes <= 1440 && !activeDemoSimulation && !pausedDemoSimulation;

  const controller = assignedStation?.devices?.find(device =>
    device.device_role === 'station_controller' && device.enabled && !device.retired_at
  );
  const pumpRelay = assignedStation?.actuators?.find(actuator =>
    actuator.actuator_type === 'pump_relay' && actuator.enabled && !actuator.retired_at
  );
  const startBlockers = [];
  if (!assignedStation) startBlockers.push('Δεν έχει οριστεί η φυσική σύνδεση του χωραφιού με σταθμό.');
  if (!assignedJunctions.length) startBlockers.push('Δεν υπάρχουν ενεργές βάνες συνδεδεμένες με αυτό το χωράφι.');
  if (assignedStation && !assignedStation.safetySettings) startBlockers.push('Δεν έχει ρυθμιστεί προφίλ ασφαλείας για τον σταθμό.');
  if (assignedStation && assignedStation.power?.freshness !== 'fresh') startBlockers.push('Η αναφορά τροφοδοσίας δεν είναι πρόσφατη.');
  else if (assignedStation && assignedStation.power?.status !== 'available') startBlockers.push('Η διαθέσιμη τροφοδοσία δεν έχει επιβεβαιωθεί.');
  if (!controller || controller.state?.freshness !== 'fresh' || controller.state?.reportedHealth !== 'healthy') {
    startBlockers.push('Ο ελεγκτής δεν έχει πρόσφατη αναφορά υγείας healthy.');
  }
  if (!pumpRelay || !pumpRelay.state?.independentlyConfirmed || pumpRelay.state?.reportedState !== 'off') {
    startBlockers.push('Η αντλία δεν έχει πρόσφατη ανεξάρτητη επιβεβαίωση OFF.');
  }
  if (activeStationOperation) startBlockers.push('Ο σταθμός έχει ήδη ενεργή ή αβέβαιη λειτουργία.');
  if (currentOperation) startBlockers.push('Το χωράφι έχει ήδη ενεργή λειτουργία από άλλον σταθμό ή προηγούμενη ανάθεση.');
  const canStart = permissions.operate && startBlockers.length === 0;
  const canSubmitStart = canStart && preparationConfirmed && assignedJunctions.length > 0;
  const resumeBlockers = [];
  if (!assignedStation) resumeBlockers.push('Δεν έχει οριστεί η φυσική σύνδεση του χωραφιού με σταθμό.');
  if (!assignedJunctions.length) resumeBlockers.push('Δεν υπάρχουν ενεργές βάνες συνδεδεμένες με αυτό το χωράφι.');
  if (assignedStation && !assignedStation.safetySettings) resumeBlockers.push('Δεν έχει ρυθμιστεί προφίλ ασφαλείας για τον σταθμό.');
  if (assignedStation && assignedStation.power?.freshness !== 'fresh') resumeBlockers.push('Η αναφορά τροφοδοσίας δεν είναι πρόσφατη.');
  else if (assignedStation && assignedStation.power?.status !== 'available') resumeBlockers.push('Η διαθέσιμη τροφοδοσία δεν έχει επιβεβαιωθεί.');
  if (!controller || controller.state?.freshness !== 'fresh' || controller.state?.reportedHealth !== 'healthy') resumeBlockers.push('Ο ελεγκτής δεν έχει πρόσφατη αναφορά υγείας healthy.');
  if (!pumpRelay || !pumpRelay.state?.independentlyConfirmed || pumpRelay.state?.reportedState !== 'off') resumeBlockers.push('Η αντλία δεν έχει πρόσφατη ανεξάρτητη επιβεβαίωση OFF.');
  if (activeStationOperation) resumeBlockers.push('Ο σταθμός έχει άλλη ενεργή ή αβέβαιη λειτουργία.');
  const canResume = permissions.operate && currentOperation?.status === 'interrupted'
    && Number(currentOperation.remaining_duration_seconds) > 0 && resumeBlockers.length === 0;
  const canSubmitResume = canResume && preparationConfirmed && assignedJunctions.length > 0;

  useEffect(() => {
    let cancelled = false;
    async function loadPermissions() {
      if (!farmId || !field?.id) {
        setPermissions({ operate: false, schedules: false });
        setCheckingPermissions(false);
        return;
      }
      setCheckingPermissions(true);
      try {
        const [operateResult, scheduleResult] = await Promise.all([
          supabase.rpc('has_farm_permission', { p_farm_id: farmId, p_permission: 'farm.irrigation.operate' }),
          supabase.rpc('has_farm_permission', { p_farm_id: farmId, p_permission: 'farm.irrigation.schedules.manage' }),
        ]);
        if (operateResult.error) throw operateResult.error;
        if (scheduleResult.error) throw scheduleResult.error;
        if (!cancelled) setPermissions({
          operate: Boolean(operateResult.data),
          schedules: Boolean(scheduleResult.data),
        });
      } catch {
        if (!cancelled) setPermissions({ operate: false, schedules: false });
      } finally {
        if (!cancelled) setCheckingPermissions(false);
      }
    }
    loadPermissions();
    return () => { cancelled = true; };
  }, [farmId, field?.id]);

  useEffect(() => {
    setMode('overview');
    setActiveTab('instant');
    setShowMoreActions(false);
    setTemplatePromptVisible(false);
    setNotice(null);
    setPreparationConfirmed(false);
    setSchedulePreparationConfirmed(false);
    setDemoResumeConfirmed(false);
    setEditingSchedule(null);
    setOperationResolution('none');
    setScheduleAt(new Date(Date.now() + 15 * 60 * 1000));
  }, [field?.id]);

  useEffect(() => {
    setPreparationConfirmed(false);
    setDemoResumeConfirmed(false);
  }, [field?.id, preparationSetKey]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!sheetOpenRef.current) return false;
      sheetRef.current?.close();
      return true;
    });
    return () => subscription.remove();
  }, [sheetRef]);

  const renderBackdrop = useCallback(props => (
    <BottomSheetBackdrop {...props} disappearsOnIndex={-1} appearsOnIndex={0} pressBehavior="close" />
  ), []);

  const complete = useCallback(async message => {
    setNotice(message);
    await onComplete?.();
  }, [onComplete]);

  const startDemoSimulation = async () => {
    const minutes = manualDurationMinutes;
    if (!permissions.operate || !assignedStation || !assignedJunctions.length || !preparationConfirmed) {
      Alert.alert('Απαιτείται προετοιμασία', 'Ελέγξτε και επιβεβαιώστε την προετοιμασία όλων των συνδεδεμένων βανών.');
      return;
    }
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
      Alert.alert('Μη έγκυρη διάρκεια', 'Η διάρκεια πρέπει να είναι ακέραιος αριθμός από 1 έως 1.440 λεπτά.');
      return;
    }
    if (activeDemoSimulation || pausedDemoSimulation) {
      Alert.alert('Υπάρχει ήδη λειτουργία', 'Ο σταθμός έχει ήδη ενεργή ή σε παύση χειροκίνητη δοκιμή.');
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase.rpc('start_demo_irrigation_simulation', {
        p_farm_id: farmId,
        p_station_id: assignedStation.id,
        p_field_id: field.id,
        p_duration_seconds: minutes * 60,
        p_junction_ids: assignedJunctions.map(junction => junction.id),
      });
      if (error) throw error;
      setPreparationConfirmed(false);
      setMode('overview');
      await loadDemoSimulations();
      await onSimulationChange?.();
      setNotice('Η δοκιμή καταγράφηκε · δεν αποστέλλεται εντολή εξοπλισμού.');
    } catch (error) {
      Alert.alert('Δεν ήταν δυνατή η έναρξη', error.message || 'Δοκιμάστε ξανά.');
    } finally {
      setSaving(false);
    }
  };

  const stopDemoSimulation = (simulation = activeDemoSimulation ?? pausedDemoSimulation) => {
    if (!simulation || !permissions.operate) return;
    Alert.alert('Διακοπή λειτουργίας;', 'Θα τερματιστεί η καταχώριση και θα χαθεί ο υπόλοιπος χρόνος.', [
      { text: 'Ακύρωση', style: 'cancel' },
      { text: 'Διακοπή', style: 'destructive', onPress: async () => {
        setSaving(true);
        try {
          const { error } = await supabase.rpc('stop_demo_irrigation_simulation', {
            p_farm_id: farmId,
            p_simulation_id: simulation.id,
          });
          if (error) throw error;
          await loadDemoSimulations();
          await onSimulationChange?.();
          setNotice('Η λειτουργία διακόπηκε.');
        } catch (error) {
          Alert.alert('Δεν ήταν δυνατή η διακοπή', error.message || 'Δοκιμάστε ξανά.');
        } finally {
          setSaving(false);
        }
      } },
    ]);
  };

  const pauseDemoSimulation = () => {
    if (!activeDemoSimulation || !permissions.operate) return;
    Alert.alert('Παύση άρδευσης;', 'Η λειτουργία θα σταματήσει προσωρινά και θα διατηρηθεί ο υπόλοιπος χρόνος για συνέχιση.', [
      { text: 'Ακύρωση', style: 'cancel' },
      { text: 'Παύση', onPress: async () => {
        setSaving(true);
        try {
          const { error } = await supabase.rpc('pause_demo_irrigation_simulation', {
            p_farm_id: farmId,
            p_simulation_id: activeDemoSimulation.id,
          });
          if (error) throw error;
          await loadDemoSimulations();
          await onSimulationChange?.();
          setDemoResumeConfirmed(false);
          setNotice('Η λειτουργία τέθηκε σε παύση. Ο υπόλοιπος χρόνος διατηρήθηκε.');
        } catch (error) {
          Alert.alert('Δεν ήταν δυνατή η παύση', error.message || 'Δοκιμάστε ξανά.');
        } finally {
          setSaving(false);
        }
      } },
    ]);
  };

  const resumeDemoSimulation = async () => {
    if (!pausedDemoSimulation || !permissions.operate || !demoResumeConfirmed || !assignedJunctions.length) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc('resume_demo_irrigation_simulation', {
        p_farm_id: farmId,
        p_simulation_id: pausedDemoSimulation.id,
        p_junction_ids: assignedJunctions.map(junction => junction.id),
      });
      if (error) throw error;
      setDemoResumeConfirmed(false);
      await loadDemoSimulations();
      await onSimulationChange?.();
      setNotice('Η λειτουργία συνεχίστηκε με τον διατηρημένο υπόλοιπο χρόνο.');
    } catch (error) {
      Alert.alert('Δεν ήταν δυνατή η συνέχιση', error.message || 'Ελέγξτε ξανά τις συνδεδεμένες βάνες.');
    } finally {
      setSaving(false);
    }
  };

  const startNow = () => {
    if (demoMode) {
      startDemoSimulation();
      return;
    }
    if (!canSubmitStart) {
      Alert.alert('Απαιτείται προετοιμασία', 'Ελέγξτε όλες τις συνδεδεμένες βάνες και επιβεβαιώστε ότι τις έχετε προετοιμάσει φυσικά.');
      return;
    }
    const minutes = manualDurationMinutes;
    if (!Number.isInteger(minutes) || minutes <= 0) {
      Alert.alert('Μη έγκυρη διάρκεια', 'Η διάρκεια πρέπει να είναι θετικός ακέραιος αριθμός λεπτών.');
      return;
    }
    const maximum = assignedStation?.safetySettings?.maximum_runtime_seconds;
    if (Number.isFinite(maximum) && minutes * 60 > maximum) {
      Alert.alert('Υπέρβαση ορίου', `Το όριο ασφαλείας του σταθμού είναι ${formatDuration(maximum)}.`);
      return;
    }
    Alert.alert(
      'Έναρξη ποτίσματος;',
      `Θα σταλεί αίτημα έναρξης για «${field?.name}» μέσω ${assignedStation?.name}. Η αποδοχή του αιτήματος δεν επιβεβαιώνει φυσική ροή νερού.`,
      [
        { text: 'Ακύρωση', style: 'cancel' },
        { text: 'Αποστολή αιτήματος', onPress: async () => {
          setSaving(true);
          try {
            const { error } = await supabase.rpc('start_manual_irrigation', {
              p_farm_id: farmId,
              p_station_id: assignedStation.id,
              p_field_id: field.id,
              p_duration_seconds: minutes * 60,
              p_auto_restart_after_power_loss: false,
              p_junction_ids: assignedJunctions.map(junction => junction.id),
              p_reason: 'Manual irrigation requested from Home field sheet',
              p_idempotency_key: makeIdempotencyKey(),
            });
            if (error) throw error;
            await complete('Το αίτημα έναρξης καταχωρίστηκε. Η φυσική κατάσταση παραμένει μη επιβεβαιωμένη μέχρι να ληφθούν κατάλληλα στοιχεία.');
            setPreparationConfirmed(false);
            setMode('overview');
          } catch (error) {
            Alert.alert('Δεν ήταν δυνατή η έναρξη', error.message || 'Ο διακομιστής απέρριψε το αίτημα.');
          } finally {
            setSaving(false);
          }
        } },
      ],
    );
  };

  const resumeNow = () => {
    if (!canSubmitResume || !currentOperation?.id) {
      Alert.alert('Απαιτείται νέα προετοιμασία', 'Ελέγξτε όλες τις συνδεδεμένες βάνες και επιβεβαιώστε ότι τις έχετε προετοιμάσει φυσικά πριν από τη συνέχιση.');
      return;
    }
    Alert.alert(
      'Συνέχιση ποτίσματος;',
      `Θα ζητηθεί συνέχιση για «${field?.name}» με τον υπόλοιπο χρόνο ${formatDuration(currentOperation.remaining_duration_seconds)}. Η αποδοχή του αιτήματος δεν επιβεβαιώνει φυσική ροή νερού.`,
      [
        { text: 'Ακύρωση', style: 'cancel' },
        { text: 'Αποστολή αιτήματος', onPress: async () => {
          setSaving(true);
          try {
            const { error } = await supabase.rpc('resume_station_operation_with_preparation', {
              p_farm_id: farmId,
              p_station_id: assignedStation.id,
              p_parent_operation_id: currentOperation.id,
              p_field_id: field.id,
              p_junction_ids: assignedJunctions.map(junction => junction.id),
              p_reason: 'Manual resume requested from Home field sheet',
              p_idempotency_key: makeIdempotencyKey(),
            });
            if (error) throw error;
            await complete('Το αίτημα συνέχισης καταχωρίστηκε με νέα επιβεβαίωση προετοιμασίας. Η φυσική κατάσταση παραμένει μη επιβεβαιωμένη μέχρι να ληφθούν κατάλληλα στοιχεία.');
            setPreparationConfirmed(false);
            setMode('overview');
          } catch (error) {
            Alert.alert('Δεν ήταν δυνατή η συνέχιση', error.message || 'Ο διακομιστής απέρριψε το αίτημα.');
          } finally {
            setSaving(false);
          }
        } },
      ],
    );
  };

  const requestOperationStop = action => {
    if (!currentOperation || !currentOperationStation || !permissions.operate) return;
    if (!['starting', 'running'].includes(currentOperation.status)) {
      Alert.alert('Η ενέργεια δεν είναι διαθέσιμη', 'Η λειτουργία δεν βρίσκεται σε κατάσταση που δέχεται νέο αίτημα. Ελέγξτε πρώτα την κατάσταση του σταθμού.');
      return;
    }
    const pausing = action === 'pause';
    Alert.alert(
      pausing ? 'Παύση ποτίσματος;' : 'Διακοπή ποτίσματος;',
      pausing
        ? 'Θα ζητηθεί ασφαλής διακοπή της τρέχουσας λειτουργίας. Αν επιβεβαιωθεί, θα διατηρηθεί ο υπόλοιπος χρόνος για χειροκίνητη συνέχιση.'
        : 'Θα ζητηθεί διακοπή τώρα. Αυτό δεν σημαίνει ότι η αντλία έχει ήδη σταματήσει.',
      [
        { text: 'Ακύρωση', style: 'cancel' },
        { text: pausing ? 'Αίτημα παύσης' : 'Αίτημα διακοπής', style: pausing ? 'default' : 'destructive', onPress: async () => {
          setSaving(true);
          try {
            const { error } = await supabase.rpc('request_station_operation_stop', {
              p_farm_id: farmId,
              p_station_id: currentOperationStation.id,
              p_operation_id: currentOperation.id,
              p_action: action,
              p_execute_at: null,
              p_reason: pausing ? 'Manual pause requested from field sheet' : 'Stop requested from field sheet',
              p_idempotency_key: makeIdempotencyKey(),
            });
            if (error) throw error;
            await complete(pausing
              ? 'Το αίτημα παύσης καταχωρίστηκε. Η παύση θα εμφανιστεί αφού επιβεβαιωθεί η διακοπή από τον ελεγκτή.'
              : 'Το αίτημα διακοπής καταχωρίστηκε. Δεν θα εμφανιστεί ως σταματημένο μέχρι να ληφθεί επιβεβαίωση λήξης.');
          } catch (error) {
            Alert.alert(pausing ? 'Δεν ήταν δυνατή η παύση' : 'Δεν ήταν δυνατή η διακοπή', error.message || 'Ο διακομιστής απέρριψε το αίτημα.');
          } finally {
            setSaving(false);
          }
        } },
      ],
    );
  };
  const requestStop = () => requestOperationStop('stop');
  const requestPause = () => requestOperationStop('pause');

  const loadScheduleTemplates = useCallback(async () => {
    if (!farmId) return;
    setTemplatesLoading(true);
    try {
      const { data, error } = await supabase
        .from('irrigation_schedule_templates')
        .select('id,name,start_time,end_time,duration_seconds')
        .eq('farm_id', farmId)
        .order('name', { ascending: true });
      if (error) throw error;
      setScheduleTemplates(data ?? []);
    } catch (error) {
      Alert.alert('Δεν ήταν δυνατή η φόρτωση προτύπων', error.message || 'Δοκιμάστε ξανά.');
    } finally {
      setTemplatesLoading(false);
    }
  }, [farmId]);

  const openScheduleEditor = schedule => {
    setEditingSchedule(schedule ?? null);
    setScheduleAt(schedule ? new Date(schedule.scheduled_at) : new Date(Date.now() + 15 * 60 * 1000));
    const totalMinutes = Math.max(1, Math.round((schedule?.planned_duration_seconds ?? 3600) / 60));
    const totalHours = Math.floor(totalMinutes / 60);
    setScheduleDurationHours(totalHours);
    setScheduleDurationMins(totalMinutes % 60);
    setScheduleHourLimit(Math.max(23, totalHours + 12));
    setSchedulePreparationConfirmed(false);
    setPreparingScheduleId(null);
    setOperationResolution('none');
    setTemplateName('');
    setActiveTab('schedule');
    setShowMoreActions(false);
    setTemplatePromptVisible(false);
    setMode('schedule');
    loadScheduleTemplates();
  };

  useEffect(() => {
    if (initialSchedule?.id && initialSchedule.field_id === field?.id) {
      openScheduleEditor(initialSchedule);
    }
  }, [initialSchedule, field?.id]);

  const scheduleStation = assignedStation;
  const scheduleJunctions = assignedJunctions;
  const schedulePreparationSetKey = scheduleJunctions.map(junction => junction.id).join(':');
  const scheduleMinutes = Number(scheduleDurationHours) * 60 + Number(scheduleDurationMins);
  const scheduleValid = Number.isInteger(scheduleMinutes) && scheduleMinutes > 0
    && scheduleAt instanceof Date && Number.isFinite(scheduleAt.getTime())
    && scheduleAt.getTime() > Date.now()
    && Boolean(scheduleStation && scheduleJunctions.length);
  const scheduleEnd = scheduleAt.getTime() + (Number.isFinite(scheduleMinutes) ? scheduleMinutes * 60_000 : 0);
  const candidateOperation = scheduleStation?.operation?.record;
  const hasOperationConflict = Boolean(
    candidateOperation &&
    ACTIVE_OPERATION_STATUSES.has(candidateOperation.status) &&
    Date.parse(candidateOperation.stop_deadline_at) > scheduleAt.getTime() &&
    scheduleEnd > Date.now() &&
    candidateOperation.id !== editingSchedule?.operation_id
  );
  const conflictCanResolve = hasOperationConflict
    && ['starting', 'running'].includes(candidateOperation.status);
  const deferredStopAllowed = conflictCanResolve
    && candidateOperation.status === 'running'
    && scheduleStation?.operation?.status === 'start_confirmed_recent';
  const scheduleConflictBlocked = hasOperationConflict && !conflictCanResolve;
  const scheduleCanSave = permissions.schedules && permissions.operate && scheduleValid && !scheduleConflictBlocked
    && (!hasOperationConflict || operationResolution !== 'none');

  const openScheduleDatePicker = () => {
    if (Platform.OS !== 'android') {
      setDatePickerMode('date');
      return;
    }
    DateTimePickerAndroid.open({
      value: scheduleAt,
      mode: 'date',
      display: 'calendar',
      minimumDate: new Date(),
      onChange: (event, selectedDate) => {
        if (event.type !== 'set' || !selectedDate) return;
        const next = new Date(scheduleAt);
        next.setFullYear(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate());
        DateTimePickerAndroid.open({
          value: next,
          mode: 'time',
          display: 'clock',
          is24Hour: true,
          onChange: (timeEvent, selectedTime) => {
            if (timeEvent.type !== 'set' || !selectedTime) return;
            next.setHours(selectedTime.getHours(), selectedTime.getMinutes(), 0, 0);
            setScheduleAt(next);
            setOperationResolution('none');
          },
        });
      },
    });
  };

  const openScheduleTimePicker = () => {
    if (Platform.OS !== 'android') {
      setDatePickerMode('time');
      return;
    }
    DateTimePickerAndroid.open({
      value: scheduleAt,
      mode: 'time',
      display: 'clock',
      is24Hour: true,
      onChange: (event, selectedTime) => {
        if (event.type !== 'set' || !selectedTime) return;
        const next = new Date(scheduleAt);
        next.setHours(selectedTime.getHours(), selectedTime.getMinutes(), 0, 0);
        setScheduleAt(next);
        setOperationResolution('none');
      },
    });
  };

  const extensionSeconds = Number(extensionMinutes) * 60;
  const extensionCurrentDeadline = Date.parse(currentOperation?.stop_deadline_at);
  const extensionNewDeadline = extensionCurrentDeadline + extensionSeconds * 1000;
  const extensionValid = Number.isInteger(Number(extensionMinutes)) && Number(extensionMinutes) > 0
    && Number.isFinite(extensionCurrentDeadline) && Number.isFinite(extensionNewDeadline);
  const extensionConflicts = stationSchedules.filter(schedule =>
    ['pending', 'held'].includes(schedule.status)
    && Date.parse(schedule.scheduled_at) < extensionNewDeadline
    && Date.parse(schedule.scheduled_end_at) > extensionCurrentDeadline
  );
  const extensionLockedConflicts = stationSchedules.filter(schedule =>
    ['starting', 'running', 'cancelling'].includes(schedule.status)
    && schedule.id !== currentOperation?.schedule_id
    && Date.parse(schedule.scheduled_at) < extensionNewDeadline
    && Date.parse(schedule.scheduled_end_at) > extensionCurrentDeadline
  );
  const extensionMovesComplete = extensionConflicts.every(schedule => {
    const value = extensionMoveTimes[schedule.id];
    return value instanceof Date && Number.isFinite(value.getTime()) && value.getTime() >= extensionNewDeadline;
  });
  const extensionSafety = currentOperationStation?.safetySettings;
  const extensionRelay = currentOperationStation?.actuators?.find(actuator => actuator.actuator_type === 'pump_relay');
  const extensionController = currentOperationStation?.devices?.find(device => device.device_role === 'station_controller' && device.enabled && !device.retired_at);
  const extensionPickerSchedule = stationSchedules.find(schedule => schedule.id === extensionPickerScheduleId);
  const extensionPickerValue = extensionMoveTimes[extensionPickerScheduleId]
    ?? (extensionPickerSchedule ? new Date(extensionPickerSchedule.scheduled_at) : new Date());
  const extensionReady = permissions.operate
    && currentOperation?.status === 'running'
    && currentOperationStation?.operation?.status === 'start_confirmed_recent'
    && !currentOperation?.stop_intent
    && Boolean(extensionSafety)
    && currentOperationStation?.power?.freshness === 'fresh'
    && currentOperationStation?.power?.status === 'available'
    && extensionController?.state?.freshness === 'fresh'
    && extensionController?.state?.reportedHealth === 'healthy'
    && extensionRelay?.state?.freshness === 'fresh'
    && extensionRelay?.state?.reportedState === 'on'
    && extensionValid
    && !loadingExtensionSchedules
    && currentOperation.requested_duration_seconds + extensionSeconds <= (extensionSafety?.maximum_runtime_seconds ?? 0)
    && !extensionLockedConflicts.length
    && (!extensionConflicts.length
      ? extensionResolution === 'none'
      : extensionResolution === 'keep_upcoming'
        || (extensionResolution === 'prioritize_current' && extensionMovesComplete));

  useEffect(() => {
    setSchedulePreparationConfirmed(false);
    setPreparingScheduleId(null);
  }, [field?.id, schedulePreparationSetKey]);

  const saveSchedule = async () => {
    if (!scheduleCanSave || saving) return;
    const durationSeconds = scheduleMinutes * 60;
    const maximum = scheduleStation?.safetySettings?.maximum_runtime_seconds;
    if (Number.isFinite(maximum) && durationSeconds > maximum) {
      Alert.alert('Υπέρβαση ορίου', `Το όριο ασφαλείας του σταθμού είναι ${formatDuration(maximum)}.`);
      return;
    }
    setSaving(true);
    try {
      const common = {
        p_farm_id: farmId,
        p_station_id: scheduleStation.id,
        p_field_id: field.id,
        p_scheduled_at: scheduleAt.toISOString(),
        p_planned_duration_seconds: durationSeconds,
        p_auto_restart_after_power_loss: false,
        p_reason: editingSchedule ? 'Schedule edited from Home field sheet' : 'Schedule created from Home field sheet',
        p_idempotency_key: makeIdempotencyKey(),
        p_junction_ids: scheduleJunctions.map(junction => junction.id),
        p_operation_resolution: hasOperationConflict ? operationResolution : 'none',
        p_note: 'Current manual-valve inventory checked when scheduling; physical preparation is deferred until the occurrence is due',
      };
      const { error } = editingSchedule
        ? await supabase.rpc('edit_irrigation_schedule_with_preparation', {
            ...common,
            p_schedule_id: editingSchedule.id,
          })
        : await supabase.rpc('create_irrigation_schedule_with_preparation', common);
      if (error) throw error;

      await complete(editingSchedule
        ? 'Το πρόγραμμα ενημερώθηκε. Η φυσική προετοιμασία των βανών θα ζητηθεί όταν έρθει η ώρα της έναρξης.'
        : 'Το πρόγραμμα δημιουργήθηκε. Δεν καταγράφηκε φυσική προετοιμασία· θα ζητηθεί αμέσως πριν από την προγραμματισμένη έναρξη.');
      setMode('overview');
      setEditingSchedule(null);
    } catch (error) {
      Alert.alert('Δεν ήταν δυνατή η αποθήκευση προγράμματος', error.message || 'Ο διακομιστής απέρριψε το αίτημα.');
    } finally {
      setSaving(false);
    }
  };


  const prepareDueSchedule = async schedule => {
    if (!permissions.operate || !schedule || saving) return;
    if (!schedulePreparationConfirmed) {
      Alert.alert('Απαιτείται επιβεβαίωση', 'Ελέγξτε φυσικά όλες τις συνδεδεμένες βάνες και επιβεβαιώστε την προετοιμασία τους τώρα.');
      return;
    }
    const scheduledAt = Date.parse(schedule.scheduled_at);
    const scheduledEndAt = Date.parse(schedule.scheduled_end_at);
    const now = Date.now();
    if (!Number.isFinite(scheduledAt) || !Number.isFinite(scheduledEndAt) || scheduledAt > now || scheduledEndAt <= now) {
      Alert.alert('Το πρόγραμμα δεν είναι διαθέσιμο', 'Η προγραμματισμένη ώρα δεν έχει φτάσει ή το χρονικό παράθυρο έχει λήξει.');
      return;
    }
    if (!assignedJunctions.length) {
      Alert.alert('Δεν υπάρχουν συνδεδεμένες βάνες', 'Συνδέστε πρώτα τις απαιτούμενες χειροκίνητες βάνες στο χωράφι.');
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase.rpc('acknowledge_scheduled_preparation', {
        p_farm_id: farmId,
        p_schedule_id: schedule.id,
        p_junction_ids: assignedJunctions.map(junction => junction.id),
        p_note: 'Operator physically checked and prepared the complete attached manual-valve set immediately before this due occurrence',
      });
      if (error) throw error;
      setPreparingScheduleId(null);
      setSchedulePreparationConfirmed(false);
      Alert.alert('Η επιβεβαίωση καταγράφηκε', 'Η φυσική προετοιμασία δηλώθηκε για αυτή την προγραμματισμένη έναρξη. Δεν στάλθηκε εντολή αντλίας· η αυτόματη εκτέλεση δεν είναι ενεργοποιημένη σε αυτό το περιβάλλον.');
      await complete('Η φρέσκια επιβεβαίωση προετοιμασίας καταγράφηκε για αυτή την προγραμματισμένη έναρξη. Η έναρξη παραμένει ανεπιβεβαίωτη μέχρι να ολοκληρωθούν οι τελικοί έλεγχοι και να ληφθεί ανεξάρτητη ανάδραση.');
    } catch (error) {
      Alert.alert('Δεν καταγράφηκε η προετοιμασία', error.message || 'Ο διακομιστής απέρριψε την επιβεβαίωση.');
    } finally {
      setSaving(false);
    }
  };

  const openExtensionEditor = async () => {
    if (!currentOperation || !currentOperationStation || !permissions.operate) return;
    setMode('extend');
    setExtensionResolution('none');
    setExtensionMoveTimes({});
    setStationSchedules([]);
    setLoadingExtensionSchedules(true);
    try {
      const { data, error } = await supabase
        .from('irrigation_schedules')
        .select('id,farm_id,station_id,field_id,scheduled_at,scheduled_end_at,planned_duration_seconds,status')
        .eq('farm_id', farmId)
        .eq('station_id', currentOperationStation.id)
        .in('status', ['pending', 'held', 'starting', 'running', 'cancelling'])
        .order('scheduled_at', { ascending: true })
        .limit(100);
      if (error) throw error;
      setStationSchedules(data ?? []);
    } catch (error) {
      Alert.alert('Δεν ήταν δυνατή η φόρτωση προγραμμάτων σταθμού', error.message || 'Δοκιμάστε ξανά.');
      setMode('overview');
    } finally {
      setLoadingExtensionSchedules(false);
    }
  };

  const saveExtension = async () => {
    if (!extensionReady || saving || loadingExtensionSchedules) return;
    const displaced = extensionResolution === 'prioritize_current'
      ? extensionConflicts.map(schedule => ({
          schedule_id: schedule.id,
          scheduled_at: extensionMoveTimes[schedule.id].toISOString(),
        }))
      : [];
    const resolution = extensionConflicts.length ? extensionResolution : 'none';
    setSaving(true);
    try {
      const { error } = await supabase.rpc('extend_station_operation', {
        p_farm_id: farmId,
        p_station_id: currentOperationStation.id,
        p_operation_id: currentOperation.id,
        p_additional_seconds: extensionSeconds,
        p_conflict_resolution: resolution,
        p_displaced_schedule_times: displaced,
        p_reason: 'Operation duration change requested from Home field sheet',
        p_idempotency_key: makeIdempotencyKey(),
      });
      if (error) throw error;
      if (resolution === 'keep_upcoming') {
        await complete('Η επερχόμενη προγραμματισμένη άρδευση διατηρήθηκε. Η τρέχουσα λειτουργία δεν παρατάθηκε.');
      } else {
        await complete('Το αίτημα παράτασης καταχωρίστηκε. Η νέα προθεσμία δεν αποτελεί επιβεβαίωση φυσικής ροής νερού.');
      }
      setMode('overview');
    } catch (error) {
      Alert.alert('Δεν ήταν δυνατή η παράταση', error.message || 'Ο διακομιστής απέρριψε το αίτημα.');
    } finally {
      setSaving(false);
    }
  };

  const saveScheduleTemplate = async () => {
    const name = templateName.trim();
    if (!name || !scheduleValid || saving) {
      Alert.alert('Απαιτείται όνομα', 'Δώστε ένα όνομα για το πρότυπο.');
      return;
    }
    const end = new Date(scheduleEnd);
    setSaving(true);
    try {
      const { data: userResult, error: userError } = await supabase.auth.getUser();
      if (userError) throw userError;
      const userId = userResult?.user?.id;
      if (!userId) throw new Error('Δεν βρέθηκε ενεργός χρήστης.');
      const { data, error } = await supabase
        .from('irrigation_schedule_templates')
        .insert({
          farm_id: farmId,
          name,
          start_time: `${String(scheduleAt.getHours()).padStart(2, '0')}:${String(scheduleAt.getMinutes()).padStart(2, '0')}:00`,
          end_time: `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}:00`,
          duration_seconds: scheduleMinutes * 60,
          created_by: userId,
          updated_by: userId,
        })
        .select('id,name,start_time,end_time,duration_seconds')
        .single();
      if (error) throw error;
      setScheduleTemplates(current => [...current.filter(item => item.id !== data.id && item.name.toLowerCase() !== name.toLowerCase()), data].sort((a, b) => a.name.localeCompare(b.name)));
      setTemplateName('');
      Alert.alert('Πρότυπο αποθηκεύτηκε', `Το «${name}» είναι διαθέσιμο σε αυτή τη φάρμα.`);
      return true;
    } catch (error) {
      Alert.alert('Δεν ήταν δυνατή η αποθήκευση προτύπου', error.message || 'Δοκιμάστε ξανά.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const applyScheduleTemplate = template => {
    const [hours, minutes] = String(template.start_time).slice(0, 5).split(':').map(Number);
    const next = new Date(scheduleAt);
    next.setHours(hours, minutes, 0, 0);
    if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
    const totalMinutes = Math.round(Number(template.duration_seconds) / 60);
    setScheduleAt(next);
    setScheduleDurationHours(Math.floor(totalMinutes / 60));
    setScheduleDurationMins(totalMinutes % 60);
    setScheduleHourLimit(Math.max(23, Math.floor(totalMinutes / 60) + 12));
    setOperationResolution('none');
  };

  return (
    <BottomSheet
      ref={sheetRef}
      index={-1}
      snapPoints={snapPoints}
      topInset={insets.top}
      enablePanDownToClose
      backdropComponent={renderBackdrop}
      backgroundStyle={styles.sheetBackground}
      handleIndicatorStyle={styles.handle}
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      onChange={index => { sheetOpenRef.current = index >= 0; }}
      onClose={() => {
        sheetOpenRef.current = false;
        onClose?.();
      }}
    >
      <View style={styles.sheetLayout}>
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text style={styles.title}>Άρδευση · {field?.name ?? ''}</Text>
            <Text style={styles.subtitle}>
              {assignedStation ? `Σταθμός: ${assignedStation.name}` : 'Δεν υπάρχει ενεργή ανάθεση σταθμού'}
            </Text>
          </View>
          <Pressable onPress={() => sheetRef.current?.close()} style={styles.closeButton}>
            <Text style={styles.closeText}>×</Text>
          </Pressable>
        </View>
        <View style={styles.tabs}>
          <Pressable onPress={() => { setActiveTab('instant'); setMode('overview'); setEditingSchedule(null); setShowMoreActions(false); setTemplatePromptVisible(false); }} style={[styles.tab, activeTab === 'instant' && styles.activeTab]}><Text style={[styles.tabText, activeTab === 'instant' && styles.activeTabText]}>Άμεσο πότισμα</Text></Pressable>
          <Pressable onPress={() => { if (mode !== 'schedule') openScheduleEditor(null); }} style={[styles.tab, activeTab === 'schedule' && styles.activeTab]}><Text style={[styles.tabText, activeTab === 'schedule' && styles.activeTabText]}>Προγραμματισμός</Text></Pressable>
        </View>
        <BottomSheetScrollView style={styles.scrollArea} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">

        {notice ? <View style={styles.notice}><Text style={styles.noticeText}>{notice}</Text></View> : null}
        {checkingPermissions ? (
          <View style={styles.loading}><ActivityIndicator color={Colors.primary} /><Text style={styles.muted}>Έλεγχος δικαιωμάτων…</Text></View>
        ) : null}

        {mode === 'overview' ? (
          <>
          {activeTab === 'instant' ? <>
            {demoMode ? (
              <>
              <Section title="Χειροκίνητη άρδευση">
                {demoLoading ? <View style={styles.loading}><ActivityIndicator color={Colors.primary} /><Text style={styles.muted}>Φόρτωση καταχωρίσεων…</Text></View> : null}
                {activeDemoSimulation && field?.id && activeDemoSimulation.field_id === field.id ? (
                  <View style={styles.statusCard}>
                    <Text style={styles.statusTitle}>Άρδευση σε εξέλιξη</Text>
                    <Text style={styles.bodyText}>Έναρξη: {formatDateTime(activeDemoSimulation.started_at)}</Text>
                    <Text style={styles.bodyText}>Προγραμματισμένη λήξη: {formatDateTime(activeDemoSimulation.planned_end_at)}</Text>
                    <Text style={styles.statusTitle}>Απομένουν {formatRemaining(demoRemainingSeconds)}</Text>
                    <View style={styles.actionRow}>
                      <ActionButton label="Παύση" onPress={pauseDemoSimulation} secondary disabled={saving} loading={saving} />
                      <ActionButton label="Διακοπή" onPress={() => stopDemoSimulation(activeDemoSimulation)} danger disabled={saving} />
                    </View>
                  </View>
                ) : pausedDemoSimulation ? (
                  <View style={styles.statusCard}>
                    <Text style={styles.statusTitle}>Η άρδευση βρίσκεται σε παύση</Text>
                    <Text style={styles.bodyText}>Υπόλοιπος χρόνος: {formatRemaining(demoRemainingSeconds)}</Text>
                    <Text style={styles.label}>Ελέγξτε τις βάνες πριν από τη συνέχιση</Text>
                    {assignedJunctions.map(junction => (
                      <View key={junction.id} style={styles.preparationValve}>
                        <Text style={styles.preparationValveName}>{junction.name}</Text>
                        {junction.sharedWithFields?.length ? <Text style={styles.muted}>Κοινή σύνδεση με: {junction.sharedWithFields.map(item => item.name).join(', ')}</Text> : null}
                      </View>
                    ))}
                    <Pressable
                      onPress={() => setDemoResumeConfirmed(value => !value)}
                      disabled={!assignedJunctions.length || saving}
                      style={[styles.preparationConfirm, demoResumeConfirmed && styles.preparationConfirmSelected]}
                    >
                      <View style={[styles.preparationCheck, demoResumeConfirmed && styles.preparationCheckSelected]}>
                        {demoResumeConfirmed ? <Text style={styles.preparationCheckMark}>✓</Text> : null}
                      </View>
                      <Text style={styles.preparationConfirmText}>Έχω ελέγξει και προετοιμάσει φυσικά τις παραπάνω βάνες.</Text>
                    </Pressable>
                    <View style={styles.actionRow}>
                      <ActionButton label="Συνέχιση" onPress={resumeDemoSimulation} disabled={!demoResumeConfirmed || !assignedJunctions.length || Boolean(activeDemoSimulation) || saving} loading={saving} />
                      <ActionButton label="Διακοπή" onPress={() => stopDemoSimulation(pausedDemoSimulation)} danger disabled={saving} />
                    </View>
                  </View>
                ) : activeDemoSimulation ? (
                  <View style={styles.statusCard}>
                    <Text style={styles.statusTitle}>Ο σταθμός χρησιμοποιείται από άλλο χωράφι</Text>
                    <Text style={styles.bodyText}>{dashboard?.fields?.find(item => item.id === activeDemoSimulation.field_id)?.name ?? 'Άλλο χωράφι'} · δοκιμή σε εξέλιξη.</Text>
                    <Text style={styles.evidenceNote}>Δεν εμφανίζονται χειριστήρια για λειτουργία που ανήκει σε άλλο χωράφι.</Text>
                  </View>
                ) : !demoLoading ? <Text style={styles.muted}>Δεν υπάρχει ενεργή δοκιμή για αυτό το χωράφι.</Text> : null}
              </Section>
              {!activeDemoSimulation && !pausedDemoSimulation ? (
                <Section title="Νέα χειροκίνητη άρδευση">
                  <Text style={styles.muted}>Η δοκιμή καταγράφει τη διάρκεια και τις συνδεδεμένες βάνες, χωρίς εντολή σε εξοπλισμό.</Text>
                  <Text style={styles.label}>Διάρκεια ποτίσματος</Text>
                  <View style={styles.durationPickers}>
                    <View style={styles.durationPickerColumn}>
                      <Text style={styles.durationPickerLabel}>Ώρες</Text>
                      <WheelPicker width={120} selectedValue={durationHours} onValueChange={value => {
                        setDurationHours(value);
                        if (value === 24) setDurationMins(0);
                      }} items={Array.from({ length: 25 }, (_, index) => ({ label: `${index} ώρες`, value: index }))} />
                    </View>
                    <View style={styles.durationPickerColumn}>
                      <Text style={styles.durationPickerLabel}>Λεπτά</Text>
                      <WheelPicker width={120} selectedValue={durationMins} onValueChange={setDurationMins} items={Array.from({ length: 60 }, (_, index) => ({ label: `${String(index).padStart(2, '0')} λεπτά`, value: index }))} />
                    </View>
                  </View>
                  <Text style={styles.durationSummary}>Συνολική διάρκεια: {manualDurationMinutes} λεπτά</Text>
                  <Text style={styles.label}>Χειροκίνητες βάνες προς προετοιμασία</Text>
                  <View style={styles.preparationList}>
                    {assignedJunctions.map(junction => (
                      <View key={junction.id} style={styles.preparationValve}>
                        <Text style={styles.preparationValveName}>{junction.name}</Text>
                        <Text style={styles.muted}>Χειροκίνητη βάνα · η θέση δεν παρακολουθείται.</Text>
                        {junction.sharedWithFields?.length ? <Text style={styles.warningText}>Κοινή με: {junction.sharedWithFields.map(item => item.name).join(', ')}.</Text> : null}
                      </View>
                    ))}
                  </View>
                  <Pressable onPress={() => setPreparationConfirmed(value => !value)} disabled={!assignedJunctions.length || saving} style={[styles.preparationConfirm, preparationConfirmed && styles.preparationConfirmSelected]}>
                    <View style={[styles.preparationCheck, preparationConfirmed && styles.preparationCheckSelected]}>
                      {preparationConfirmed ? <Text style={styles.preparationCheckMark}>✓</Text> : null}
                    </View>
                    <Text style={styles.preparationConfirmText}>Έχω ελέγξει τις συνδεδεμένες βάνες για αυτή τη δοκιμή.</Text>
                  </Pressable>
                  <Text style={styles.muted}>Η επιβεβαίωση είναι δήλωση χειριστή, όχι απόδειξη φυσικής θέσης ή ροής νερού.</Text>
                </Section>
              ) : null}
              </>
            ) : (
            <Section title="Τρέχουσα κατάσταση">
              {currentOperation ? (
                <View style={styles.statusCard}>
                  <Text style={styles.statusTitle}>{operationLabel(currentOperation, currentOperationStation?.operation?.status)}</Text>
                  <Text style={styles.bodyText}>Σταθμός: {currentOperationStation?.name ?? 'Άγνωστος'}</Text>
                  <Text style={styles.bodyText}>Έναρξη: {formatDateTime(currentOperation.started_at)}</Text>
                  <Text style={styles.bodyText}>Λήξη ασφαλείας/προγραμματισμένο όριο: {formatDateTime(currentOperation.stop_deadline_at)}</Text>
                  {currentOperation.schedule_id ? <Text style={styles.muted}>Προέλευση: προγραμματισμένο πότισμα</Text> : <Text style={styles.muted}>Προέλευση: χειροκίνητο αίτημα</Text>}
                  {currentOperation.status === 'running' && currentOperationStation?.operation?.status === 'start_confirmed_recent'
                    ? <Text style={styles.evidenceNote}>Η έναρξη επιβεβαιώθηκε πρόσφατα· αυτό δεν αποτελεί συνεχή επιβεβαίωση ροής νερού.</Text>
                    : <Text style={styles.evidenceNote}>Η τρέχουσα φυσική κατάσταση δεν μπορεί να θεωρηθεί επιβεβαιωμένη από παλαιότερη ή ελλιπή ένδειξη.</Text>}
                  {permissions.operate ? (
                    <>
                    {currentOperation.status === 'running' && !currentOperation.stop_intent ? (
                      <ActionButton
                        label="Παύση ποτίσματος"
                        secondary
                        onPress={requestPause}
                        disabled={saving}
                        loading={saving}
                      />
                    ) : null}
                    <ActionButton
                      label={currentOperation.status === 'starting' || currentOperation.status === 'running' ? 'Διακοπή ποτίσματος' : 'Διακοπή μη διαθέσιμη'}
                      onPress={requestStop}
                      disabled={!['starting', 'running'].includes(currentOperation.status) || Boolean(currentOperation.stop_intent) || saving}
                      danger
                      loading={saving}
                    />
                    {currentOperation.status === 'running' && !currentOperation.stop_intent ? (
                      <ActionButton
                        label="Παράταση διάρκειας"
                        secondary
                        onPress={openExtensionEditor}
                        disabled={!extensionReady || saving}
                      />
                    ) : null}
                    </>
                  ) : <Text style={styles.muted}>Χρειάζεται δικαίωμα Operator ή Manager για αίτημα διακοπής.</Text>}
                </View>
              ) : irrigation.status === 'station_busy' ? (
                <View style={styles.statusCard}>
                  <Text style={styles.statusTitle}>Ο σταθμός χρησιμοποιείται από άλλο χωράφι</Text>
                  <Text style={styles.bodyText}>Δεν είναι ασφαλές να ξεκινήσει δεύτερη λειτουργία στον ίδιο σταθμό.</Text>
                </View>
              ) : (
                <View style={styles.statusCard}>
                  <Text style={styles.statusTitle}>
                    {irrigation.status === 'unassigned' ? 'Δεν έχει οριστεί η φυσική σύνδεση του χωραφιού με σταθμό'
                      : irrigation.status === 'junction_missing' ? 'Δεν υπάρχουν συνδεδεμένες βάνες στο χωράφι'
                          : irrigation.status === 'scheduled' ? 'Υπάρχει προγραμματισμένο πότισμα'
                            : irrigation.status === 'starting' ? 'Το πρόγραμμα έχει ζητήσει έναρξη — αναμονή στοιχείων επιβεβαίωσης'
                              : irrigation.status === 'running' ? 'Το πρόγραμμα εμφανίζεται σε εξέλιξη, αλλά δεν υπάρχει διαθέσιμη εγγραφή λειτουργίας για επιβεβαίωση'
                                : irrigation.status === 'cancelling' ? 'Η ακύρωση του προγράμματος βρίσκεται σε εξέλιξη'
                                  : irrigation.status === 'held' ? 'Το πρόγραμμα βρίσκεται σε αναστολή'
                                    : irrigation.status === 'paused' ? 'Το πρόγραμμα βρίσκεται σε παύση'
                                      : 'Δεν υπάρχει ενεργή λειτουργία'}
                  </Text>
                  {assignedStation ? <Text style={styles.bodyText}>Σταθμός: {assignedStation.name}</Text> : null}
                  {irrigation.status === 'unassigned' && field?.junctions?.length ? (
                    <Text style={styles.muted}>Η σύνδεση του χωραφιού με σταθμό ορίζεται όταν συνδεθεί η πρώτη βάνα του χωραφιού.</Text>
                  ) : null}
                  {irrigation.nextSchedule ? <Text style={styles.bodyText}>Επόμενο πρόγραμμα: {formatDateTime(irrigation.nextSchedule.scheduled_at)}</Text> : null}
                  {irrigation.nextSchedule?.hold_reason ? <Text style={styles.muted}>Αιτία αναστολής: {irrigation.nextSchedule.hold_reason}</Text> : null}
                </View>
              )}
            </Section>
            )}
            {!demoMode && !currentOperation && irrigation.status !== 'station_busy' ? (
              <Section title="Νέα χειροκίνητη άρδευση">
                {startBlockers.length ? (
                  <View style={styles.blockers}>
                    <Text style={styles.blockerTitle}>Δεν είναι διαθέσιμη η εκκίνηση</Text>
                    {startBlockers.map((blocker, index) => <Text key={index} style={styles.blockerText}>• {blocker}</Text>)}
                  </View>
                ) : null}
                <Text style={styles.label}>Διάρκεια ποτίσματος</Text>
                <View style={styles.durationPickers}>
                  <View style={styles.durationPickerColumn}>
                    <Text style={styles.durationPickerLabel}>Ώρες</Text>
                    <WheelPicker width={120} selectedValue={durationHours} onValueChange={value => {
                      setDurationHours(value);
                      if (value === 24) setDurationMins(0);
                    }} items={Array.from({ length: 25 }, (_, index) => ({ label: `${index} ώρες`, value: index }))} />
                  </View>
                  <View style={styles.durationPickerColumn}>
                    <Text style={styles.durationPickerLabel}>Λεπτά</Text>
                    <WheelPicker width={120} selectedValue={durationMins} onValueChange={setDurationMins} items={Array.from({ length: 60 }, (_, index) => ({ label: `${String(index).padStart(2, '0')} λεπτά`, value: index }))} />
                  </View>
                </View>
                <Text style={styles.durationSummary}>Συνολική διάρκεια: {manualDurationMinutes} λεπτά</Text>
                <Text style={styles.label}>Βάνες που πρέπει να προετοιμαστούν</Text>
                <View style={styles.preparationList}>
                  {assignedJunctions.map(junction => (
                    <View key={junction.id} style={styles.preparationValve}>
                      <Text style={styles.preparationValveName}>{junction.name}</Text>
                      <Text style={styles.muted}>Χειροκίνητη βάνα · χωρίς ηλεκτρονική επιβεβαίωση θέσης</Text>
                      {junction.sharedWithFields?.length ? <Text style={styles.warningText}>Κοινή με: {junction.sharedWithFields.map(item => item.name).join(', ')}. Η πραγματική ροή δεν επιβεβαιώνεται ανά χωράφι.</Text> : null}
                    </View>
                  ))}
                </View>
                <Pressable onPress={() => setPreparationConfirmed(value => !value)} disabled={!assignedJunctions.length || saving} style={[styles.preparationConfirm, preparationConfirmed && styles.preparationConfirmSelected]}>
                  <View style={[styles.preparationCheck, preparationConfirmed && styles.preparationCheckSelected]}>
                    {preparationConfirmed ? <Text style={styles.preparationCheckMark}>✓</Text> : null}
                  </View>
                  <Text style={styles.preparationConfirmText}>Έχω ελέγξει και προετοιμάσει φυσικά όλες τις παραπάνω βάνες για το πότισμα αυτού του χωραφιού.</Text>
                </Pressable>
                <Text style={styles.muted}>Η επιβεβαίωση καταγράφει τη δήλωσή σας και τη συγκεκριμένη λίστα βανών. Δεν αποτελεί μέτρηση ή απόδειξη της πραγματικής θέσης τους.</Text>
              </Section>
            ) : null}
          </> : null}
          {activeTab === 'schedule' ? <>
            <Section title={`Προγράμματα επόμενων ${scheduleWindowHours} ωρών`}>
              {visibleSchedules.length ? visibleSchedules.map(schedule => (
                <View key={schedule.id} style={styles.scheduleCard}>
                  <View style={styles.scheduleHeader}>
                    <Text style={styles.scheduleTitle}>
                      {schedule.status === 'held' ? 'Σε αναστολή'
                        : schedule.status === 'paused' ? 'Σε παύση'
                          : schedule.status === 'starting' ? 'Έναρξη σε εξέλιξη'
                            : schedule.status === 'running' ? 'Έναρξη επιβεβαιωμένη'
                              : schedule.status === 'cancelling' ? 'Ακύρωση σε εξέλιξη'
                                : 'Προγραμματισμένο'}
                    </Text>
                    <Text style={styles.scheduleTime}>{formatDateTime(schedule.scheduled_at)}</Text>
                  </View>
                  <Text style={styles.bodyText}>{schedule.station?.name ?? 'Σταθμός'} · {formatDuration(schedule.remaining_duration_seconds ?? schedule.planned_duration_seconds)}</Text>
                  {schedule.hold_reason ? <Text style={styles.muted}>Αιτία: {schedule.hold_reason}</Text> : null}
                  {['pending', 'held'].includes(schedule.status)
                    && Date.parse(schedule.scheduled_at) <= Date.now()
                    && Date.parse(schedule.scheduled_end_at) > Date.now() ? (
                    permissions.operate ? (
                      preparingScheduleId === schedule.id ? (
                        <View style={styles.duePreparation}>
                          <Text style={styles.label}>Ελέγξτε τώρα όλες τις συνδεδεμένες βάνες</Text>
                          {assignedJunctions.length ? assignedJunctions.map(junction => (
                            <View key={junction.id} style={styles.preparationValve}>
                              <Text style={styles.preparationValveName}>{junction.name}</Text>
                              <Text style={styles.muted}>Χειροκίνητη βάνα · επιβεβαιώστε τη φυσική της κατάσταση επιτόπου</Text>
                              {junction.sharedWithFields?.length ? <Text style={styles.warningText}>Κοινή με: {junction.sharedWithFields.map(item => item.name).join(', ')}.</Text> : null}
                            </View>
                          )) : <Text style={styles.warningText}>Δεν υπάρχουν ενεργές βάνες συνδεδεμένες με αυτό το χωράφι.</Text>}
                          <Pressable
                            onPress={() => setSchedulePreparationConfirmed(value => !value)}
                            disabled={!assignedJunctions.length || saving}
                            style={[styles.preparationConfirm, schedulePreparationConfirmed && styles.preparationConfirmSelected]}
                          >
                            <View style={[styles.preparationCheck, schedulePreparationConfirmed && styles.preparationCheckSelected]}>
                              {schedulePreparationConfirmed ? <Text style={styles.preparationCheckMark}>✓</Text> : null}
                            </View>
                            <Text style={styles.preparationConfirmText}>Έχω ελέγξει και προετοιμάσει φυσικά όλες τις παραπάνω βάνες για αυτή την έναρξη τώρα.</Text>
                          </Pressable>
                          <ActionButton label="Επιβεβαίωση προετοιμασίας" onPress={() => prepareDueSchedule(schedule)} disabled={!assignedJunctions.length || !schedulePreparationConfirmed || saving} loading={saving} />
                          <ActionButton label="Πίσω" secondary onPress={() => { setPreparingScheduleId(null); setSchedulePreparationConfirmed(false); }} />
                          <Text style={styles.muted}>Η επιβεβαίωση καταγράφει τη δήλωσή σας, όχι τη θέση της βάνας. Η αντλία δεν θεωρείται ενεργή χωρίς ανεξάρτητη φυσική ανάδραση.</Text>
                        </View>
                      ) : (
                        <Pressable onPress={() => { setPreparingScheduleId(schedule.id); setSchedulePreparationConfirmed(false); }} style={styles.duePreparationAction}>
                          <Text style={styles.linkAction}>Ήρθε η ώρα · προετοιμασία βανών τώρα</Text>
                        </Pressable>
                      )
                    ) : <Text style={styles.muted}>Απαιτείται δικαίωμα Operator ή Manager για επιβεβαίωση φυσικής προετοιμασίας.</Text>
                  ) : null}
                  {['pending', 'held', 'paused'].includes(schedule.status) ? <Pressable onPress={() => openScheduleEditor(schedule)} disabled={saving} style={styles.duePreparationAction}><Text style={styles.linkAction}>Άνοιγμα λεπτομερειών και ενεργειών</Text></Pressable> : null}
                </View>
              )) : <Text style={styles.muted}>Δεν υπάρχουν ενεργά ή προγραμματισμένα ποτίσματα σε αυτό το χρονικό διάστημα.</Text>}
            </Section>

            {!permissions.schedules ? <Text style={styles.muted}>Η διαχείριση προγραμμάτων απαιτεί δικαίωμα διαχείρισης άρδευσης.</Text> : null}
          </> : null}
          </>
        ) : null}

        {mode === 'demo-start' ? (
          <Section title="Έναρξη χειροκίνητης άρδευσης">
            <Text style={styles.bodyText}>Χωράφι: {field.name}</Text>
            <Text style={styles.bodyText}>Σταθμός: {assignedStation?.name ?? '—'}</Text>
            <Text style={styles.label}>Διάρκεια ποτίσματος</Text>
            <View style={styles.durationPickers}>
              <View style={styles.durationPickerColumn}>
                <Text style={styles.durationPickerLabel}>Ώρες</Text>
                <WheelPicker width={120} selectedValue={durationHours} onValueChange={value => {
                  setDurationHours(value);
                  if (value === 24) setDurationMins(0);
                }} items={Array.from({ length: 25 }, (_, index) => ({ label: `${index} ώρες`, value: index }))} />
              </View>
              <View style={styles.durationPickerColumn}>
                <Text style={styles.durationPickerLabel}>Λεπτά</Text>
                <WheelPicker width={120} selectedValue={durationMins} onValueChange={setDurationMins} items={Array.from({ length: 60 }, (_, index) => ({ label: `${String(index).padStart(2, '0')} λεπτά`, value: index }))} />
              </View>
            </View>
            <Text style={styles.durationSummary}>Συνολική διάρκεια: {manualDurationMinutes} λεπτά</Text>
            <Text style={styles.label}>Χειροκίνητες βάνες προς προετοιμασία</Text>
            <View style={styles.preparationList}>
              {assignedJunctions.map(junction => (
                <View key={junction.id} style={styles.preparationValve}>
                  <Text style={styles.preparationValveName}>{junction.name}</Text>
                  <Text style={styles.muted}>Χειροκίνητη βάνα · η θέση δεν παρακολουθείται.</Text>
                  {junction.sharedWithFields?.length ? <Text style={styles.warningText}>Κοινή με: {junction.sharedWithFields.map(item => item.name).join(', ')}.</Text> : null}
                </View>
              ))}
            </View>
            <Pressable onPress={() => setPreparationConfirmed(value => !value)} disabled={!assignedJunctions.length || saving} style={[styles.preparationConfirm, preparationConfirmed && styles.preparationConfirmSelected]}>
              <View style={[styles.preparationCheck, preparationConfirmed && styles.preparationCheckSelected]}>
                {preparationConfirmed ? <Text style={styles.preparationCheckMark}>✓</Text> : null}
              </View>
              <Text style={styles.preparationConfirmText}>Έχω ελέγξει τις συνδεδεμένες βάνες για αυτή τη δοκιμή.</Text>
            </Pressable>
            <Text style={styles.muted}>Η επιβεβαίωση είναι δήλωση χειριστή, όχι απόδειξη φυσικής θέσης ή ροής νερού.</Text>
            <ActionButton label="Πίσω" secondary onPress={() => setMode('overview')} />
          </Section>
        ) : null}

        {mode === 'resume' ? (
          <Section title="Συνέχιση ποτίσματος">
            <Text style={styles.bodyText}>Χωράφι: {field.name}</Text>
            <Text style={styles.bodyText}>Σταθμός: {assignedStation?.name ?? '—'}</Text>
            <Text style={styles.bodyText}>Υπόλοιπος χρόνος: {formatDuration(currentOperation?.remaining_duration_seconds)}</Text>
            <Text style={styles.label}>Βάνες που πρέπει να προετοιμαστούν ξανά</Text>
            <View style={styles.preparationList}>
              {assignedJunctions.map(junction => (
                <View key={junction.id} style={styles.preparationValve}>
                  <Text style={styles.preparationValveName}>{junction.name}</Text>
                  <Text style={styles.muted}>Χειροκίνητη βάνα · χωρίς ηλεκτρονική επιβεβαίωση θέσης</Text>
                  {junction.sharedWithFields?.length ? <Text style={styles.warningText}>Κοινή με: {junction.sharedWithFields.map(item => item.name).join(', ')}. Η πραγματική ροή δεν επιβεβαιώνεται ανά χωράφι.</Text> : null}
                </View>
              ))}
            </View>
            <Pressable
              onPress={() => setPreparationConfirmed(value => !value)}
              disabled={!assignedJunctions.length || saving}
              style={[styles.preparationConfirm, preparationConfirmed && styles.preparationConfirmSelected]}
            >
              <View style={[styles.preparationCheck, preparationConfirmed && styles.preparationCheckSelected]}>
                {preparationConfirmed ? <Text style={styles.preparationCheckMark}>✓</Text> : null}
              </View>
              <Text style={styles.preparationConfirmText}>Έχω ελέγξει και προετοιμάσει ξανά φυσικά όλες τις παραπάνω βάνες για τη συνέχιση.</Text>
            </Pressable>
            <Text style={styles.muted}>Η προηγούμενη επιβεβαίωση δεν επαναχρησιμοποιείται μετά από διακοπή. Η νέα δήλωση δεν αποτελεί μέτρηση ή απόδειξη της πραγματικής θέσης τους.</Text>
            <ActionButton label="Αποστολή αιτήματος συνέχισης" onPress={resumeNow} disabled={!canSubmitResume || saving} loading={saving} />
            <ActionButton label="Πίσω" secondary onPress={() => setMode('overview')} />
          </Section>
        ) : null}

        {mode === 'start' ? (
          <Section title="Έναρξη ποτίσματος">
            <Text style={styles.bodyText}>Χωράφι: {field.name}</Text>
            <Text style={styles.bodyText}>Σταθμός: {assignedStation?.name ?? '—'}</Text>
            <Text style={styles.label}>Διάρκεια ποτίσματος</Text>
            <View style={styles.durationPickers}>
              <View style={styles.durationPickerColumn}>
                <Text style={styles.durationPickerLabel}>Ώρες</Text>
                <WheelPicker width={120} selectedValue={durationHours} onValueChange={value => {
                  setDurationHours(value);
                  if (value === 24) setDurationMins(0);
                }} items={Array.from({ length: 25 }, (_, index) => ({ label: `${index} ώρες`, value: index }))} />
              </View>
              <View style={styles.durationPickerColumn}>
                <Text style={styles.durationPickerLabel}>Λεπτά</Text>
                <WheelPicker width={120} selectedValue={durationMins} onValueChange={setDurationMins} items={Array.from({ length: 60 }, (_, index) => ({ label: `${String(index).padStart(2, '0')} λεπτά`, value: index }))} />
              </View>
            </View>
            <Text style={styles.durationSummary}>Συνολική διάρκεια: {manualDurationMinutes} λεπτά</Text>
            <Text style={styles.label}>Βάνες που πρέπει να προετοιμαστούν</Text>
            <View style={styles.preparationList}>
              {assignedJunctions.map(junction => (
                <View key={junction.id} style={styles.preparationValve}>
                  <Text style={styles.preparationValveName}>{junction.name}</Text>
                  <Text style={styles.muted}>Χειροκίνητη βάνα · χωρίς ηλεκτρονική επιβεβαίωση θέσης</Text>
                  {junction.sharedWithFields?.length ? <Text style={styles.warningText}>Κοινή με: {junction.sharedWithFields.map(item => item.name).join(', ')}. Η πραγματική ροή δεν επιβεβαιώνεται ανά χωράφι.</Text> : null}
                </View>
              ))}
            </View>
            <Pressable
              onPress={() => setPreparationConfirmed(value => !value)}
              disabled={!assignedJunctions.length || saving}
              style={[styles.preparationConfirm, preparationConfirmed && styles.preparationConfirmSelected]}
            >
              <View style={[styles.preparationCheck, preparationConfirmed && styles.preparationCheckSelected]}>
                {preparationConfirmed ? <Text style={styles.preparationCheckMark}>✓</Text> : null}
              </View>
              <Text style={styles.preparationConfirmText}>Έχω ελέγξει και προετοιμάσει φυσικά όλες τις παραπάνω βάνες για το πότισμα αυτού του χωραφιού.</Text>
            </Pressable>
            <Text style={styles.muted}>Η επιβεβαίωση καταγράφει τη δήλωσή σας και τη συγκεκριμένη λίστα βανών. Δεν αποτελεί μέτρηση ή απόδειξη της πραγματικής θέσης τους.</Text>
            <ActionButton label="Πίσω" secondary onPress={() => setMode('overview')} />
          </Section>
        ) : null}


        {mode === 'extend' ? (
          <Section title="Παράταση τρέχουσας λειτουργίας">
            <Text style={styles.bodyText}>Χωράφι: {field.name}</Text>
            <Text style={styles.bodyText}>Σταθμός: {currentOperationStation?.name ?? '—'}</Text>
            <Text style={styles.bodyText}>Τρέχον προγραμματισμένο όριο: {formatDateTime(currentOperation?.stop_deadline_at)}</Text>
            <Text style={styles.label}>Πρόσθετη διάρκεια (λεπτά)</Text>
            <TextInput value={extensionMinutes} onChangeText={value => {
              setExtensionMinutes(value);
              setExtensionResolution('none');
            }} keyboardType="number-pad" style={styles.input} />
            {extensionSafety ? (
              <Text style={styles.muted}>Μέγιστη συνολική διάρκεια σταθμού: {formatDuration(extensionSafety.maximum_runtime_seconds)}.</Text>
            ) : <Text style={styles.warningText}>Δεν υπάρχει προφίλ ασφαλείας για τον σταθμό.</Text>}
            {loadingExtensionSchedules ? (
              <View style={styles.loading}><ActivityIndicator color={Colors.primary} /><Text style={styles.muted}>Έλεγχος συγκρούσεων προγραμμάτων…</Text></View>
            ) : null}
            {extensionLockedConflicts.length ? (
              <View style={styles.blockers}>
                <Text style={styles.blockerTitle}>Υπάρχει μη επεξεργάσιμο πρόγραμμα στο διάστημα παράτασης.</Text>
                {extensionLockedConflicts.map(schedule => <Text key={schedule.id} style={styles.blockerText}>{formatDateTime(schedule.scheduled_at)} · {schedule.status}</Text>)}
              </View>
            ) : null}
            {extensionConflicts.length ? (
              <View style={styles.conflictBox}>
                <Text style={styles.blockerTitle}>Η παράταση συγκρούεται με επερχόμενα προγράμματα.</Text>
                <ChoiceRow
                  label="Διατήρηση των επερχόμενων προγραμμάτων — να μη γίνει παράταση"
                  selected={extensionResolution === 'keep_upcoming'}
                  onPress={() => setExtensionResolution('keep_upcoming')}
                />
                <ChoiceRow
                  label="Προτεραιότητα στην τρέχουσα λειτουργία και ορισμός νέας ώρας για κάθε πρόγραμμα"
                  selected={extensionResolution === 'prioritize_current'}
                  onPress={() => setExtensionResolution('prioritize_current')}
                />
                {extensionResolution === 'prioritize_current' ? extensionConflicts.map(schedule => {
                  const movedAt = extensionMoveTimes[schedule.id];
                  const fieldName = dashboard?.fields?.find(item => item.id === schedule.field_id)?.name ?? 'Άλλο χωράφι';
                  return (
                    <View key={schedule.id} style={styles.displacedSchedule}>
                      <Text style={styles.bodyText}>{fieldName} · {formatDateTime(schedule.scheduled_at)}</Text>
                      <View style={styles.dateActions}>
                        <ActionButton
                          label={movedAt ? movedAt.toLocaleDateString('el-GR') : 'Νέα ημερομηνία'}
                          secondary
                          onPress={() => {
                            setExtensionPickerScheduleId(schedule.id);
                            setExtensionPickerMode('date');
                          }}
                        />
                        <ActionButton
                          label={movedAt ? movedAt.toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit', hour12: false }) : 'Νέα ώρα'}
                          secondary
                          onPress={() => {
                            setExtensionPickerScheduleId(schedule.id);
                            setExtensionPickerMode('time');
                          }}
                        />
                      </View>
                    </View>
                  );
                }) : null}
                {extensionResolution === 'prioritize_current' && !extensionMovesComplete ? (
                  <Text style={styles.warningText}>Ορίστε νέα ώρα μετά το νέο όριο λειτουργίας για κάθε πρόγραμμα. Δεν γίνεται αυτόματη μετατόπιση.</Text>
                ) : null}
              </View>
            ) : null}
            {extensionPickerMode && extensionPickerSchedule ? (
              <DateTimePicker
                value={extensionPickerValue}
                mode={extensionPickerMode}
                display="default"
                onChange={(event, selected) => {
                  setExtensionPickerMode(null);
                  if (event.type === 'set' && selected) {
                    const next = new Date(extensionPickerValue);
                    if (extensionPickerMode === 'date') next.setFullYear(selected.getFullYear(), selected.getMonth(), selected.getDate());
                    else next.setHours(selected.getHours(), selected.getMinutes(), 0, 0);
                    setExtensionMoveTimes(current => ({ ...current, [extensionPickerScheduleId]: next }));
                  }
                }}
              />
            ) : null}
            <ActionButton
              label={extensionResolution === 'keep_upcoming' ? 'Διατήρηση προγραμμάτων — χωρίς παράταση' : 'Εφαρμογή παράτασης'}
              onPress={saveExtension}
              disabled={!extensionReady || saving || loadingExtensionSchedules}
              loading={saving}
            />
            <ActionButton label="Πίσω" secondary onPress={() => setMode('overview')} />
          </Section>
        ) : null}

        {mode === 'schedule' && editingSchedule?.status === 'paused' ? (
          <Section title="Πρόγραμμα σε παύση">
            <Text style={styles.bodyText}>Έναρξη: {formatDateTime(editingSchedule.scheduled_at)}</Text>
            <Text style={styles.bodyText}>Υπόλοιπος χρόνος: {formatDuration(editingSchedule.remaining_duration_seconds ?? editingSchedule.planned_duration_seconds)}</Text>
            <Text style={styles.muted}>Το πρόγραμμα διατηρείται σε παύση. Μπορείτε να το διακόψετε και να το αρχειοθετήσετε, αλλά όχι να διαγράψετε το ιστορικό του.</Text>
          </Section>
        ) : null}

        {mode === 'schedule' && editingSchedule?.status !== 'paused' ? (
          <Section title={editingSchedule ? 'Επεξεργασία προγράμματος' : 'Νέο πρόγραμμα'}>
            <Text style={styles.bodyText}>Χωράφι: {field.name}</Text>
            <Text style={styles.bodyText}>Σταθμός: {scheduleStation?.name ?? 'Δεν υπάρχει στατική σύνδεση'}</Text>
            <Text style={styles.label}>Αποθηκευμένα πρότυπα</Text>
            {templatesLoading ? <Text style={styles.muted}>Φόρτωση προτύπων…</Text> : scheduleTemplates.length ? (
              <View style={styles.scheduleActions}>
                {scheduleTemplates.map(template => (
                  <Pressable key={template.id} onPress={() => applyScheduleTemplate(template)} disabled={saving}>
                    <Text style={styles.linkAction}>{template.name} · {String(template.start_time).slice(0, 5)}–{String(template.end_time).slice(0, 5)}</Text>
                  </Pressable>
                ))}
              </View>
            ) : <Text style={styles.muted}>Δεν υπάρχουν αποθηκευμένα πρότυπα για αυτή τη φάρμα.</Text>}
            <Text style={styles.label}>Ημερομηνία και ώρα έναρξης</Text>
            <View style={styles.dateActions}>
              <ActionButton label={scheduleAt.toLocaleDateString('el-GR')} secondary onPress={openScheduleDatePicker} />
              <ActionButton label={scheduleAt.toLocaleTimeString('el-GR', { hour: '2-digit', minute: '2-digit', hour12: false })} secondary onPress={openScheduleTimePicker} />
            </View>
            {Platform.OS !== 'android' && datePickerMode ? (
              <DateTimePicker
                value={scheduleAt}
                mode={datePickerMode}
                display="spinner"
                onChange={(event, selected) => {
                  if (event.type === 'set' && selected) {
                    const next = new Date(scheduleAt);
                    if (datePickerMode === 'date') next.setFullYear(selected.getFullYear(), selected.getMonth(), selected.getDate());
                    else next.setHours(selected.getHours(), selected.getMinutes(), 0, 0);
                    setScheduleAt(next);
                    setOperationResolution('none');
                  }
                  if (event.type === 'dismissed') setDatePickerMode(null);
                }}
              />
            ) : null}
            <Text style={styles.label}>Διάρκεια ποτίσματος</Text>
            <View style={styles.durationPickers}>
              <View style={styles.durationPickerColumn}>
                <Text style={styles.durationPickerLabel}>Ώρες</Text>
                <WheelPicker
                  width={120}
                  selectedValue={scheduleDurationHours}
                  onValueChange={setScheduleDurationHours}
                  items={Array.from({ length: scheduleHourLimit + 1 }, (_, index) => ({ label: `${index} ώρες`, value: index }))}
                />
              </View>
              <View style={styles.durationPickerColumn}>
                <Text style={styles.durationPickerLabel}>Λεπτά</Text>
                <WheelPicker
                  width={120}
                  selectedValue={scheduleDurationMins}
                  onValueChange={setScheduleDurationMins}
                  items={Array.from({ length: 60 }, (_, index) => ({ label: `${String(index).padStart(2, '0')} λεπτά`, value: index }))}
                />
              </View>
            </View>
            <Text style={styles.durationSummary}>Συνολική διάρκεια: {scheduleMinutes} λεπτά</Text>
            <Text style={styles.scheduleEndSummary}>Λήξη: {new Date(scheduleEnd).toLocaleString('el-GR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}</Text>
            {!scheduleStation ? <Text style={styles.warningText}>Το χωράφι δεν έχει στατική σύνδεση με πομόνα.</Text> : null}
            {!scheduleJunctions.length ? <Text style={styles.warningText}>Δεν υπάρχουν ενεργές χειροκίνητες βάνες συνδεδεμένες με αυτό το χωράφι.</Text> : null}
            <Text style={styles.label}>Βάνες που θα χρειαστεί να ελέγξετε όταν έρθει η ώρα</Text>
            <View style={styles.preparationList}>
              {scheduleJunctions.map(junction => (
                <View key={junction.id} style={styles.preparationValve}>
                  <Text style={styles.preparationValveName}>{junction.name}</Text>
                  <Text style={styles.muted}>Χειροκίνητη βάνα · η θέση δεν παρακολουθείται ηλεκτρονικά</Text>
                  {junction.sharedWithFields?.length ? <Text style={styles.warningText}>Κοινή με: {junction.sharedWithFields.map(item => item.name).join(', ')}. Η πραγματική ροή δεν επιβεβαιώνεται ανά χωράφι.</Text> : null}
                </View>
              ))}
            </View>
            <Text style={styles.muted}>Η αποθήκευση δεν αποτελεί επιβεβαίωση φυσικής προετοιμασίας. Όταν φτάσει η ώρα, ανοίξτε ξανά το φύλλο άρδευσης, ελέγξτε επιτόπου τις βάνες και επιβεβαιώστε τις τότε. Η αυτόματη εκτέλεση δεν είναι ενεργοποιημένη σε αυτό το περιβάλλον· η αποθήκευση ή η επιβεβαίωση δεν θα ξεκινήσει από μόνη της την αντλία. Κάθε αλλαγή στις συνδέσεις θα ελεγχθεί ξανά.</Text>
            {scheduleStation && !scheduleStation.safetySettings ? (
              <Text style={styles.warningText}>Δεν υπάρχει προφίλ ασφαλείας. Το πρόγραμμα μπορεί να αποθηκευτεί, αλλά ο scheduler θα το θέσει σε αναστολή όταν φτάσει η ώρα εκτέλεσης.</Text>
            ) : null}
            {hasOperationConflict ? (
              <View style={styles.conflictBox}>
                <Text style={styles.blockerTitle}>Το πρόγραμμα συμπίπτει με ενεργή λειτουργία του σταθμού.</Text>
                <Text style={styles.bodyText}>Πρέπει να επιλέξετε πότε θα ζητηθεί η διακοπή της τρέχουσας λειτουργίας.</Text>
                <ChoiceRow label="Διακοπή τώρα" selected={operationResolution === 'stop_now'} onPress={() => setOperationResolution('stop_now')} />
                {deferredStopAllowed ? (
                  <ChoiceRow label="Συνέχιση μέχρι την έναρξη του νέου προγράμματος" selected={operationResolution === 'stop_at_schedule_start'} onPress={() => setOperationResolution('stop_at_schedule_start')} />
                ) : null}
                {scheduleConflictBlocked ? <Text style={styles.warningText}>Η τρέχουσα κατάσταση δεν υποστηρίζει ασφαλή αυτόματη επίλυση αυτής της σύγκρουσης. Ελέγξτε πρώτα τον σταθμό.</Text> : null}
              </View>
            ) : null}
          </Section>
        ) : null}
      </BottomSheetScrollView>
      {(mode === 'overview' && ['instant', 'schedule'].includes(activeTab)) || ['start', 'demo-start', 'schedule'].includes(mode) ? (
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <View style={styles.footerActions}>
            {mode === 'schedule' && editingSchedule && ['pending', 'held', 'paused'].includes(editingSchedule.status) ? <ScheduleStopAction farmId={farmId} schedule={editingSchedule} onComplete={complete} compact disabled={saving} /> : null}
            {!(mode === 'schedule' && editingSchedule?.status === 'paused') ? (
              <View style={styles.splitAction}>
                <Pressable onPress={mode === 'schedule' ? saveSchedule : mode === 'overview' && activeTab === 'schedule' ? () => openScheduleEditor(null) : mode === 'start' ? startNow : mode === 'demo-start' ? startDemoSimulation : demoMode ? startDemoSimulation : startNow} disabled={saving || (mode === 'schedule' ? !scheduleCanSave : mode === 'overview' && activeTab === 'schedule' ? !permissions.schedules || !permissions.operate : mode === 'start' ? !canSubmitStart : mode === 'demo-start' ? !demoCanSubmitStart : demoMode ? !demoCanSubmitStart : !canSubmitStart)} style={[styles.primaryAction, mode !== 'schedule' && styles.primaryActionSolo, (saving || (mode === 'schedule' ? !scheduleCanSave : mode === 'overview' && activeTab === 'schedule' ? !permissions.schedules || !permissions.operate : mode === 'start' ? !canSubmitStart : mode === 'demo-start' ? !demoCanSubmitStart : demoMode ? !demoCanSubmitStart : !canSubmitStart)) && styles.disabledButton]}>
                  {saving ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.primaryActionText}>{mode === 'schedule' ? 'Αποθήκευση' : mode === 'overview' && activeTab === 'schedule' ? 'Νέο πρόγραμμα' : 'Έναρξη'}</Text>}
                </Pressable>
                {mode === 'schedule' ? <Pressable onPress={() => setShowMoreActions(value => !value)} style={styles.moreAction} accessibilityRole="button" accessibilityLabel="Περισσότερες ενέργειες"><Text style={styles.moreActionText}>⌄</Text></Pressable> : null}
              </View>
            ) : null}
          </View>
          {showMoreActions && mode === 'schedule' ? (
            <View style={styles.moreMenu}>
              {templatePromptVisible ? <>
                <Text style={styles.label}>Όνομα προτύπου</Text>
                <TextInput value={templateName} onChangeText={setTemplateName} placeholder="π.χ. Overnight" maxLength={80} style={styles.input} />
                <ActionButton label="Αποθήκευση προτύπου" secondary onPress={async () => { const saved = await saveScheduleTemplate(); if (saved) { setTemplatePromptVisible(false); setShowMoreActions(false); } }} disabled={!templateName.trim() || !scheduleValid || saving} loading={saving} />
              </> : <Pressable onPress={() => setTemplatePromptVisible(true)} style={styles.moreMenuItem}><Text style={styles.linkAction}>Αποθήκευση ως πρότυπο</Text></Pressable>}
            </View>
          ) : null}
        </View>
      ) : null}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  sheetBackground: { backgroundColor: Colors.white },
  sheetLayout: { flex: 1, minHeight: 0 },
  scrollArea: { flex: 1 },

  tabs: { flexDirection: 'row', gap: 6, backgroundColor: Colors.background, padding: 4, borderRadius: 12, marginBottom: 14 },
  tab: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 9, paddingHorizontal: 8 },
  activeTab: { backgroundColor: Colors.white, shadowColor: Colors.text, shadowOpacity: 0.08, shadowRadius: 3, elevation: 1 },
  tabText: { color: Colors.subtle, fontSize: 12, fontWeight: '700' },
  activeTabText: { color: Colors.primary, fontWeight: '800' },
  footer: { paddingHorizontal: 18, paddingTop: 8, borderTopWidth: 1, borderTopColor: Colors.background, backgroundColor: Colors.white },
  footerActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  splitAction: { flex: 1, flexDirection: 'row', gap: 2 },
  primaryAction: { flex: 1, minHeight: 48, borderTopLeftRadius: 11, borderBottomLeftRadius: 11, backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center' },
  primaryActionSolo: { borderRadius: 11 },
  primaryActionText: { color: Colors.white, fontSize: 14, fontWeight: '800' },
  moreAction: { width: 52, minHeight: 48, borderTopRightRadius: 11, borderBottomRightRadius: 11, backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center' },
  moreActionText: { color: Colors.white, fontSize: 22, fontWeight: '800' },
  moreMenu: { padding: 12, backgroundColor: Colors.background, borderRadius: 11, marginTop: 7 },
  moreMenuItem: { minHeight: 36, justifyContent: 'center' },
  handle: { backgroundColor: Colors.subtle },
  content: { paddingHorizontal: 18, paddingBottom: 16 },
  header: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 14 },
  headerText: { flex: 1 },
  title: { color: Colors.text, fontSize: 20, fontWeight: '800' },
  subtitle: { color: Colors.subtle, fontSize: 12, marginTop: 4 },
  closeButton: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.background },
  closeText: { color: Colors.text, fontSize: 24, lineHeight: 27 },
  section: { marginBottom: 18 },
  sectionTitle: { color: Colors.text, fontSize: 14, fontWeight: '800', marginBottom: 9 },
  statusCard: { backgroundColor: Colors.background, borderRadius: 13, padding: 14, gap: 6 },
  statusTitle: { color: Colors.text, fontSize: 14, fontWeight: '800' },
  bodyText: { color: Colors.text, fontSize: 12, lineHeight: 18 },
  muted: { color: Colors.subtle, fontSize: 11, lineHeight: 16, marginTop: 4 },
  evidenceNote: { color: Colors.warning, fontSize: 11, lineHeight: 16, marginTop: 4 },
  notice: { backgroundColor: Colors.info + '18', borderRadius: 10, padding: 11, marginBottom: 12 },
  noticeText: { color: Colors.text, fontSize: 12, lineHeight: 18 },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  scheduleCard: { borderWidth: 1, borderColor: Colors.background, borderRadius: 11, padding: 12, marginBottom: 8 },
  duePreparation: { marginTop: 10, padding: 10, borderRadius: 10, backgroundColor: Colors.background },
  duePreparationAction: { marginTop: 10, paddingVertical: 8 },
  scheduleHeader: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  scheduleTitle: { color: Colors.text, fontSize: 12, fontWeight: '800', flex: 1 },
  scheduleTime: { color: Colors.subtle, fontSize: 10 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  scheduleActions: { flexDirection: 'row', gap: 18, marginTop: 10 },
  linkAction: { color: Colors.primary, fontSize: 12, fontWeight: '800' },
  cancelAction: { color: Colors.danger, fontSize: 12, fontWeight: '800' },
  blockers: { backgroundColor: Colors.warning + '18', borderRadius: 10, padding: 11, marginTop: 10, marginBottom: 10 },
  blockerTitle: { color: Colors.text, fontSize: 12, fontWeight: '800', marginBottom: 4 },
  blockerText: { color: Colors.text, fontSize: 11, lineHeight: 16, marginTop: 3 },
  warningText: { color: Colors.danger, fontSize: 11, lineHeight: 16, marginTop: 8 },
  actionButton: { backgroundColor: Colors.primary, borderRadius: 11, paddingVertical: 13, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', minHeight: 44, marginTop: 8 },
  secondaryButton: { backgroundColor: Colors.background },
  dangerButton: { backgroundColor: Colors.danger },
  actionText: { color: Colors.white, fontSize: 12, fontWeight: '800' },
  secondaryText: { color: Colors.primary },
  disabledButton: { opacity: 0.42 },
  pressed: { opacity: 0.78 },
  label: { color: Colors.text, fontSize: 11, fontWeight: '800', marginTop: 12, marginBottom: 5 },
  input: { borderWidth: 1, borderColor: Colors.offline, borderRadius: 10, padding: 12, color: Colors.text, fontSize: 14, backgroundColor: Colors.white },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 12 },
  preparationList: { borderWidth: 1, borderColor: Colors.background, borderRadius: 10, paddingHorizontal: 11, marginTop: 4 },
  preparationValve: { paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: Colors.background },
  preparationValveName: { color: Colors.text, fontSize: 12, fontWeight: '800' },
  preparationConfirm: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, borderWidth: 1, borderColor: Colors.offline, borderRadius: 10, padding: 11, marginTop: 12 },
  preparationConfirmSelected: { borderColor: Colors.primary, backgroundColor: Colors.primary + '10' },
  preparationCheck: { width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, borderColor: Colors.subtle, alignItems: 'center', justifyContent: 'center' },
  preparationCheckSelected: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  preparationCheckMark: { color: Colors.white, fontSize: 13, fontWeight: '900' },
  preparationConfirmText: { flex: 1, color: Colors.text, fontSize: 12, lineHeight: 18 },
  dateActions: { flexDirection: 'row', gap: 8 },
  durationPickers: { flexDirection: 'row', justifyContent: 'center', gap: 14, marginTop: 4, marginBottom: 4 },
  durationPickerColumn: { alignItems: 'center', width: 120 },
  durationPickerLabel: { color: Colors.subtle, fontSize: 11, fontWeight: '700', marginBottom: 4 },
  durationSummary: { color: Colors.primary, fontSize: 12, fontWeight: '800', textAlign: 'center', marginTop: 6 },
  scheduleEndSummary: { color: Colors.subtle, fontSize: 11, textAlign: 'center', marginTop: 3 },
  conflictBox: { backgroundColor: Colors.warning + '18', borderRadius: 11, padding: 12, marginTop: 12 },
  displacedSchedule: { borderTopWidth: 1, borderTopColor: Colors.white, paddingTop: 9, marginTop: 8 },
  choiceRow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 9 },
  choiceSelected: { opacity: 1 },
  disabledChoice: { opacity: 0.4 },
  radio: { width: 17, height: 17, borderRadius: 9, borderWidth: 1.5, borderColor: Colors.subtle },
  radioSelected: { borderColor: Colors.primary, backgroundColor: Colors.primary },
  choiceText: { color: Colors.text, fontSize: 12, flex: 1 },
});
