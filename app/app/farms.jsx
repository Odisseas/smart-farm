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
import { Feather } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useRootNavigationState, useLocalSearchParams } from 'expo-router';
import { Colors } from '../constants/colors';
import { useFarm } from '../context/FarmContext';

function getDeviceTimezone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

function FarmCard({ farm, selected, busy, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      style={[styles.farmCard, selected && styles.farmCardSelected, busy && styles.farmCardBusy]}
      accessibilityRole="button"
      accessibilityState={{ selected, disabled: busy }}
      accessibilityLabel={`${farm.name}, ${selected ? 'ενεργή εκμετάλλευση' : 'επιλογή εκμετάλλευσης'}`}
    >
      <View style={[styles.farmIcon, selected && styles.farmIconSelected]}>
        <Feather name="home" size={19} color={Colors.primary} />
      </View>
      <View style={styles.farmCopy}>
        <Text style={styles.farmName} numberOfLines={2}>{farm.name}</Text>
        <Text style={styles.farmMeta} numberOfLines={1}>
          {[farm.timezone, farm.country_code].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <View style={styles.farmStatus}>
        {busy ? (
          <ActivityIndicator size="small" color={Colors.primary} />
        ) : selected ? (
          <>
            <Feather name="check-circle" size={17} color={Colors.primary} />
            <Text style={styles.selectedLabel}>Ενεργή</Text>
          </>
        ) : (
          <Feather name="chevron-right" size={20} color={Colors.subtle} />
        )}
      </View>
    </Pressable>
  );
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
    if (pendingFarmId || saving) return;
    setFormError(null);
    setPendingFarmId(farmId);
    const result = await selectFarm(farmId);
    if (result.error) {
      setPendingFarmId(null);
      setFormError(result.error);
      return;
    }
  }

  async function handleCreate() {
    if (saving) return;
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

  const canCancelCreate = farms.length > 0;

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.header}>
            <View style={styles.headerIcon}>
              <Feather name="home" size={22} color={Colors.primary} />
            </View>
            <Text style={styles.eyebrow}>SMART FARM</Text>
            <Text style={styles.title}>Οι εκμεταλλεύσεις σου</Text>
            <Text style={styles.subtitle}>
              Επίλεξε ποια εκμετάλλευση θέλεις να διαχειριστείς ή δημιούργησε μία νέα.
            </Text>
          </View>

          <Pressable
            style={styles.invitationLink}
            onPress={() => router.push('/invitations')}
            accessibilityRole="button"
          >
            <View style={styles.invitationIcon}>
              <Feather name="mail" size={17} color={Colors.primary} />
            </View>
            <View style={styles.invitationCopy}>
              <Text style={styles.invitationTitle}>Έχεις λάβει πρόσκληση;</Text>
              <Text style={styles.invitationSubtitle}>Δες τις προσκλήσεις εκμετάλλευσης</Text>
            </View>
            <Feather name="chevron-right" size={19} color={Colors.primary} />
          </Pressable>

          {loading ? (
            <View style={styles.loading}>
              <ActivityIndicator size="large" color={Colors.primary} />
              <Text style={styles.muted}>Φόρτωση εκμεταλλεύσεων…</Text>
            </View>
          ) : (
            <>
              {error ? (
                <View style={styles.errorCard}>
                  <Feather name="alert-circle" size={18} color={Colors.danger} />
                  <View style={styles.errorCopy}>
                    <Text style={styles.errorText}>{error}</Text>
                    <Pressable onPress={() => refreshFarms()}>
                      <Text style={styles.retryText}>Δοκιμή ξανά</Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <>
                  {farms.length > 0 ? (
                    <View style={styles.section}>
                      <View style={styles.sectionHeading}>
                        <Text style={styles.sectionTitle}>Οι εκμεταλλεύσεις σου</Text>
                        <Text style={styles.count}>{farms.length}</Text>
                      </View>
                      {farms.map(farm => (
                        <FarmCard
                          key={farm.id}
                          farm={farm}
                          selected={farm.id === activeFarm?.id}
                          busy={pendingFarmId === farm.id}
                          onPress={() => handleSelect(farm.id)}
                        />
                      ))}
                    </View>
                  ) : (
                    <View style={styles.emptyCard}>
                      <View style={styles.emptyIcon}>
                        <Feather name="map" size={23} color={Colors.primary} />
                      </View>
                      <Text style={styles.emptyTitle}>Δεν υπάρχει ακόμη εκμετάλλευση</Text>
                      <Text style={styles.emptyText}>
                        Δημιούργησε την πρώτη σου εκμετάλλευση για να οργανώσεις χωράφια, πομόνες και συνεργάτες.
                      </Text>
                    </View>
                  )}

                  {!showCreate ? (
                    <Pressable
                      style={styles.createLink}
                      onPress={() => { setFormError(null); setShowCreate(true); }}
                    >
                      <Feather name="plus-circle" size={18} color={Colors.primary} />
                      <Text style={styles.createLinkText}>Δημιουργία νέας εκμετάλλευσης</Text>
                    </Pressable>
                  ) : (
                    <View style={styles.formCard}>
                      <View style={styles.formHeading}>
                        <View style={styles.formIcon}>
                          <Feather name="plus" size={18} color={Colors.primary} />
                        </View>
                        <View style={styles.formHeadingCopy}>
                          <Text style={styles.formTitle}>Νέα εκμετάλλευση</Text>
                          <Text style={styles.formSubtitle}>Τα στοιχεία μπορούν να ενημερωθούν αργότερα.</Text>
                        </View>
                      </View>

                      <Text style={styles.label}>Όνομα εκμετάλλευσης</Text>
                      <TextInput
                        value={name}
                        onChangeText={value => { setName(value); setFormError(null); }}
                        placeholder="π.χ. Οικογενειακό κτήμα"
                        placeholderTextColor={Colors.subtle}
                        style={styles.input}
                        maxLength={120}
                        returnKeyType="next"
                      />

                      <Text style={styles.label}>Ζώνη ώρας</Text>
                      <TextInput
                        value={timezone}
                        onChangeText={value => { setTimezone(value); setFormError(null); }}
                        placeholder="Europe/Athens"
                        placeholderTextColor={Colors.subtle}
                        style={styles.input}
                        autoCapitalize="none"
                        autoCorrect={false}
                      />

                      <Text style={styles.label}>Κωδικός χώρας <Text style={styles.optional}>(προαιρετικό)</Text></Text>
                      <TextInput
                        value={countryCode}
                        onChangeText={value => { setCountryCode(value.toUpperCase()); setFormError(null); }}
                        placeholder="GR"
                        placeholderTextColor={Colors.subtle}
                        style={[styles.input, styles.countryInput]}
                        autoCapitalize="characters"
                        autoCorrect={false}
                        maxLength={2}
                      />

                      {formError ? (
                        <View style={styles.formError}>
                          <Feather name="alert-circle" size={15} color={Colors.danger} />
                          <Text style={styles.formErrorText}>{formError}</Text>
                        </View>
                      ) : null}

                      <Pressable
                        style={[styles.primaryButton, saving && styles.disabledButton]}
                        onPress={handleCreate}
                        disabled={saving}
                        accessibilityRole="button"
                      >
                        {saving ? (
                          <ActivityIndicator color={Colors.white} />
                        ) : (
                          <>
                            <Feather name="plus" size={17} color={Colors.white} />
                            <Text style={styles.primaryButtonText}>Δημιουργία εκμετάλλευσης</Text>
                          </>
                        )}
                      </Pressable>

                      {canCancelCreate ? (
                        <Pressable
                          style={styles.cancelButton}
                          onPress={() => { setShowCreate(false); setFormError(null); }}
                          disabled={saving}
                        >
                          <Text style={styles.cancelButtonText}>Ακύρωση</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  )}
                </>
              )}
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
  content: { padding: 18, paddingBottom: 42 },
  header: { alignItems: 'flex-start', marginTop: 12, marginBottom: 22 },
  headerIcon: { width: 48, height: 48, borderRadius: 15, backgroundColor: Colors.primary + '12', alignItems: 'center', justifyContent: 'center', marginBottom: 13 },
  eyebrow: { color: Colors.primary, fontSize: 10, fontWeight: '800', letterSpacing: 1.4, marginBottom: 5 },
  title: { color: Colors.text, fontSize: 25, fontWeight: '800', marginBottom: 6 },
  subtitle: { color: Colors.subtle, fontSize: 12, lineHeight: 18 },
  invitationLink: { flexDirection: 'row', alignItems: 'center', gap: 11, backgroundColor: Colors.white, borderRadius: 14, padding: 13, marginBottom: 23, elevation: 1 },
  invitationIcon: { width: 36, height: 36, borderRadius: 11, backgroundColor: Colors.primary + '10', alignItems: 'center', justifyContent: 'center' },
  invitationCopy: { flex: 1, gap: 2 },
  invitationTitle: { color: Colors.text, fontSize: 12, fontWeight: '800' },
  invitationSubtitle: { color: Colors.subtle, fontSize: 10 },
  section: { marginBottom: 10 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 9, marginLeft: 2 },
  sectionTitle: { color: Colors.text, fontSize: 14, fontWeight: '800' },
  count: { color: Colors.primary, backgroundColor: Colors.primary + '12', borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2, fontSize: 10, fontWeight: '800' },
  farmCard: { flexDirection: 'row', alignItems: 'center', gap: 11, backgroundColor: Colors.white, borderRadius: 14, padding: 13, marginBottom: 9, elevation: 1, borderWidth: 1, borderColor: 'transparent' },
  farmCardSelected: { borderColor: Colors.primary, backgroundColor: '#f8fcf9' },
  farmCardBusy: { opacity: 0.65 },
  farmIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center' },
  farmIconSelected: { backgroundColor: Colors.primary + '12' },
  farmCopy: { flex: 1, gap: 3 },
  farmName: { color: Colors.text, fontSize: 14, fontWeight: '800' },
  farmMeta: { color: Colors.subtle, fontSize: 10 },
  farmStatus: { minWidth: 45, alignItems: 'center', justifyContent: 'center', gap: 3 },
  selectedLabel: { color: Colors.primary, fontSize: 9, fontWeight: '800' },
  emptyCard: { alignItems: 'center', backgroundColor: Colors.white, borderRadius: 16, padding: 22, marginBottom: 13, elevation: 1 },
  emptyIcon: { width: 48, height: 48, borderRadius: 15, backgroundColor: Colors.primary + '10', alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  emptyTitle: { color: Colors.text, fontSize: 15, fontWeight: '800', textAlign: 'center', marginBottom: 6 },
  emptyText: { color: Colors.subtle, fontSize: 11, lineHeight: 17, textAlign: 'center' },
  createLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 16 },
  createLinkText: { color: Colors.primary, fontSize: 12, fontWeight: '800' },
  formCard: { backgroundColor: Colors.white, borderRadius: 16, padding: 16, marginTop: 8, elevation: 1 },
  formHeading: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  formIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: Colors.primary + '10', alignItems: 'center', justifyContent: 'center' },
  formHeadingCopy: { flex: 1, gap: 2 },
  formTitle: { color: Colors.text, fontSize: 16, fontWeight: '800' },
  formSubtitle: { color: Colors.subtle, fontSize: 10 },
  label: { color: Colors.text, fontSize: 11, fontWeight: '800', marginBottom: 6, marginTop: 13 },
  optional: { color: Colors.subtle, fontWeight: '500' },
  input: { backgroundColor: Colors.background, borderRadius: 10, borderWidth: 1, borderColor: '#e8ece9', color: Colors.text, fontSize: 14, paddingHorizontal: 12, paddingVertical: 11 },
  countryInput: { width: 88 },
  formError: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, marginTop: 12 },
  formErrorText: { flex: 1, color: Colors.danger, fontSize: 11, lineHeight: 16 },
  primaryButton: { backgroundColor: Colors.primary, borderRadius: 11, minHeight: 46, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 17 },
  primaryButtonText: { color: Colors.white, fontSize: 12, fontWeight: '800' },
  disabledButton: { opacity: 0.65 },
  cancelButton: { alignItems: 'center', padding: 12, marginTop: 3 },
  cancelButtonText: { color: Colors.subtle, fontSize: 12, fontWeight: '700' },
  loading: { paddingVertical: 48, alignItems: 'center', gap: 12 },
  muted: { color: Colors.subtle, fontSize: 12 },
  errorCard: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, backgroundColor: '#fff2f1', borderRadius: 12, padding: 13, marginBottom: 15 },
  errorCopy: { flex: 1, gap: 8 },
  errorText: { color: Colors.danger, fontSize: 11, lineHeight: 16 },
  retryText: { color: Colors.primary, fontSize: 11, fontWeight: '800' },
});
