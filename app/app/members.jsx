import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { Feather } from '@expo/vector-icons';
import BottomSheet, { BottomSheetBackdrop, BottomSheetScrollView, BottomSheetTextInput } from '@gorhom/bottom-sheet';
import { supabase } from '../lib/supabase';
import { useFarm } from '../context/FarmContext';
import { useFarmPermissions } from '../context/FarmPermissionsContext';
import { useAuth } from '../context/auth';
import { Colors } from '../constants/colors';
import { useAppDialog } from '../context/DialogContext';
import { getCachedProfile } from '../lib/profileCache';
import {
  buildFarmMembersModel,
  FARM_ROLES,
  getMemberInitials,
} from '../lib/farmMembers.mjs';

function roleLabel(role) {
  return ({ owner: 'Ιδιοκτήτης', manager: 'Διαχειριστής', operator: 'Χειριστής', viewer: 'Παρατηρητής' })[role] ?? role;
}

function displayMemberName(member) {
  const name = member?.profile?.display_name?.trim() || member?.profile?.full_name?.trim();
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
  const { permissions, loading: permissionsLoading, refreshPermissions } = useFarmPermissions();
  const { showDialog } = useAppDialog();
  const [members, setMembers] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyKey, setBusyKey] = useState(null);
  const [expandedMemberId, setExpandedMemberId] = useState(null);
  const [error, setError] = useState(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRoles, setInviteRoles] = useState(['viewer']);
  const [inviteError, setInviteError] = useState('');
  const inviteSheetRef = useRef(null);
  const inviteSnapPoints = useMemo(() => ['62%', '88%'], []);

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
      if (!permissions['farm.members.read']) {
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
          ? supabase.from('profiles').select('user_id,display_name,full_name,avatar_path').in('user_id', userIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (roleResult.error) throw roleResult.error;
      if (profileResult.error) throw profileResult.error;
      const memberProfiles = await Promise.all((profileResult.data ?? []).map(async row => {
        const profile = await getCachedProfile(row.user_id, { profileData: row });
        return { user_id: row.user_id, display_name: profile.displayName, full_name: profile.fullName, avatar_url: profile.avatarUrl };
      }));

      setMembers(buildFarmMembersModel({
        members: memberRows ?? [],
        roles: roleResult.data ?? [],
        profiles: memberProfiles,
      }));

      if (permissions['farm.invitations.read']) {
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
  }, [activeFarm?.id, permissions]);

  useEffect(() => {
    if (!permissionsLoading) load();
  }, [load, permissionsLoading]);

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
            await refreshPermissions();
            showDialog({ title: 'Ο ρόλος ενημερώθηκε', message: 'Οι αλλαγές στα δικαιώματα αποθηκεύτηκαν.' });
          } catch (actionError) {
            showDialog({ title: 'Η ενημέρωση ρόλου απέτυχε', message: actionError.message || 'Δεν ήταν δυνατή η ενημέρωση του ρόλου.' });
          } finally { setBusyKey(null); }
        }},
      ],
    });
  }, [activeFarm?.id, load, permissions, refreshPermissions, showDialog]);

  const toggleInviteRole = useCallback((role) => {
    setInviteRoles(current => current.includes(role)
      ? current.filter(item => item !== role)
      : [...current, role]);
  }, []);

  const createInvitation = useCallback(async () => {
    const email = inviteEmail.trim().toLowerCase();
    if (!permissions['farm.invitations.manage'] || !activeFarm?.id) return;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setInviteError('Συμπλήρωσε μία έγκυρη διεύθυνση email.');
      return;
    }
    if (inviteRoles.length === 0) {
      setInviteError('Επίλεξε τουλάχιστον έναν ρόλο πρόσβασης.');
      return;
    }
    setInviteError('');
    setBusyKey('create-invitation');
    try {
      const { data, error: invokeError } = await supabase.functions.invoke('create-farm-invitation', {
        body: { farmId: activeFarm.id, email, roles: inviteRoles },
      });
      if (invokeError) throw invokeError;
      if (data?.error) throw new Error(data.error);
      if (!data?.invitationId) throw new Error('Ο διακομιστής δεν επιβεβαίωσε τη δημιουργία της πρόσκλησης.');
      setInviteEmail('');
      setInviteRoles(['viewer']);
      await load(true);
      inviteSheetRef.current?.close();
      showDialog({
        title: 'Η πρόσκληση δημιουργήθηκε',
        message: `Η πρόσκληση για ${email} ισχύει έως ${formatDate(data.expiresAt)}. Προς το παρόν δεν αποστέλλεται email: ενημέρωσε το άτομο να δημιουργήσει λογαριασμό ή να συνδεθεί με αυτήν ακριβώς τη διεύθυνση email. Η πρόσκληση θα εμφανιστεί μέσα στην εφαρμογή.`,
      });
    } catch (actionError) {
      setInviteError(actionError?.message || 'Δεν ήταν δυνατή η δημιουργία της πρόσκλησης. Έλεγξε τα στοιχεία και δοκίμασε ξανά.');
    } finally {
      setBusyKey(null);
    }
  }, [activeFarm?.id, inviteEmail, inviteRoles, load, permissions, showDialog]);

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
            await refreshPermissions();
            await load(true);
            showDialog({ title: 'Η ιδιοκτησία μεταβιβάστηκε', message: 'Η νέα ανάθεση Ιδιοκτήτη είναι ενεργή.' });
          } catch (actionError) {
            showDialog({ title: 'Η μεταβίβαση ιδιοκτησίας απέτυχε', message: actionError.message || 'Δεν ήταν δυνατή η ενημέρωση της ιδιοκτησίας.' });
          } finally { setBusyKey(null); }
        }},
      ],
    });
  }, [activeFarm?.id, load, permissions, refreshPermissions, showDialog]);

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
        {permissions['farm.invitations.manage'] ? (
          <Pressable style={styles.addMemberButton} onPress={() => { setInviteError(''); inviteSheetRef.current?.snapToIndex(0); }}>
            <Feather name="user-plus" size={16} color={Colors.white} />
            <Text style={styles.addMemberButtonText}>Προσθήκη μέλους</Text>
          </Pressable>
        ) : null}

        {members.map(member => {
          const canEditMember = permissions['farm.members.manage_non_owner']
            && (!member.roles.includes('owner') || permissions['farm.owners.manage']);
          const displayName = displayMemberName(member);
          return (
            <View key={member.id} style={styles.memberCard}>
              <Pressable
                style={styles.memberHeader}
                onPress={() => router.push({ pathname: '/profile-details', params: { userId: member.user_id } })}
                accessibilityRole="button"
                accessibilityLabel={`Προφίλ ${displayName}`}
              >
                <View style={styles.avatar}>
                  {member.profile?.avatar_url
                    ? <Image source={{ uri: member.profile.avatar_url }} style={styles.avatarImage} />
                    : <Text style={styles.avatarText}>{getMemberInitials(member)}</Text>}
                </View>
                <View style={styles.memberIdentity}>
                  <Text style={styles.memberName}>{displayName}{member.user_id === user?.id ? ' (εσύ)' : ''}</Text>
                  <Text style={styles.muted}>Μέλος από {formatDate(member.joined_at)}</Text>
                  <View style={styles.memberBadges}>
                    {member.roles.length ? member.roles.map(role => (
                      <View key={role} style={[styles.memberRoleBadge, role === 'owner' && styles.ownerBadge]}>
                        <Text style={[styles.memberRoleBadgeText, role === 'owner' && styles.ownerBadgeText]}>{roleLabel(role)}</Text>
                      </View>
                    )) : (
                      <View style={styles.noRoleBadge}><Text style={styles.noRoleText}>Χωρίς ενεργό ρόλο</Text></View>
                    )}
                  </View>
                </View>
                <Text style={styles.profileChevron}>›</Text>
              </Pressable>
              {(canEditMember || permissions['farm.owners.manage']) ? (
                <>
                  <Pressable
                    style={styles.manageRolesToggle}
                    onPress={() => setExpandedMemberId(current => current === member.id ? null : member.id)}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: expandedMemberId === member.id }}
                  >
                    <Text style={styles.manageRolesText}>Ρόλοι & δικαιώματα</Text>
                    <Text style={styles.manageRolesAction}>{expandedMemberId === member.id ? 'Απόκρυψη −' : 'Διαχείριση +'}</Text>
                  </Pressable>
                  {expandedMemberId === member.id ? (
                    <View style={styles.roleManagement}>
                      <Text style={styles.muted}>Οι ρόλοι είναι ανεξάρτητοι. Μπορείς να προσθέσεις ή να αφαιρέσεις κάθε ρόλο ξεχωριστά.</Text>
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
                  ) : null}
                </>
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
          <View style={styles.inviteCard}>
            <Text style={styles.noticeTitle}>Πρόσκληση νέου μέλους</Text>
            <Text style={styles.muted}>
              Δημιούργησε πρόσκληση για συγκεκριμένη διεύθυνση email. Δεν αποστέλλεται ακόμη email· το άτομο θα πρέπει να συνδεθεί στην εφαρμογή με αυτήν τη διεύθυνση για να δει και να αποδεχτεί την πρόσκληση.
            </Text>
            <Text style={styles.inputLabel}>Διεύθυνση email</Text>
            <TextInput
              value={inviteEmail}
              onChangeText={setInviteEmail}
              placeholder="name@example.com"
              placeholderTextColor={Colors.subtle}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              editable={busyKey !== 'create-invitation'}
              style={styles.inviteInput}
              accessibilityLabel="Email νέου μέλους"
            />
            <Text style={styles.inputLabel}>Ρόλοι πρόσβασης</Text>
            <View style={styles.rolesWrap}>
              {FARM_ROLES.filter(role => role !== 'owner' || permissions['farm.owners.manage']).map(role => (
                <RoleChip
                  key={role}
                  role={role}
                  active={inviteRoles.includes(role)}
                  disabled={busyKey === 'create-invitation'}
                  onPress={() => toggleInviteRole(role)}
                />
              ))}
            </View>
            <Pressable
              style={[styles.createInviteButton, (busyKey === 'create-invitation' || !inviteEmail.trim() || inviteRoles.length === 0) && styles.createInviteButtonDisabled]}
              disabled={busyKey === 'create-invitation' || !inviteEmail.trim() || inviteRoles.length === 0}
              onPress={createInvitation}
            >
              {busyKey === 'create-invitation'
                ? <ActivityIndicator color={Colors.white} />
                : <Text style={styles.createInviteText}>Δημιουργία πρόσκλησης</Text>}
            </Pressable>
          </View>
        ) : null}
      </ScrollView>
      {permissions['farm.invitations.manage'] ? (
        <BottomSheet
          ref={inviteSheetRef}
          index={-1}
          snapPoints={inviteSnapPoints}
          enablePanDownToClose
          enableDynamicSizing={false}
          backdropComponent={props => <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="close" />}
          backgroundStyle={styles.sheetBackground}
          handleIndicatorStyle={styles.sheetHandle}
          keyboardBehavior="interactive"
          keyboardBlurBehavior="restore"
        >
          <BottomSheetScrollView contentContainerStyle={styles.sheetContent} keyboardShouldPersistTaps="handled">
            <View style={styles.sheetHeading}>
              <View style={styles.sheetHeadingIcon}><Feather name="user-plus" size={18} color={Colors.primary} /></View>
              <View style={styles.sheetHeadingCopy}>
                <Text style={styles.sheetTitle}>Πρόσκληση νέου μέλους</Text>
                <Text style={styles.muted}>Η πρόσκληση συνδέεται με τη διεύθυνση email του ατόμου.</Text>
              </View>
            </View>
            <Text style={styles.sheetNotice}>Δεν αποστέλλεται ακόμη email. Το άτομο θα πρέπει να συνδεθεί στην εφαρμογή με αυτήν ακριβώς τη διεύθυνση για να δει και να αποδεχτεί την πρόσκληση.</Text>
            <Text style={styles.inputLabel}>Διεύθυνση email</Text>
            <BottomSheetTextInput
              value={inviteEmail}
              onChangeText={value => { setInviteEmail(value); if (inviteError) setInviteError(''); }}
              placeholder="name@example.com"
              placeholderTextColor={Colors.subtle}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              editable={busyKey !== 'create-invitation'}
              style={styles.inviteInput}
              accessibilityLabel="Email νέου μέλους"
            />
            <Text style={styles.inputLabel}>Ρόλοι πρόσβασης</Text>
            <View style={styles.rolesWrap}>
              {FARM_ROLES.filter(role => role !== 'owner' || permissions['farm.owners.manage']).map(role => (
                <RoleChip key={role} role={role} active={inviteRoles.includes(role)} disabled={busyKey === 'create-invitation'} onPress={() => { setInviteError(''); toggleInviteRole(role); }} />
              ))}
            </View>
            {inviteError ? <View style={styles.inviteErrorBox}><Feather name="alert-circle" size={15} color={Colors.danger} /><Text style={styles.inviteErrorText}>{inviteError}</Text></View> : null}
            <Pressable
              style={[styles.createInviteButton, (busyKey === 'create-invitation' || !inviteEmail.trim() || inviteRoles.length === 0) && styles.createInviteButtonDisabled]}
              disabled={busyKey === 'create-invitation' || !inviteEmail.trim() || inviteRoles.length === 0}
              onPress={createInvitation}
            >
              {busyKey === 'create-invitation' ? <ActivityIndicator color={Colors.white} /> : <Text style={styles.createInviteText}>Δημιουργία πρόσκλησης</Text>}
            </Pressable>
          </BottomSheetScrollView>
        </BottomSheet>
      ) : null}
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
  memberHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  memberBadges: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 7 },
  memberRoleBadge: { backgroundColor: Colors.primary + '12', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  memberRoleBadgeText: { color: Colors.primary, fontSize: 10, fontWeight: '700' },
  ownerBadge: { backgroundColor: '#e8f1eb' },
  ownerBadgeText: { color: Colors.text },
  noRoleBadge: { backgroundColor: Colors.background, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  noRoleText: { color: Colors.subtle, fontSize: 10, fontWeight: '600' },
  profileChevron: { color: Colors.subtle, fontSize: 25, fontWeight: '300', paddingLeft: 4, marginTop: -5 },
  manageRolesToggle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderTopColor: Colors.background, marginTop: 12, paddingTop: 11 },
  manageRolesText: { color: Colors.text, fontSize: 11, fontWeight: '700' },
  manageRolesAction: { color: Colors.primary, fontSize: 11, fontWeight: '800' },
  roleManagement: { paddingTop: 10 },
  avatar: { width: 42, height: 42, borderRadius: 21, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  avatarText: { color: Colors.primary, fontWeight: '800', fontSize: 15 },
  avatarImage: { width: 42, height: 42, borderRadius: 21 },
  memberIdentity: { flex: 1 },
  memberName: { color: Colors.text, fontSize: 15, fontWeight: '700', marginBottom: 2 },
  rolesWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 14 },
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
  addMemberButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, backgroundColor: Colors.primary, borderRadius: 12, paddingVertical: 13, paddingHorizontal: 15, marginBottom: 16 },
  addMemberButtonText: { color: Colors.white, fontSize: 13, fontWeight: '800' },
  sheetBackground: { backgroundColor: Colors.white, borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  sheetHandle: { backgroundColor: Colors.offline, width: 38 },
  sheetContent: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 34 },
  sheetHeading: { flexDirection: 'row', alignItems: 'center', gap: 11, marginBottom: 14 },
  sheetHeadingIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: Colors.primary + '12', alignItems: 'center', justifyContent: 'center' },
  sheetHeadingCopy: { flex: 1 },
  sheetTitle: { color: Colors.text, fontSize: 18, fontWeight: '800', marginBottom: 2 },
  sheetNotice: { color: Colors.subtle, backgroundColor: Colors.background, borderRadius: 11, padding: 12, fontSize: 11, lineHeight: 17, marginBottom: 10 },
  inviteErrorBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: '#FCE8E8', borderRadius: 10, padding: 11, marginTop: 14 },
  inviteErrorText: { flex: 1, color: Colors.danger, fontSize: 12, lineHeight: 17 },
  inputLabel: { color: Colors.text, fontSize: 12, fontWeight: '700', marginTop: 5 },
  inputLabel: { color: Colors.text, fontSize: 12, fontWeight: '700', marginTop: 5 },
  inviteInput: { borderWidth: 1, borderColor: Colors.offline, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, color: Colors.text, fontSize: 14, backgroundColor: Colors.background },
  createInviteButton: { backgroundColor: Colors.primary, borderRadius: 10, paddingVertical: 12, alignItems: 'center', justifyContent: 'center', marginTop: 8, minHeight: 43 },
  createInviteButtonDisabled: { opacity: 0.5 },
  createInviteText: { color: Colors.white, fontSize: 13, fontWeight: '800' },
  noticeTitle: { color: Colors.text, fontWeight: '800', fontSize: 14 },
  errorCard: { padding: 14, backgroundColor: '#FCE8E8', borderRadius: 12, marginBottom: 12 },
  errorText: { color: '#9B2020', fontSize: 13 },
  retryText: { color: Colors.primary, fontWeight: '700', marginTop: 8 },
});
