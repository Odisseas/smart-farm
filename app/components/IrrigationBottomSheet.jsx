import { View, Text, StyleSheet, TouchableOpacity, FlatList, Platform } from 'react-native';
import { useCallback, useRef, useMemo, useState } from 'react';
import BottomSheet, { BottomSheetView, BottomSheetBackdrop } from '@gorhom/bottom-sheet';
// import DateTimePicker from '@react-native-community/datetimepicker';
import { Colors } from '../constants/colors';
// import { setRelayState } from '../lib/api';
// import { supabase } from '../lib/supabase';

// export default function IrrigationBottomSheet({ sheetRef, station, fields, currentFieldId, onComplete }) {
//   const snapPoints = useMemo(() => ['50%', '85%'], []);
//   const [selectedFieldId, setSelectedFieldId] = useState(currentFieldId ?? null);
//   const [mode, setMode] = useState('select'); // 'select' | 'schedule'
//   const [startDate, setStartDate] = useState(new Date());
//   const [stopDate, setStopDate] = useState(new Date(Date.now() + 2 * 60 * 60 * 1000)); // 2hrs from now
//   const [showStartPicker, setShowStartPicker] = useState(false);
//   const [showStopPicker, setShowStopPicker] = useState(false);
//   const [loading, setLoading] = useState(false);

//   const renderBackdrop = useCallback(
//     props => <BottomSheetBackdrop {...props} disappearsOnIndex={-1} appearsOnIndex={0} />,
//     []
//   );

//   async function handleStartNow() {
//     if (!selectedFieldId) return;
//     setLoading(true);
//     const success = await setRelayState(station.id, selectedFieldId, true);
//     setLoading(false);
//     if (success) {
//       sheetRef.current?.close();
//       onComplete?.();
//     }
//   }

//   async function handleSchedule() {
//     if (!selectedFieldId) return;
//     setLoading(true);

//     const { error } = await supabase
//       .from('irrigation_schedules')
//       .insert({
//         field_id: selectedFieldId,
//         station_id: station.id,
//         scheduled_at: startDate.toISOString(),
//         duration_minutes: Math.round((stopDate - startDate) / 60000),
//         repeat: 'none',
//         active: true,
//       });

//     setLoading(false);
//     if (!error) {
//       sheetRef.current?.close();
//       onComplete?.();
//     }
//   }

//   function formatDateTime(date) {
//     return date.toLocaleString([], {
//       month: 'short',
//       day: 'numeric',
//       hour: '2-digit',
//       minute: '2-digit',
//     });
//   }

//   return (
//     <BottomSheet
//       ref={sheetRef}
//       index={-1}
//       snapPoints={snapPoints}
//       enablePanDownToClose
//       backdropComponent={renderBackdrop}
//       backgroundStyle={{ backgroundColor: Colors.white }}
//       handleIndicatorStyle={{ backgroundColor: Colors.subtle }}
//     >
//       <BottomSheetView style={styles.container}>

//         {/* Header */}
//         <Text style={styles.title}>💧 Irrigation Control</Text>
//         <Text style={styles.subtitle}>
//           Station: {station?.name ?? 'Unknown'}
//         </Text>

//         {/* Mode Toggle */}
//         <View style={styles.modeRow}>
//           <TouchableOpacity
//             style={[styles.modeButton, mode === 'select' && styles.modeButtonActive]}
//             onPress={() => setMode('select')}
//           >
//             <Text style={[styles.modeButtonText, mode === 'select' && styles.modeButtonTextActive]}>
//               Start Now
//             </Text>
//           </TouchableOpacity>
//           <TouchableOpacity
//             style={[styles.modeButton, mode === 'schedule' && styles.modeButtonActive]}
//             onPress={() => setMode('schedule')}
//           >
//             <Text style={[styles.modeButtonText, mode === 'schedule' && styles.modeButtonTextActive]}>
//               Schedule
//             </Text>
//           </TouchableOpacity>
//         </View>

//         {/* Field Selection */}
//         <Text style={styles.sectionLabel}>Which field is the hose pointed at?</Text>
//         <FlatList
//           data={fields}
//           keyExtractor={f => f.id}
//           scrollEnabled={false}
//           renderItem={({ item }) => (
//             <TouchableOpacity
//               style={[styles.fieldRow, selectedFieldId === item.id && styles.fieldRowSelected]}
//               onPress={() => setSelectedFieldId(item.id)}
//             >
//               <View style={[styles.fieldRadio, selectedFieldId === item.id && styles.fieldRadioSelected]} />
//               <View>
//                 <Text style={styles.fieldName}>{item.name}</Text>
//                 <Text style={styles.fieldCrop}>{item.crop_type}</Text>
//               </View>
//             </TouchableOpacity>
//           )}
//         />

//         {/* Schedule Options */}
//         {mode === 'schedule' && (
//           <View style={styles.scheduleSection}>
//             <TouchableOpacity
//               style={styles.dateRow}
//               onPress={() => setShowStartPicker(true)}
//             >
//               <Text style={styles.dateLabel}>🕐 Start</Text>
//               <Text style={styles.dateValue}>{formatDateTime(startDate)}</Text>
//             </TouchableOpacity>

//             <TouchableOpacity
//               style={styles.dateRow}
//               onPress={() => setShowStopPicker(true)}
//             >
//               <Text style={styles.dateLabel}>🛑 Stop</Text>
//               <Text style={styles.dateValue}>{formatDateTime(stopDate)}</Text>
//             </TouchableOpacity>

//             {showStartPicker && (
//               <DateTimePicker
//                 value={startDate}
//                 mode="datetime"
//                 onChange={(e, date) => { setShowStartPicker(false); if (date) setStartDate(date); }}
//               />
//             )}

//             {showStopPicker && (
//               <DateTimePicker
//                 value={stopDate}
//                 mode="datetime"
//                 onChange={(e, date) => { setShowStopPicker(false); if (date) setStopDate(date); }}
//               />
//             )}
//           </View>
//         )}

//         {/* Action Button */}
//         <TouchableOpacity
//           style={[
//             styles.actionButton,
//             !selectedFieldId && styles.actionButtonDisabled
//           ]}
//           onPress={mode === 'schedule' ? handleSchedule : handleStartNow}
//           disabled={!selectedFieldId || loading}
//         >
//           <Text style={styles.actionButtonText}>
//             {loading ? 'Please wait...' : mode === 'schedule' ? '📅 Save Schedule' : '💧 Start Irrigation'}
//           </Text>
//         </TouchableOpacity>

//       </BottomSheetView>
//     </BottomSheet>
//   );
// }

export default function IrrigationBottomSheet({ sheetRef }) {
  const snapPoints = useMemo(() => ['50%'], []);

  return (
    <BottomSheet
      ref={sheetRef}
      index={0}
      snapPoints={snapPoints}
      enablePanDownToClose
      backgroundStyle={{ backgroundColor: 'yellow' }}
      style={{ zIndex: 999 }}
    >
      <View style={{ 
        flex: 1, 
        backgroundColor: 'yellow',
        padding: 24,
        zIndex: 999,
      }}>
        <Text style={{ fontSize: 24, color: 'black' }}>HELLO</Text>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 24,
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