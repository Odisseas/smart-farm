import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { supabase } from '../lib/supabase';
import { useFarm } from '../context/FarmContext';
import { useAuth } from '../context/auth';
import { Colors } from '../constants/colors';
import { useAppDialog } from '../context/DialogContext';
import { getCachedProfile } from '../lib/profileCache';
import {
  buildFarmMembersModel,
  FARM_ROLES,
  getMemberInitials,
} from '../lib/farmMembers.mjs';

const PERMISSIONS = [
  'farm.members.read',
  'farm.members.manage_non_owner',
  'farm.owners.manage',
  'farm.invitations.read',
  'farm.invitations.manage',
];

const ROLE_DESCRIPTIONS = {
  owner: 'Διαχείριση μελών και προσκλήσεων, ανάθεση ρόλων Ιδιοκτήτη, μεταβίβαση ιδιοκτησίας και αποφάσεις για την εκμετάλλευση.',
  manager: 'Διαχείριση μελών και προσκλήσεων, ρυθμίσεων εκμετάλλευσης, δομής, εξοπλισμού, ασφάλειας και κανόνων ειδοποιήσεων.',
  operator: 'Εκτέλεση λειτουργιών άρδευσης και διαχείριση προγραμμάτων.',
  viewer: 'Πρόσβαση μόνο για ανάγνωση στις πληροφορίες της εκμετάλλευσης.',
};

function roleLabel(role) {
  return ({ owner: 'Ιδιοκτήτης', manager: 'Διαχειριστής', operator: 'Χειριστής', viewer: 'Παρατηρητής' })[role] ?? role;
}

function displayMemberName(member) {
  const name = member?.profile?.full_name?.trim();
  return name || `Μέλος ${String(member?.user_id ?? '').slice(0, 8)}`;
}

function invitationStatusLabel(status) {
  return ({
    pending: 'Σε αναμονή',
    accepted: 'Αποδεκτή',
    declined: 'Απορρίφθηκε',
    revoked: 'Ανακλήθηκε',
    expired: 'Έληξε',
  })[status] ?? status ?? '—';
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('el-GR', { dateStyle: 'medium', timeStyle: 'short' });
}

function RoleChip({ role, active, onPress, disabled }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[
        styles.roleChip,
        active && styles.roleChipActive,
        disabled && styles.roleChipDisabled,
      ]}
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
    >
      <Text style={[styles.roleChipText, active && styles.roleChipTextActive]}>
        {active ? '✓ ' : '+ '}{roleLabel(role)}
      </Text>
    </Pressable>
  );
}

