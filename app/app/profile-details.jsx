import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { Colors } from '../constants/colors';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/auth';
import { getCachedProfile, updateCachedProfile, invalidateCachedProfile } from '../lib/profileCache';
import { useAppDialog } from '../context/DialogContext';

export default function ProfileDetailsScreen() {
  const router = useRouter();
  const { userId: routeUserId } = useLocalSearchParams();
  const { user } = useAuth();
  const { showDialog } = useAppDialog();
  const profileUserId = Array.isArray(routeUserId) ? routeUserId[0] : routeUserId || user?.id;
  const isOwnProfile = Boolean(user?.id && profileUserId === user.id);
  const [displayName, setDisplayName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function loadProfile() {
      if (!profileUserId) { setLoading(false); return; }
      try {
        const profile = await getCachedProfile(profileUserId);
        if (cancelled) return;
        setDisplayName(profile.displayName || profile.fullName);
        setAvatarUrl(profile.avatarUrl);
      } catch (error) {
        if (!cancelled) showDialog({ title: 'Το προφίλ δεν είναι διαθέσιμο', message: error.message || 'Δεν ήταν δυνατή η φόρτωση του προφίλ.' });
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadProfile();
    return () => { cancelled = true; };
  }, [profileUserId]);

  async function saveProfile() {
    if (!isOwnProfile || !user?.id || saving) return;
    setSaving(true);
    try {
      const { error } = await supabase.from('profiles')
        .update({ display_name: displayName.trim() || null }).eq('user_id', user.id);
      if (error) throw error;
      updateCachedProfile(user.id, { displayName: displayName.trim() });
      setEditing(false);
    } catch (error) {
      showDialog({ title: 'Η ενημέρωση προφίλ απέτυχε', message: error.message || 'Δεν ήταν δυνατή η αποθήκευση του προφίλ.' });
    } finally { setSaving(false); }
  }

  async function uploadAvatar(asset) {
    if (!isOwnProfile || !user?.id) return;
    const mimeType = asset.mimeType?.toLowerCase();
    const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
    const fileExt = extensions[mimeType];
    if (!fileExt) {
      showDialog({ title: 'Μη υποστηριζόμενη εικόνα', message: 'Επίλεξε εικόνα JPEG, PNG ή WebP.' });
      return;
    }
    setSaving(true);
    try {
      const filePath = `${user.id}/avatar.${fileExt}`;
      const formData = new FormData();
      formData.append('file', { uri: asset.uri, name: `avatar.${fileExt}`, type: mimeType });
      const { error: uploadError } = await supabase.storage.from('farm-avatars').upload(filePath, formData, {
        upsert: true, contentType: mimeType,
      });
      if (uploadError) throw uploadError;
      const { error: profileError } = await supabase.from('profiles')
        .update({ avatar_path: filePath }).eq('user_id', user.id);
      if (profileError) throw profileError;
      invalidateCachedProfile(user.id);
      const refreshedProfile = await getCachedProfile(user.id, { forceRefresh: true });
      setAvatarUrl(refreshedProfile.avatarUrl);
    } catch (error) {
      showDialog({ title: 'Η μεταφόρτωση εικόνας προφίλ απέτυχε', message: error.message || 'Δεν ήταν δυνατή η μεταφόρτωση της εικόνας προφίλ.' });
    } finally { setSaving(false); }
  }

  async function pickImage() {
    if (!isOwnProfile) return;
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        showDialog({ title: 'Απαιτείται άδεια', message: 'Επίτρεψε την πρόσβαση στη συλλογή φωτογραφιών.' });
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.5,
      });
      if (!result.canceled && result.assets?.[0]) await uploadAvatar(result.assets[0]);
    } catch (error) {
      showDialog({ title: 'Η επιλογή εικόνας απέτυχε', message: error.message || 'Δεν ήταν δυνατή η επιλογή εικόνας.' });
    }
  }

  if (loading) return <SafeAreaView style={styles.safe}><View style={styles.center}><ActivityIndicator color={Colors.primary} /><Text style={styles.muted}>Φόρτωση προφίλ…</Text></View></SafeAreaView>;

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
        <Text style={styles.title}>{isOwnProfile ? 'Προφίλ & στοιχεία λογαριασμού' : 'Προφίλ μέλους'}</Text>
        <Text style={styles.subtitle}>{isOwnProfile ? 'Τα προσωπικά σου στοιχεία παραμένουν συνδεδεμένα με τον λογαριασμό σου, ανεξάρτητα από την εκμετάλλευση που χρησιμοποιείς.' : 'Στοιχεία προφίλ μέλους της ενεργής εκμετάλλευσης.'}</Text>

        <View style={styles.card}>
          <View style={styles.profileRow}>
            <Pressable onPress={pickImage} disabled={!isOwnProfile || saving} style={styles.avatarWrap}>
              {avatarUrl ? <Image source={{ uri: avatarUrl }} style={styles.avatar} /> : (
                <View style={styles.avatarFallback}><Text style={styles.avatarText}>{(displayName || (isOwnProfile ? user?.email : '') || '?')[0].toUpperCase()}</Text></View>
              )}
              {isOwnProfile ? <Text style={styles.changePhoto}>Αλλαγή</Text> : null}
            </Pressable>
            <View style={styles.profileCopy}>
              {editing ? (
                <TextInput value={displayName} onChangeText={setDisplayName} placeholder="Όνομα εμφάνισης" placeholderTextColor={Colors.subtle} style={styles.nameInput} autoFocus maxLength={80} />
              ) : <Text style={styles.name}>{displayName || (isOwnProfile ? 'Πρόσθεσε το όνομα εμφάνισης' : 'Όνομα μη διαθέσιμο')}</Text>}
              {isOwnProfile ? <Text style={styles.email}>{user?.email}</Text> : <Text style={styles.muted}>Μέλος της εκμετάλλευσης</Text>}
              {isOwnProfile ? <Text style={styles.muted}>Μέλος από {user?.created_at ? new Date(user.created_at).getFullYear() : '—'}</Text> : null}
            </View>
          </View>
          {isOwnProfile ? (
            <Pressable style={styles.saveButton} onPress={editing ? saveProfile : () => setEditing(true)} disabled={saving}>
              <Text style={styles.saveButtonText}>{saving ? 'Αποθήκευση…' : editing ? 'Αποθήκευση ονόματος εμφάνισης' : 'Επεξεργασία ονόματος εμφάνισης'}</Text>
            </Pressable>
          ) : null}
        </View>

        {isOwnProfile ? <View style={styles.section}>
          <Text style={styles.sectionTitle}>ΣΤΟΙΧΕΙΑ ΣΥΝΔΕΣΗΣ</Text>
          <View style={styles.card}>
            <View style={styles.infoRow}><Text style={styles.infoLabel}>Email</Text><Text style={styles.infoValue}>{user?.email || '—'}</Text></View>
            <Text style={styles.note}>Η αλλαγή email και κωδικού δεν υποστηρίζεται ακόμη από αυτή την οθόνη.</Text>
          </View>
        </View>

        </View> : null}

        {isOwnProfile ? <View style={styles.section}>
          <Text style={styles.sectionTitle}>TAXIS / ΑΑΔΕ</Text>
          <View style={styles.card}>
            <Text style={styles.taxisTitle}>Σύνδεση με TAXIS</Text>
            <Text style={styles.note}>Η διασύνδεση θα συνδέεται με το προσωπικό σου προφίλ και όχι με μία συγκεκριμένη εκμετάλλευση. Η αυτόματη εισαγωγή δηλωμένων αγροτεμαχίων δεν είναι ακόμη διαθέσιμη.</Text>
            <Pressable style={styles.taxisButton} onPress={() => showDialog({ title: 'Σύντομα διαθέσιμο', message: 'Η διασύνδεση με το TAXIS προγραμματίζεται για μελλοντική έκδοση.' })}>
              <Text style={styles.taxisButtonText}>Σύνδεση με TAXIS — σύντομα</Text>
            </Pressable>
          </View>
        </View> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  content: { padding: 16, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  back: { color: Colors.primary, fontWeight: '700', marginBottom: 12 },
  title: { color: Colors.text, fontSize: 24, fontWeight: '800' },
  subtitle: { color: Colors.subtle, fontSize: 12, lineHeight: 18, marginTop: 6, marginBottom: 18 },
  card: { backgroundColor: Colors.white, borderRadius: 14, padding: 15, elevation: 1 },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 13 },
  avatarWrap: { alignItems: 'center', gap: 5 },
  avatar: { width: 58, height: 58, borderRadius: 29 },
  avatarFallback: { width: 58, height: 58, borderRadius: 29, backgroundColor: Colors.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: Colors.white, fontSize: 23, fontWeight: '800' },
  changePhoto: { color: Colors.primary, fontSize: 10, fontWeight: '700' },
  profileCopy: { flex: 1, gap: 4 },
  name: { color: Colors.text, fontSize: 16, fontWeight: '800' },
  nameInput: { color: Colors.text, fontSize: 15, borderBottomWidth: 1, borderBottomColor: Colors.primary, paddingVertical: 4 },
  email: { color: Colors.text, fontSize: 12, fontWeight: '600' },
  muted: { color: Colors.subtle, fontSize: 11 },
  saveButton: { backgroundColor: Colors.primary + '12', borderRadius: 10, padding: 12, alignItems: 'center', marginTop: 15 },
  saveButtonText: { color: Colors.primary, fontWeight: '800', fontSize: 12 },
  section: { marginTop: 22 },
  sectionTitle: { color: Colors.subtle, fontSize: 11, fontWeight: '800', letterSpacing: 0.8, marginBottom: 8, marginLeft: 4 },
  infoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  infoLabel: { color: Colors.subtle, fontSize: 12 },
  infoValue: { color: Colors.text, fontSize: 12, fontWeight: '700', flexShrink: 1 },
  note: { color: Colors.subtle, fontSize: 11, lineHeight: 17, marginTop: 9 },
  taxisTitle: { color: Colors.text, fontSize: 15, fontWeight: '800' },
  taxisButton: { backgroundColor: Colors.primary, borderRadius: 10, padding: 12, alignItems: 'center', marginTop: 13 },
  taxisButtonText: { color: Colors.white, fontSize: 12, fontWeight: '800' },
});
