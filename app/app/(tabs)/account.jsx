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
      <View style={styles.sectionCard}>{children}</View>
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

function MenuRow({ icon, title, description, onPress, last = false }) {
  return (
    <Pressable onPress={onPress} style={[styles.menuRow, !last && styles.rowBorder]}>
      <MenuIcon name={icon} />
      <View style={styles.menuCopy}>
        <Text style={styles.menuTitle}>{title}</Text>
        {description ? <Text style={styles.description}>{description}</Text> : null}
      </View>
      <Feather name="chevron-right" size={20} color={Colors.subtle} />
    </Pressable>
  );
}

function FarmAction({ icon, label, onPress, last = false }) {
  return (
    <Pressable onPress={onPress} style={[styles.farmAction, last && styles.farmActionBorder]}>
      <Feather name={icon} size={15} color={Colors.primary} />
      <Text style={styles.farmActionText}>{label}</Text>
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
          <Text style={styles.subtitle}>Ο προσωπικός σου λογαριασμός και οι εκμεταλλεύσεις σου</Text>
        </View>

        <View style={styles.profileCard}>
          <Pressable style={styles.profileRow} onPress={() => router.push('/profile-details')}>
            {avatarUrl ? (
              <Image source={{ uri: avatarUrl }} style={styles.avatar} />
            ) : (
              <View style={styles.avatarFallback}><Text style={styles.avatarText}>{initial}</Text></View>
            )}
            <View style={styles.profileCopy}>
              <Text style={styles.cardEyebrow}>ΠΡΟΣΩΠΙΚΟΣ ΛΟΓΑΡΙΑΣΜΟΣ</Text>
              <Text style={styles.profileName} numberOfLines={1}>{displayName}</Text>
              <Text style={styles.profileEmail} numberOfLines={1}>{user?.email}</Text>
            </View>
            <Feather name="chevron-right" size={21} color={Colors.subtle} />
          </Pressable>
        </View>

        <View style={styles.farmCard}>
          <Pressable style={styles.farmHeader} onPress={() => router.push('/farm-hub')}>
            <View style={styles.farmIcon}>
              <Feather name="home" size={21} color={Colors.primary} />
            </View>
            <View style={styles.farmCopy}>
              <Text style={styles.cardEyebrow}>ΕΝΕΡΓΗ ΕΚΜΕΤΑΛΛΕΥΣΗ</Text>
              <Text style={styles.farmName} numberOfLines={2}>
                {activeFarm?.name ?? 'Δεν έχει επιλεγεί εκμετάλλευση'}
              </Text>
              <Text style={styles.farmHint}>
                {activeFarm ? 'Δες τις εκμεταλλεύσεις του λογαριασμού σου' : 'Επίλεξε ή δημιούργησε την πρώτη σου εκμετάλλευση'}
              </Text>
            </View>
            <Feather name="chevron-right" size={21} color={Colors.subtle} />
          </Pressable>
          <View style={styles.farmActions}>
            <FarmAction icon="repeat" label="Αλλαγή" onPress={() => router.push('/farms')} />
            <FarmAction icon="plus" label="Νέα εκμετάλλευση" onPress={() => router.push('/farms?create=1')} last />
          </View>
        </View>

        <Section title="ΔΙΑΧΕΙΡΙΣΗ ΕΚΜΕΤΑΛΛΕΥΣΗΣ">
          <MenuRow icon="layers" title="Στοιχεία εκμετάλλευσης" description="Χωράφια, πομόνες και δομή" onPress={() => router.push('/farm-management')} />
          <MenuRow icon="users" title="Μέλη & δικαιώματα" description="Μέλη, ρόλοι και διαχείριση πρόσβασης" onPress={() => router.push('/members')} />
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
          <Feather name="log-out" size={16} color={Colors.danger} />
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
  subtitle: { color: Colors.subtle, fontSize: 12, marginTop: 4, lineHeight: 18 },
  profileCard: { backgroundColor: Colors.white, borderRadius: 16, paddingHorizontal: 15, marginBottom: 12, elevation: 2 },
  profileRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 16, gap: 12 },
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: Colors.background },
  avatarFallback: { width: 52, height: 52, borderRadius: 26, backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: Colors.white, fontSize: 21, fontWeight: '800' },
  profileCopy: { flex: 1, gap: 3 },
  cardEyebrow: { color: Colors.subtle, fontSize: 9, fontWeight: '800', letterSpacing: 0.75 },
  profileName: { color: Colors.text, fontSize: 15, fontWeight: '800' },
  profileEmail: { color: Colors.subtle, fontSize: 11 },
  farmCard: { backgroundColor: Colors.white, borderRadius: 16, marginBottom: 25, elevation: 2, overflow: 'hidden' },
  farmHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 15, paddingTop: 16, paddingBottom: 14, gap: 12 },
  farmIcon: { width: 46, height: 46, borderRadius: 13, backgroundColor: Colors.primary + '12', alignItems: 'center', justifyContent: 'center' },
  farmCopy: { flex: 1, gap: 3 },
  farmName: { color: Colors.text, fontSize: 16, fontWeight: '800' },
  farmHint: { color: Colors.subtle, fontSize: 10, lineHeight: 15 },
  farmActions: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: Colors.background },
  farmAction: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, minHeight: 43 },
  farmActionBorder: { borderLeftWidth: 1, borderLeftColor: Colors.background },
  farmActionText: { color: Colors.primary, fontSize: 11, fontWeight: '800' },
  section: { marginBottom: 21 },
  sectionTitle: { color: Colors.subtle, fontSize: 11, fontWeight: '800', letterSpacing: 0.8, marginLeft: 4, marginBottom: 8 },
  sectionCard: { backgroundColor: Colors.white, borderRadius: 14, paddingHorizontal: 15, elevation: 1 },
  menuRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 },
  menuIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: Colors.background, alignItems: 'center', justifyContent: 'center' },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: Colors.background },
  menuCopy: { flex: 1, gap: 3 },
  menuTitle: { color: Colors.text, fontSize: 13, fontWeight: '700' },
  description: { color: Colors.subtle, fontSize: 11, lineHeight: 16 },
  aboutRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 },
  aboutValue: { color: Colors.subtle, fontSize: 11, fontWeight: '600' },
  signOutButton: { backgroundColor: Colors.white, borderRadius: 12, padding: 14, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, marginTop: 2 },
  signOutText: { color: Colors.danger, fontWeight: '800', fontSize: 13 },
});