export default function MembersScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { activeFarm } = useFarm();
  const { showDialog } = useAppDialog();
  const [members, setMembers] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [permissions, setPermissions] = useState({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyKey, setBusyKey] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async (quiet = false) => {
    if (!activeFarm?.id) {
      setMembers([]);
      setInvitations([]);
      setLoading(false);
      return;
    }
    if (!quiet) setLoading(true);
    setError(null);

    try {
      const permissionResults = await Promise.all(PERMISSIONS.map(async permission => {
        const { data, error: permissionError } = await supabase.rpc('has_farm_permission', {
          p_farm_id: activeFarm.id,
          p_permission: permission,
        });
        if (permissionError) throw permissionError;
        return [permission, Boolean(data)];
      }));
      const nextPermissions = Object.fromEntries(permissionResults);
      setPermissions(nextPermissions);

      if (!nextPermissions['farm.members.read']) {
        setMembers([]);
        setInvitations([]);
        return;
      }

      const { data: memberRows, error: memberError } = await supabase
        .from('farm_members')
        .select('id,farm_id,user_id,joined_at,ended_at')
        .eq('farm_id', activeFarm.id)
        .is('ended_at', null)
        .order('joined_at', { ascending: true });
      if (memberError) throw memberError;

      const memberIds = (memberRows ?? []).map(member => member.id);
      const userIds = (memberRows ?? []).map(member => member.user_id);
      const [roleResult, profileResult] = await Promise.all([
        memberIds.length
          ? supabase.from('farm_member_roles')
              .select('farm_member_id,role,assigned_at,revoked_at')
              .in('farm_member_id', memberIds)
          : Promise.resolve({ data: [], error: null }),
        userIds.length
          ? supabase.from('profiles').select('user_id,full_name,avatar_path').in('user_id', userIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (roleResult.error) throw roleResult.error;
      if (profileResult.error) throw profileResult.error;
      const memberProfiles = await Promise.all((profileResult.data ?? []).map(async row => {
        const profile = await getCachedProfile(row.user_id, { profileData: row });
        return { user_id: row.user_id, full_name: profile.fullName, avatar_url: profile.avatarUrl };
      }));

      setMembers(buildFarmMembersModel({
        members: memberRows ?? [],
        roles: roleResult.data ?? [],
        profiles: memberProfiles,
      }));

      if (nextPermissions['farm.invitations.read']) {
        const { data: history, error: historyError } = await supabase.rpc(
          'get_farm_invitation_history',
          { p_farm_id: activeFarm.id },
        );
        if (historyError) throw historyError;
        setInvitations(history ?? []);
      } else {
        setInvitations([]);
      }
    } catch (loadError) {
      setError(loadError?.message || 'Δεν ήταν δυνατή η φόρτωση των μελών της εκμετάλλευσης.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeFarm?.id]);

  useEffect(() => {
    load();
  }, [load]);

  const changeRole = useCallback((member, role) => {
    const active = member.roles.includes(role);
    const isOwnerTarget = member.roles.includes('owner');
    if (!permissions['farm.members.manage_non_owner']) return;
    if (isOwnerTarget && !permissions['farm.owners.manage']) return;
    if (role === 'owner' && !permissions['farm.owners.manage']) return;
    const actionLabel = active ? 'Αφαίρεση' : 'Απόδοση';
    const selectedRoleLabel = roleLabel(role);
    showDialog({
      title: `${actionLabel} ρόλο «${selectedRoleLabel}»;`,
      message: `${actionLabel} του ρόλου «${selectedRoleLabel}» για το μέλος ${displayMemberName(member)}; Οι υπόλοιπες αναθέσεις ρόλων θα παραμείνουν ως έχουν.`,
      options: [
        { label: 'Άκυρο', style: 'cancel' },
        { label: actionLabel, style: active ? 'destructive' : 'recommended', onPress: async () => {
          const key = `${member.id}:${role}`;
          setBusyKey(key);
          try {
            const { error: rpcError } = await supabase.rpc('change_farm_member_role', {
              p_farm_id: activeFarm.id, p_membership_id: member.id, p_role: role,
              p_grant: !active, p_reason: active ? 'role_removed_by_member_manager' : null,
            });
            if (rpcError) throw rpcError;
            await load(true);
            showDialog({ title: 'Ο ρόλος ενημερώθηκε', message: 'Οι αλλαγές στα δικαιώματα αποθηκεύτηκαν.' });
          } catch (actionError) {
            showDialog({ title: 'Η ενημέρωση ρόλου απέτυχε', message: actionError.message || 'Δεν ήταν δυνατή η ενημέρωση του ρόλου.' });
          } finally { setBusyKey(null); }
        }},
      ],
    });
  }, [activeFarm?.id, load, permissions, showDialog]);

  const revokeInvitation = useCallback((invitation) => {
    if (!permissions['farm.invitations.manage'] || invitation.invitation_status !== 'pending') return;
    showDialog({
      title: 'Ανάκληση πρόσκλησης;',
      message: `Η πρόσκληση για ${invitation.email_normalized} δεν θα μπορεί πλέον να χρησιμοποιηθεί.`,
      options: [
        { label: 'Διατήρηση πρόσκλησης', style: 'cancel' },
        { label: 'Ανάκληση', style: 'destructive', onPress: async () => {
          setBusyKey(invitation.invitation_id);
          try {
            const { data, error: rpcError } = await supabase.rpc('revoke_farm_invitation', {
              p_invitation_id: invitation.invitation_id, p_reason: 'revoked_by_farm_manager',
            });
            if (rpcError) throw rpcError;
            if (data === false) showDialog({ title: 'Η πρόσκληση έληξε', message: 'Η πρόσκληση είχε ήδη λήξει και σημειώθηκε ως ληγμένη.' });
            await load(true);
          } catch (actionError) {
            showDialog({ title: 'Δεν ήταν δυνατή η ανάκληση της πρόσκλησης', message: actionError.message || 'Δοκίμασε ξανά.' });
          } finally { setBusyKey(null); }
        }},
      ],
    });
  }, [load, permissions, showDialog]);

  const transferOwnership = useCallback((member) => {
    if (!permissions['farm.owners.manage'] || member.roles.includes('owner')) return;
    showDialog({
      title: 'Μεταβίβαση ιδιοκτησίας εκμετάλλευσης;',
      message: `Θα αποδοθεί ο ρόλος Ιδιοκτήτη στον/στην ${displayMemberName(member)} και θα αφαιρεθεί από εσένα. Οι υπόλοιποι ρόλοι σου θα παραμείνουν ως έχουν. Η ενέργεια δεν μπορεί να αναιρεθεί από αυτή την οθόνη.`,
      options: [
        { label: 'Άκυρο', style: 'cancel' },
        { label: 'Μεταβίβαση ιδιοκτησίας', style: 'destructive', onPress: async () => {
          setBusyKey(`transfer:${member.id}`);
          try {
            const { error: rpcError } = await supabase.rpc('transfer_farm_ownership', {
              p_farm_id: activeFarm.id, p_recipient_membership_id: member.id,
            });
            if (rpcError) throw rpcError;
            await load(true);
            showDialog({ title: 'Η ιδιοκτησία μεταβιβάστηκε', message: 'Η νέα ανάθεση Ιδιοκτήτη είναι ενεργή.' });
          } catch (actionError) {
            showDialog({ title: 'Η μεταβίβαση ιδιοκτησίας απέτυχε', message: actionError.message || 'Δεν ήταν δυνατή η ενημέρωση της ιδιοκτησίας.' });
          } finally { setBusyKey(null); }
        }},
      ],
    });
  }, [activeFarm?.id, load, permissions, showDialog]);

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={Colors.primary} />
          <Text style={styles.muted}>Φόρτωση μελών εκμετάλλευσης…</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!permissions['farm.members.read']) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()}><Text style={styles.backText}>‹ Πίσω</Text></Pressable>
          <Text style={styles.title}>Μέλη</Text>
        </View>
        <View style={styles.emptyCard}>
          <Text style={styles.cardTitle}>Η πρόσβαση στα μέλη είναι περιορισμένη</Text>
          <Text style={styles.muted}>Μόνο οι Ιδιοκτήτες και οι Διαχειριστές μπορούν να δουν τη λίστα μελών.</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()}><Text style={styles.backText}>‹ Πίσω</Text></Pressable>
        <Text style={styles.title}>Μέλη εκμετάλλευσης</Text>
        <Text style={styles.subtitle}>{activeFarm?.name ?? 'Ενεργή εκμετάλλευση'} · {members.length} ενεργά μέλη</Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }} />}
      >
        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={() => load()}><Text style={styles.retryText}>Δοκιμή ξανά</Text></Pressable>
          </View>
        ) : null}

        <View style={styles.sectionHeading}>
          <Text style={styles.sectionTitle}>Άτομα με πρόσβαση</Text>
          <Text style={styles.muted}>Οι ρόλοι είναι ανεξάρτητοι. Η ανάθεση ενός ρόλου δεν συνεπάγεται την ανάθεση άλλου.</Text>
        </View>

        {members.map(member => {
          const canEditMember = permissions['farm.members.manage_non_owner']
            && (!member.roles.includes('owner') || permissions['farm.owners.manage']);
          const displayName = displayMemberName(member);
          return (
            <View key={member.id} style={styles.memberCard}>
              <View style={styles.memberHeader}>
                <View style={styles.avatar}>{member.profile?.avatar_url ? <Image source={{ uri: member.profile.avatar_url }} style={styles.avatarImage} /> : <Text style={styles.avatarText}>{getMemberInitials(member)}</Text>}</View>
                <View style={styles.memberIdentity}>
                  <Text style={styles.memberName}>{displayName}{member.user_id === user?.id ? ' (εσύ)' : ''}</Text>
                  <Text style={styles.muted}>Ένταξη: {formatDate(member.joined_at)}</Text>
                </View>
              </View>
              <View style={styles.rolesWrap}>
                {FARM_ROLES.map(role => {
                  const active = member.roles.includes(role);
                  const disabled = !canEditMember
                    || (role === 'owner' && !permissions['farm.owners.manage'])
                    || busyKey === `${member.id}:${role}`;
                  return (
                    <RoleChip
                      key={role}
                      role={role}
                      active={active}
                      disabled={disabled}
                      onPress={() => changeRole(member, role)}
                    />
                  );
                })}
              </View>
              <Text style={styles.roleDescription}>
                {member.roles.length
                  ? member.roles.map(role => ROLE_DESCRIPTIONS[role]).join(' ')
                  : 'Δεν υπάρχει ενεργή ανάθεση ρόλου.'}
              </Text>
              {permissions['farm.owners.manage'] && !member.roles.includes('owner') ? (
                <Pressable
                  style={styles.transferButton}
                  disabled={Boolean(busyKey)}
                  onPress={() => transferOwnership(member)}
                >
                  <Text style={styles.transferText}>Μεταβίβαση ιδιοκτησίας σε αυτό το μέλος</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}

        {permissions['farm.invitations.read'] ? (
          <>
            <View style={[styles.sectionHeading, styles.invitationHeading]}>
              <Text style={styles.sectionTitle}>Ιστορικό προσκλήσεων</Text>
              <Text style={styles.muted}>Εκκρεμείς, αποδεκτές, απορριφθείσες, ανακληθείσες και ληγμένες προσκλήσεις.</Text>
            </View>
            {invitations.length === 0 ? (
              <View style={styles.emptyCard}><Text style={styles.muted}>Δεν έχουν καταγραφεί προσκλήσεις για αυτή την εκμετάλλευση.</Text></View>
            ) : invitations.map(invitation => (
              <View key={invitation.invitation_id} style={styles.invitationCard}>
                <View style={styles.invitationTop}>
                  <Text style={styles.invitationEmail}>{invitation.email_normalized}</Text>
                  <View style={[styles.statusPill, invitation.invitation_status === 'pending' && styles.pendingPill]}>
                    <Text style={styles.statusText}>{invitationStatusLabel(invitation.invitation_status)}</Text>
                  </View>
                </View>
                <Text style={styles.muted}>Ρόλοι: {(invitation.proposed_roles ?? []).map(roleLabel).join(' · ') || '—'}</Text>
                <Text style={styles.muted}>Δημιουργήθηκε: {formatDate(invitation.invitation_created_at)}</Text>
                {invitation.invitation_status === 'pending' ? (
                  <>
                    <Text style={styles.muted}>Λήγει: {formatDate(invitation.invitation_expires_at)}</Text>
                    {permissions['farm.invitations.manage'] ? (
                      <Pressable
                        style={styles.revokeButton}
                        disabled={busyKey === invitation.invitation_id}
                        onPress={() => revokeInvitation(invitation)}
                      >
                        <Text style={styles.revokeText}>Ανάκληση πρόσκλησης</Text>
                      </Pressable>
                    ) : null}
                  </>
                ) : null}
              </View>
            ))}
          </>
        ) : null}

        <View style={styles.noticeCard}>
          <Text style={styles.noticeTitle}>Πρόσκληση νέου μέλους</Text>
          <Text style={styles.muted}>
            Η αποστολή νέων προσκλήσεων δεν είναι ακόμη ενεργοποιημένη. Απαιτείται έμπιστο endpoint στον διακομιστή και πάροχος email. Τα διακριτικά πρόσκλησης δεν εκτίθενται ποτέ στην εφαρμογή.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  header: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 14 },
  backText: { color: Colors.primary, fontSize: 15, fontWeight: '700', marginBottom: 10 },
  title: { color: Colors.text, fontSize: 25, fontWeight: '800' },
  subtitle: { color: Colors.subtle, fontSize: 13, marginTop: 4 },
  content: { paddingHorizontal: 16, paddingBottom: 40 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  sectionHeading: { marginTop: 8, marginBottom: 12 },
  invitationHeading: { marginTop: 26 },
  sectionTitle: { color: Colors.text, fontSize: 17, fontWeight: '800', marginBottom: 4 },
  muted: { color: Colors.subtle, fontSize: 12, lineHeight: 18 },
  memberCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 14, marginBottom: 12, elevation: 1 },
  memberHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: Colors.primary, fontWeight: '800', fontSize: 15 },
  avatarImage: { width: 42, height: 42, borderRadius: 21 },
  memberIdentity: { flex: 1 },
  memberName: { color: Colors.text, fontSize: 15, fontWeight: '700', marginBottom: 2 },
  rolesWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 14 },
  roleDescription: { color: Colors.subtle, fontSize: 11, lineHeight: 16, marginTop: 8 },
  roleChip: { borderWidth: 1, borderColor: Colors.offline, borderRadius: 18, paddingHorizontal: 11, paddingVertical: 7, backgroundColor: Colors.background },
  roleChipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  roleChipDisabled: { opacity: 0.9 },
  roleChipText: { color: Colors.text, fontSize: 12, fontWeight: '700' },
  roleChipTextActive: { color: Colors.white },
  transferButton: { borderTopWidth: 1, borderTopColor: Colors.background, marginTop: 14, paddingTop: 12 },
  transferText: { color: Colors.primary, fontSize: 12, fontWeight: '700' },
  invitationCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 14, marginBottom: 10, gap: 5, elevation: 1 },
  invitationTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 4 },
  invitationEmail: { color: Colors.text, fontSize: 14, fontWeight: '700', flex: 1 },
  statusPill: { backgroundColor: Colors.background, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 12 },
  pendingPill: { backgroundColor: '#FFF1CC' },
  statusText: { color: Colors.text, fontSize: 11, fontWeight: '700', textTransform: 'capitalize' },
  revokeButton: { alignSelf: 'flex-start', marginTop: 7, paddingVertical: 7, paddingHorizontal: 11, borderRadius: 8, backgroundColor: '#FCE8E8' },
  revokeText: { color: '#A12A2A', fontSize: 12, fontWeight: '700' },
  emptyCard: { backgroundColor: Colors.white, padding: 16, borderRadius: 12, marginBottom: 12 },
  cardTitle: { color: Colors.text, fontSize: 15, fontWeight: '700', marginBottom: 5 },
  noticeCard: { backgroundColor: Colors.white, borderRadius: 14, padding: 14, marginTop: 18, gap: 5 },
  noticeTitle: { color: Colors.text, fontWeight: '800', fontSize: 14 },
  errorCard: { padding: 14, backgroundColor: '#FCE8E8', borderRadius: 12, marginBottom: 12 },
  errorText: { color: '#9B2020', fontSize: 13 },
  retryText: { color: Colors.primary, fontWeight: '700', marginTop: 8 },
});
