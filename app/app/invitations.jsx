import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Colors } from '../constants/colors';
import { supabase } from '../lib/supabase';
import { useFarm } from '../context/FarmContext';
import { useAppDialog } from '../context/DialogContext';

const ROLE_LABELS = {
  owner: 'Ιδιοκτήτης',
  manager: 'Διαχειριστής',
  operator: 'Χειριστής',
  viewer: 'Παρατηρητής',
};

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('el-GR', { dateStyle: 'medium', timeStyle: 'short' });
}

export default function InvitationsScreen() {
  const router = useRouter();
  const { activeFarm, refreshFarms } = useFarm();
  const { showDialog } = useAppDialog();
  const [invitations, setInvitations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const { data, error: rpcError } = await supabase.rpc('get_my_pending_farm_invitations');
      if (rpcError) throw rpcError;
      setInvitations(data ?? []);
    } catch (loadError) {
      setError(loadError?.message || 'Δεν ήταν δυνατή η φόρτωση των προσκλήσεων.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    load();
  }, [load]));

  const respond = useCallback(async (invitation, action) => {
    setBusyId(invitation.invitation_id);
    try {
      const { data, error: rpcError } = await supabase.rpc('respond_to_farm_invitation', {
        p_invitation_id: invitation.invitation_id,
        p_action: action,
        p_acceptance_token: null,
      });
      if (rpcError) throw rpcError;

      if (action === 'accept' && !data) {
        await load(true);
        showDialog({
          title: 'Η πρόσκληση δεν είναι πλέον διαθέσιμη',
          message: 'Μπορεί να έληξε ή να ανακλήθηκε. Ζήτησε από τον αποστολέα να ελέγξει την πρόσκληση.',
        });
        return;
      }

      if (action === 'accept') {
        const preferredFarmId = activeFarm?.id ?? invitation.farm_id;
        const refreshed = await refreshFarms(preferredFarmId);
        if (!refreshed) {
          showDialog({
            title: 'Η πρόσκληση έγινε αποδεκτή',
            message: 'Η συμμετοχή σου προστέθηκε, αλλά δεν ήταν δυνατή η ανανέωση της λίστας εκμεταλλεύσεων. Άνοιξε ξανά τις εκμεταλλεύσεις για να εμφανιστεί.',
          });
        } else {
          showDialog({
            title: 'Καλώς ήρθες στην εκμετάλλευση!',
            message: activeFarm
              ? 'Η νέα εκμετάλλευση προστέθηκε στον λογαριασμό σου. Η τρέχουσα ενεργή εκμετάλλευση δεν άλλαξε.'
              : 'Η εκμετάλλευση προστέθηκε στον λογαριασμό σου.',
            options: [
              { label: 'Μείνε εδώ', style: 'cancel' },
              { label: 'Άνοιγμα εκμετάλλευσης', style: 'recommended', onPress: () => router.replace('/') },
            ],
          });
        }
      } else {
        showDialog({ title: 'Η πρόσκληση απορρίφθηκε', message: 'Δεν προστέθηκες στην εκμετάλλευση. Μπορείς να ζητήσεις νέα πρόσκληση αν αλλάξεις γνώμη.' });
      }

      await load(true);
    } catch (actionError) {
      showDialog({
        title: action === 'accept' ? 'Δεν ήταν δυνατή η αποδοχή' : 'Δεν ήταν δυνατή η απόρριψη',
        message: actionError?.message || 'Δοκίμασε ξανά.',
      });
    } finally {
      setBusyId(null);
    }
  }, [activeFarm?.id, load, refreshFarms, router, showDialog]);

  function confirmDecline(invitation) {
    showDialog({
      title: 'Απόρριψη πρόσκλησης;',
      message: `Η πρόσκληση για την εκμετάλλευση «${invitation.farm_name}» θα σημειωθεί ως απορριφθείσα.`,
      options: [
        { label: 'Άκυρο', style: 'cancel' },
        { label: 'Απόρριψη', style: 'destructive', onPress: () => respond(invitation, 'decline') },
      ],
    });
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
        <Text style={styles.title}>Προσκλήσεις εκμετάλλευσης</Text>
        <Text style={styles.subtitle}>Προσκλήσεις που έχουν σταλεί στη διεύθυνση email του λογαριασμού σου.</Text>
      </View>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }} />}
      >
        {loading ? (
          <View style={styles.centered}>
            <ActivityIndicator size="large" color={Colors.primary} />
            <Text style={styles.muted}>Έλεγχος προσκλήσεων…</Text>
          </View>
        ) : null}

        {!loading && error ? (
          <View style={styles.card}>
            <Text style={styles.error}>{error}</Text>
            <Pressable onPress={() => load()}><Text style={styles.retry}>Δοκιμή ξανά</Text></Pressable>
          </View>
        ) : null}

        {!loading && !error && invitations.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.emptyTitle}>Δεν υπάρχουν εκκρεμείς προσκλήσεις</Text>
            <Text style={styles.muted}>Όταν κάποιος σε προσκαλέσει σε μια εκμετάλλευση με αυτό το email, η πρόσκληση θα εμφανιστεί εδώ.</Text>
            <Text style={styles.muted}>Αν περιμένεις πρόσκληση, βεβαιώσου ότι έχεις συνδεθεί με την ίδια διεύθυνση email στην οποία στάλθηκε.</Text>
          </View>
        ) : null}

        {!loading ? invitations.map(invitation => {
          const busy = busyId === invitation.invitation_id;
          const roles = (invitation.proposed_roles ?? []).map(role => ROLE_LABELS[role] ?? role).join(' · ');
          return (
            <View key={invitation.invitation_id} style={styles.card}>
              <Text style={styles.eyebrow}>ΝΕΑ ΠΡΟΣΚΛΗΣΗ</Text>
              <Text style={styles.farmName}>{invitation.farm_name || 'Εκμετάλλευση'}</Text>
              <Text style={styles.muted}>Πρόσκληση από: {invitation.inviter_name || 'Μέλος εκμετάλλευσης'}</Text>
              <Text style={styles.detail}>Προτεινόμενοι ρόλοι: {roles || '—'}</Text>
              <Text style={styles.detail}>Λήγει: {formatDate(invitation.invitation_expires_at)}</Text>
              <View style={styles.actions}>
                <Pressable
                  style={[styles.acceptButton, busy && styles.disabled]}
                  disabled={busy || Boolean(busyId)}
                  onPress={() => respond(invitation, 'accept')}
                >
                  {busy ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.acceptText}>Αποδοχή πρόσκλησης</Text>}
                </Pressable>
                <Pressable
                  style={styles.declineButton}
                  disabled={Boolean(busyId)}
                  onPress={() => confirmDecline(invitation)}
                >
                  <Text style={styles.declineText}>Απόρριψη</Text>
                </Pressable>
              </View>
            </View>
          );
        }) : null}

        <Pressable style={styles.farmsLink} onPress={() => router.push('/farms')}>
          <Text style={styles.farmsLinkText}>Οι εκμεταλλεύσεις μου ›</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  header: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 14 },
  back: { color: Colors.primary, fontSize: 14, fontWeight: '700', marginBottom: 14 },
  title: { color: Colors.text, fontSize: 23, fontWeight: '800' },
  subtitle: { color: Colors.subtle, fontSize: 12, lineHeight: 18, marginTop: 5 },
  content: { padding: 16, paddingBottom: 40 },
  centered: { alignItems: 'center', paddingVertical: 48, gap: 12 },
  card: { backgroundColor: Colors.white, borderRadius: 15, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: Colors.card },
  eyebrow: { color: Colors.primary, fontSize: 10, fontWeight: '800', letterSpacing: 1, marginBottom: 6 },
  farmName: { color: Colors.text, fontSize: 18, fontWeight: '800', marginBottom: 6 },
  detail: { color: Colors.text, fontSize: 13, marginTop: 9 },
  muted: { color: Colors.subtle, fontSize: 12, lineHeight: 18, marginTop: 5 },
  emptyTitle: { color: Colors.text, fontSize: 15, fontWeight: '800' },
  actions: { flexDirection: 'row', gap: 9, marginTop: 16 },
  acceptButton: { flex: 1, minHeight: 44, borderRadius: 11, backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  acceptText: { color: Colors.white, fontSize: 13, fontWeight: '800' },
  declineButton: { minHeight: 44, borderRadius: 11, borderWidth: 1, borderColor: Colors.card, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  declineText: { color: Colors.danger, fontSize: 13, fontWeight: '700' },
  disabled: { opacity: 0.6 },
  error: { color: Colors.danger, fontSize: 13 },
  retry: { color: Colors.primary, fontWeight: '800', marginTop: 12 },
  farmsLink: { alignItems: 'center', paddingVertical: 14 },
  farmsLinkText: { color: Colors.primary, fontSize: 13, fontWeight: '700' },
});
