import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Colors } from '../constants/colors';
import { useUserPreferences } from '../context/UserPreferencesContext';

function Section({ title, children }) {
  return <View style={styles.section}><Text style={styles.sectionTitle}>{title}</Text><View style={styles.card}>{children}</View></View>;
}

function SettingRow({ title, description, value, onValueChange, last = false }) {
  return (
    <View style={[styles.settingRow, !last && styles.rowBorder]}>
      <View style={styles.settingCopy}><Text style={styles.settingTitle}>{title}</Text>{description ? <Text style={styles.note}>{description}</Text> : null}</View>
      <Switch value={Boolean(value)} onValueChange={onValueChange} trackColor={{ false: Colors.offline, true: Colors.primary }} thumbColor={Colors.white} />
    </View>
  );
}

function ThresholdInput({ value, onSave }) {
  const [text, setText] = useState(String(value ?? 24));
  useEffect(() => setText(String(value ?? 24)), [value]);
  return <TextInput
    style={styles.input}
    value={text}
    onChangeText={setText}
    onEndEditing={() => {
      const number = Number.parseInt(text, 10);
      if (Number.isInteger(number) && number > 0) onSave(Math.min(168, number));
      else setText(String(value ?? 24));
    }}
    keyboardType="number-pad"
    returnKeyType="done"
  />;
}

export default function AppPreferencesScreen() {
  const router = useRouter();
  const { preferences, updatePreference } = useUserPreferences();
  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
        <Text style={styles.title}>Προτιμήσεις εφαρμογής</Text>
        <Text style={styles.subtitle}>Προσωπικές ρυθμίσεις εμφάνισης και πληροφόρησης.</Text>

        <Section title="ΕΝΔΕΙΞΕΙΣ ΑΡΧΙΚΗΣ">
          <SettingRow title="Θερμοκρασία" value={preferences.show_temperature} onValueChange={value => updatePreference('show_temperature', value)} />
          <SettingRow title="Υγρασία" value={preferences.show_humidity} onValueChange={value => updatePreference('show_humidity', value)} />
          <SettingRow title="Ταχύτητα ανέμου" value={preferences.show_wind} onValueChange={value => updatePreference('show_wind', value)} />
          <SettingRow title="Βροχή" value={preferences.show_rain} onValueChange={value => updatePreference('show_rain', value)} last />
        </Section>

        <Section title="ΚΑΙΡΟΣ">
          <SettingRow title="Εμφάνιση καιρού" description="Εμφάνιση πρόβλεψης καιρού στην αρχική οθόνη." value={preferences.weather_enabled} onValueChange={value => updatePreference('weather_enabled', value)} last />
        </Section>

        <Section title="ΠΑΡΑΘΥΡΟ ΠΡΟΓΡΑΜΜΑΤΩΝ">
          <View style={styles.windowRow}>
            <View style={styles.settingCopy}>
              <Text style={styles.settingTitle}>Επόμενα προγράμματα (ώρες)</Text>
              <Text style={styles.note}>Επίλεξε πόσες ώρες προγραμμάτων θα εμφανίζονται στην αρχική.</Text>
            </View>
            <ThresholdInput value={preferences.schedule_window_hours} onSave={value => updatePreference('schedule_window_hours', value)} />
          </View>
          <Text style={styles.footnote}>Οι ρυθμίσεις αποθηκεύονται σε αυτή τη συσκευή. Τα όρια ασφαλείας και οι κανόνες λειτουργίας ορίζονται ξεχωριστά σε επίπεδο σταθμού.</Text>
        </Section>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 40 },
  back: { color: Colors.primary, fontWeight: '700', marginBottom: 12 },
  title: { color: Colors.text, fontSize: 24, fontWeight: '800' },
  subtitle: { color: Colors.subtle, fontSize: 12, marginTop: 5, marginBottom: 20 },
  section: { marginBottom: 20 },
  sectionTitle: { color: Colors.subtle, fontSize: 11, fontWeight: '800', letterSpacing: 0.8, marginBottom: 8, marginLeft: 4 },
  card: { backgroundColor: Colors.white, borderRadius: 14, paddingHorizontal: 14, elevation: 1 },
  settingRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: Colors.background },
  settingCopy: { flex: 1, gap: 3 },
  settingTitle: { color: Colors.text, fontSize: 13, fontWeight: '700' },
  note: { color: Colors.subtle, fontSize: 11, lineHeight: 16 },
  windowRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 },
  input: { width: 64, color: Colors.primary, fontSize: 15, fontWeight: '800', textAlign: 'center', backgroundColor: Colors.background, borderRadius: 9, paddingVertical: 9 },
  footnote: { color: Colors.subtle, fontSize: 10, lineHeight: 15, paddingHorizontal: 2, paddingBottom: 13 },
});
