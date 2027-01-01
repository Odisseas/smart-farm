import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useRootNavigationState, useLocalSearchParams } from 'expo-router';
import { Colors } from '../constants/colors';
import { useFarm } from '../context/FarmContext';

function getDeviceTimezone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

export default function FarmsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const rootNavigationState = useRootNavigationState();
  const { farms, activeFarm, loading, error, refreshFarms, selectFarm, createFarm } = useFarm();
  const [pendingFarmId, setPendingFarmId] = useState(null);
  const [showCreate, setShowCreate] = useState(params.create === '1');
  const [name, setName] = useState('');
  const [timezone, setTimezone] = useState(getDeviceTimezone());
  const [countryCode, setCountryCode] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);

  useEffect(() => {
    if (params.create === '1') setShowCreate(true);
  }, [params.create]);

  useEffect(() => {
    if (!loading && !error && farms.length === 0) setShowCreate(true);
  }, [loading, error, farms.length]);

  useEffect(() => {
    if (!pendingFarmId || activeFarm?.id !== pendingFarmId || !rootNavigationState?.key) return;
    router.replace('/');
    setPendingFarmId(null);
  }, [pendingFarmId, activeFarm?.id, rootNavigationState?.key, router]);

  async function handleSelect(farmId) {
    const result = await selectFarm(farmId);
    if (result.error) {
      setFormError(result.error);
      return;
    }
    setPendingFarmId(result.data.id);
  }

  async function handleCreate() {
    setSaving(true);
    setFormError(null);
    const result = await createFarm({ name, timezone, countryCode });
    setSaving(false);

    if (result.error) {
      setFormError(result.error);
      return;
    }

    setPendingFarmId(result.data.id);
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <Text style={styles.eyebrow}>SMART FARM</Text>
            <Text style={styles.title}>Οι εκμεταλλεύσεις σας</Text>
            <Text style={styles.subtitle}>
              Επιλέξτε την εκμετάλλευση που θέλετε να διαχειριστείτε ή δημιουργήστε μία νέα.
            </Text>
          </View>
          <Pressable style={styles.invitationLink} onPress={() => router.push('/invitations')}>
            <Text style={styles.invitationLinkText}>Έχεις πρόσκληση σε εκμετάλλευση; Δες τις προσκλήσεις σου ›</Text>
          </Pressable>

          {loading ? (
            <View style={styles.loading}>
              <ActivityIndicator size="large" color={Colors.primary} />
              <Text style={styles.muted}>Φόρτωση εκμεταλλεύσεων…</Text>
            </View>
          ) : (
            <>
              {error ? (
                <View>
                  <Text style={styles.error}>{error}</Text>
                  <Pressable style={styles.secondaryButton} onPress={() => refreshFarms()}>
                    <Text style={styles.secondaryButtonText}>Επανάληψη</Text>
                  </Pressable>
                </View>
              ) : null}

              {!error ? farms.map(farm => {
                const selected = farm.id === activeFarm?.id;
                return (
                  <Pressable
                    key={farm.id}
                    onPress={() => handleSelect(farm.id)}
                    style={[styles.farmCard, selected && styles.farmCardSelected]}
                  >
                    <View style={styles.farmCardText}>
                      <Text style={styles.farmName}>{farm.name}</Text>
                      <Text style={styles.farmMeta}>
                        {farm.timezone}{farm.country_code ? ` · ${farm.country_code}` : ''}
                      </Text>
                    </View>
                    <Text style={styles.farmAction}>{selected ? 'Επιλεγμένη' : 'Άνοιγμα'}</Text>
                  </Pressable>
                );
              }) : null}

              {!error && !showCreate ? (
                <Pressable style={styles.secondaryButton} onPress={() => setShowCreate(true)}>
                  <Text style={styles.secondaryButtonText}>+ Νέα εκμετάλλευση</Text>
                </Pressable>
              ) : !error ? (
                <View style={styles.formCard}>
                  <Text style={styles.formTitle}>Νέα εκμετάλλευση</Text>

                  <Text style={styles.label}>Όνομα</Text>
                  <TextInput
                    value={name}
                    onChangeText={setName}
                    placeholder="π.χ. Οικογενειακό κτήμα"
                    placeholderTextColor={Colors.subtle}
                    style={styles.input}
                    maxLength={120}
                  />

                  <Text style={styles.label}>Ζώνη ώρας</Text>
                  <TextInput
                    value={timezone}
                    onChangeText={setTimezone}
                    placeholder="Europe/Athens"
                    placeholderTextColor={Colors.subtle}
                    style={styles.input}
                    autoCapitalize="none"
                  />

                  <Text style={styles.label}>Κωδικός χώρας (προαιρετικό)</Text>
                  <TextInput
                    value={countryCode}
                    onChangeText={setCountryCode}
                    placeholder="GR"
                    placeholderTextColor={Colors.subtle}
                    style={styles.input}
                    autoCapitalize="characters"
                    maxLength={2}
                  />

                  {formError ? <Text style={styles.error}>{formError}</Text> : null}

                  <Pressable
                    style={[styles.primaryButton, saving && styles.disabledButton]}
                    onPress={handleCreate}
                    disabled={saving}
                  >
                    {saving ? (
                      <ActivityIndicator color={Colors.white} />
                    ) : (
                      <Text style={styles.primaryButtonText}>Δημιουργία</Text>
                    )}
                  </Pressable>

                  {farms.length > 0 ? (
                    <Pressable style={styles.cancelButton} onPress={() => setShowCreate(false)}>
                      <Text style={styles.cancelButtonText}>Ακύρωση</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  flex: { flex: 1 },
  content: { padding: 20, paddingBottom: 36 },
  header: { marginTop: 20, marginBottom: 28 },
  invitationLink: { backgroundColor: Colors.primary + '10', borderRadius: 12, padding: 14, marginBottom: 16 },
  invitationLinkText: { color: Colors.primary, fontSize: 13, fontWeight: '700' },
  eyebrow: { color: Colors.primary, fontSize: 12, fontWeight: '800', letterSpacing: 2, marginBottom: 8 },
  title: { color: Colors.text, fontSize: 28, fontWeight: '800', marginBottom: 8 },
  subtitle: { color: Colors.subtle, fontSize: 14, lineHeight: 21 },
  loading: { paddingVertical: 48, alignItems: 'center', gap: 12 },
  muted: { color: Colors.subtle, fontSize: 14 },
  farmCard: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 16,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: Colors.card,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  farmCardSelected: { borderColor: Colors.primary, backgroundColor: Colors.primary + '08' },
  farmCardText: { flex: 1, paddingRight: 12 },
  farmName: { color: Colors.text, fontSize: 16, fontWeight: '700' },
  farmMeta: { color: Colors.subtle, fontSize: 12, marginTop: 4 },
  farmAction: { color: Colors.primary, fontSize: 12, fontWeight: '700' },
  formCard: {
    backgroundColor: Colors.white,
    borderRadius: 16,
    padding: 18,
    marginTop: 12,
    borderWidth: 1,
    borderColor: Colors.card,
  },
  formTitle: { color: Colors.text, fontSize: 18, fontWeight: '800', marginBottom: 14 },
  label: { color: Colors.text, fontSize: 13, fontWeight: '700', marginBottom: 6, marginTop: 10 },
  input: {
    backgroundColor: Colors.background,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.card,
    color: Colors.text,
    fontSize: 15,
    paddingHorizontal: 13,
    paddingVertical: 12,
  },
  error: { color: Colors.danger, fontSize: 13, marginTop: 10 },
  primaryButton: {
    backgroundColor: Colors.primary,
    borderRadius: 12,
    padding: 15,
    alignItems: 'center',
    marginTop: 18,
  },
  primaryButtonText: { color: Colors.white, fontWeight: '800', fontSize: 15 },
  disabledButton: { opacity: 0.6 },
  secondaryButton: {
    backgroundColor: Colors.primary + '12',
    borderRadius: 12,
    padding: 15,
    alignItems: 'center',
    marginTop: 12,
  },
  secondaryButtonText: { color: Colors.primary, fontWeight: '800' },
  cancelButton: { alignItems: 'center', padding: 12, marginTop: 4 },
  cancelButtonText: { color: Colors.subtle, fontWeight: '600' },
});
