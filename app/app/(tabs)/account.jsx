import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCallback, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { Colors } from '../../constants/colors';
import { useAuth } from '../../context/auth';
import { useFarm } from '../../context/FarmContext';
import { supabase } from '../../lib/supabase';
import { getCachedProfile } from '../../lib/profileCache';
import { useAppDialog } from '../../context/DialogContext';

function Section({ title, children }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.card}>{children}</View>
    </View>
  );
}

function MenuIcon({ name }) {
  return (
    <View style={styles.menuIcon}>
      <Feather name={name} size={18} color={Colors.subtle} />
    </View>
  );
}

function MenuRow({ icon, title, description, onPress, last = false, action = '›' }) {
  return (
    <Pressable onPress={onPress} style={[styles.menuRow, !last && styles.rowBorder]}>
      <MenuIcon name={icon} />
      <View style={styles.menuCopy}>
        <Text style={styles.menuTitle}>{title}</Text>
        {description ? <Text style={styles.description}>{description}</Text> : null}
      </View>
      <Text style={styles.action}>{action}</Text>
    </Pressable>
  );
}

export default function AccountScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const { activeFarm } = useFarm();
  const { showDialog } = useAppDialog();
  const [profileDisplayName, setProfileDisplayName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState(null);

  useFocusEffect(useCallback(() => {
    let cancelled = false;
    async function loadProfile() {
      if (!user?.id) return;
      try {
        const profile = await getCachedProfile(user.id);
        if (cancelled) return;
        setProfileDisplayName(profile.displayName || profile.fullName);
        setAvatarUrl(profile.avatarUrl);
      } catch {
        if (!cancelled) {
          setProfileDisplayName(user?.user_metadata?.full_name || '');
          setAvatarUrl(null);
        }
      }
    }
    loadProfile();
    return () => { cancelled = true; };
  }, [user?.id]));

  function handleSignOut() {
    showDialog({
      title: 'Αποσύνδεση',
      message: 'Θέλεις σίγουρα να αποσυνδεθείς;',
      options: [
        { label: 'Άκυρο', style: 'cancel' },
        { label: 'Αποσύνδεση', style: 'destructive', onPress: async () => {
          const { error } = await supabase.auth.signOut();
          if (error) showDialog({ title: 'Η αποσύνδεση απέτυχε', message: error.message });
          else router.replace('/login');
        } },
      ],
    });
  }

  const displayName = profileDisplayName || user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'Ο λογαριασμός μου';
  const initial = displayName?.[0]?.toLocaleUpperCase('el-GR') || '?';

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text style={styles.title}>Λογαριασμός</Text>
          <Text style={styles.subtitle}>Προσωπικά στοιχεία και ρυθμίσεις</Text>
        </View>

        <View style={styles.identityCard}>
          <Pressable style={styles.identityRow} onPress={() => router.push('/profile-details')}>
            {avatarUrl ? <Image source={{ uri: avatarUrl }} style={styles.avatar} /> : <View style={styles.avatar}><Text style={styles.avatarText}>{initial}</Text></View>}
            <View style={styles.identityCopy}>
              <Text style={styles.identityName}>{displayName}</Text>
              <Text style={styles.identityEmail}>{user?.email}</Text>
              <Text style={styles.identityHint}>Προσωπικός λογαριασμός</Text>
            </View>
            <Text style={styles.chevron}>›</Text>
          </Pressable>
          <View style={styles.identityDivider} />
          <Pressable style={styles.farmRow} onPress={() => router.push('/farms')}>
            <View style={styles.farmMark}><Text style={styles.farmMarkText}>⌂</Text></View>
            <View style={styles.identityCopy}>
              <Text style={styles.farmLabel}>ΕΝΕΡΓΗ ΕΚΜΕΤΑΛΛΕΥΣΗ</Text>
              <Text style={styles.farmName}>{activeFarm?.name ?? 'Δεν έχει επιλεγεί εκμετάλλευση'}</Text>
              <Text style={styles.identityHint}>{activeFarm ? 'Αλλαγή εκμετάλλευσης' : 'Επίλεξε ή δημιούργησε εκμετάλλευση'}</Text>
            </View>
            <Text style={styles.chevron}>›</Text>
          </Pressable>
        </View>

        <Section title="ΕΚΜΕΤΑΛΛΕΥΣΗ">
          <MenuRow icon="layers" title="Στοιχεία εκμετάλλευσης" description="Χωράφια, πομόνες και δομή" onPress={() => router.push('/farm-management')} />
          <MenuRow icon="users" title="Μέλη & δικαιώματα" description="Μέλη, ρόλοι και προσκλήσεις" onPress={() => router.push('/members')} />
          <MenuRow icon="mail" title="Προσκλήσεις εκμετάλλευσης" description="Προσκλήσεις που έχουν σταλεί σε αυτό το email" onPress={() => router.push('/invitations')} last />
        </Section>

        <Section title="ΡΥΘΜΙΣΕΙΣ ΕΦΑΡΜΟΓΗΣ">
          <MenuRow icon="bell" title="Ειδοποιήσεις" description="Εισερχόμενα και προτιμήσεις ειδοποιήσεων" onPress={() => router.push('/notifications')} />
          <MenuRow icon="sliders" title="Προτιμήσεις εφαρμογής" description="Ενδείξεις αρχικής, καιρός και προγράμματα" onPress={() => router.push('/app-preferences')} />
          <MenuRow icon="cloud-rain" title="Αυτοματισμοί" description="Κανόνες καιρικής προστασίας της εκμετάλλευσης" onPress={() => router.push('/automations')} last />
        </Section>

        <Section title="SMART FARM">
          <View style={styles.aboutRow}>
            <MenuIcon name="info" />
            <View style={styles.menuCopy}>
              <Text style={styles.menuTitle}>Σχετικά με την εφαρμογή</Text>
              <Text style={styles.description}>Έκδοση 0.1.0</Text>
            </View>
            <Text style={styles.aboutValue}>Smart Farm</Text>
          </View>
        </Section>

        <Pressable style={styles.signOutButton} onPress={handleSignOut}>
          <Text style={styles.signOutText}>Αποσύνδεση</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 48 },
  header: { marginTop: 8, marginBottom: 18 },
  title: { color: Colors.text, fontSize: 25, fontWeight: '800' },
  subtitle: { color: Colors.subtle, fontSize: 12, marginTop: 4 },
  identityCard: { backgroundColor: Colors.white, borderRadius: 16, paddingHorizontal: 15, marginBottom: 25, elevation: 2 },
  identityRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 16, gap: 12 },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: Colors.white, fontSize: 20, fontWeight: '800' },
  identityCopy: { flex: 1, gap: 2 },
  identityName: { color: Colors.text, fontSize: 15, fontWeight: '800' },
  identityEmail: { color: Colors.text, fontSize: 12, fontWeight: '600' },
  identityHint: { color: Colors.subtle, fontSize: 10, marginTop: 2 },
  chevron: { color: Colors.subtle, fontSize: 25, paddingHorizontal: 3 },
  identityDivider: { height: 1, backgroundColor: Colors.background },
  farmRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, gap: 12 },
  farmMark: { width: 42, height: 42, borderRadius: 12, backgroundColor: Colors.primary + '12', alignItems: 'center', justifyContent: 'center' },
  farmMarkText: { color: Colors.primary, fontSize: 24, fontWeight: '700' },
  farmLabel: { color: Colors.subtle, fontSize: 9, fontWeight: '800', letterSpacing: 0.7 },
  farmName: { color: Colors.text, fontSize: 14, fontWeight: '800', marginTop: 2 },
  section: { marginBottom: 21 },
  sectionTitle: { color: Colors.subtle, fontSize: 11, fontWeight: '800', letterSpacing: 0.8, marginLeft: 4, marginBottom: 8 },
  card: { backgroundColor: Colors.white, borderRadius: 14, paddingHorizontal: 15, elevation: 1 },
  menuRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 },
  menuIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center' },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: Colors.background },
  menuCopy: { flex: 1, gap: 3 },
  menuTitle: { color: Colors.text, fontSize: 13, fontWeight: '700' },
  description: { color: Colors.subtle, fontSize: 11, lineHeight: 16 },
  action: { color: Colors.primary, fontSize: 22, fontWeight: '500' },
  aboutRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 },
  aboutValue: { color: Colors.subtle, fontSize: 11, fontWeight: '600' },
  signOutButton: { backgroundColor: Colors.danger, borderRadius: 12, padding: 15, alignItems: 'center', marginTop: 2 },
  signOutText: { color: Colors.white, fontWeight: '800', fontSize: 14 },
});
