import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { Colors } from '../constants/colors';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/auth';

export default function ProfileDetailsScreen() {
  const router = useRouter();
  const { user } = useAuth();
  const [fullName, setFullName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function loadProfile() {
      if (!user?.id) { setLoading(false); return; }
      try {
        const { data, error } = await supabase.from('profiles')
          .select('full_name,avatar_path').eq('user_id', user.id).single();
        if (error) throw error;
        if (cancelled) return;
        setFullName(data.full_name ?? '');
        if (data.avatar_path) {
          const { data: signedImage, error: signedError } = await supabase.storage
            .from('farm-avatars').createSignedUrl(data.avatar_path, 60 * 60);
          if (signedError) throw signedError;
          if (!cancelled) setAvatarUrl(signedImage.signedUrl);
        }
      } catch (error) {
        if (!cancelled) Alert.alert('Το προφίλ δεν είναι διαθέσιμο', error.message || 'Δεν ήταν δυνατή η φόρτωση του προφίλ.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    loadProfile();
    return () => { cancelled = true; };
  }, [user?.id]);

  async function saveProfile() {
    if (!user?.id || saving) return;
    setSaving(true);
    try {
      const { error } = await supabase.from('profiles')
        .update({ full_name: fullName.trim() || null }).eq('user_id', user.id);
      if (error) throw error;
      setEditing(false);
    } catch (error) {
      Alert.alert('Η ενημέρωση προφίλ απέτυχε', error.message || 'Δεν ήταν δυνατή η αποθήκευση του προφίλ.');
    } finally { setSaving(false); }
  }

  async function uploadAvatar(asset) {
    if (!user?.id) return;
    const mimeType = asset.mimeType?.toLowerCase();
    const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
    const fileExt = extensions[mimeType];
    if (!fileExt) {
      Alert.alert('Μη υποστηριζόμενη εικόνα', 'Επίλεξε εικόνα JPEG, PNG ή WebP.');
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
      const { data: signedImage, error: signedError } = await supabase.storage
        .from('farm-avatars').createSignedUrl(filePath, 60 * 60);
      if (signedError) throw signedError;
      setAvatarUrl(signedImage.signedUrl);
    } catch (error) {
      Alert.alert('Η μεταφόρτωση εικόνας προφίλ απέτυχε', error.message || 'Δεν ήταν δυνατή η μεταφόρτωση της εικόνας προφίλ.');
    } finally { setSaving(false); }
  }

  async function pickImage() {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Απαιτείται άδεια', 'Επίτρεψε την πρόσβαση στη συλλογή φωτογραφιών.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.5,
      });
      if (!result.canceled && result.assets?.[0]) await uploadAvatar(result.assets[0]);
    } catch (error) {
      Alert.alert('Η επιλογή εικόνας απέτυχε', error.message || 'Δεν ήταν δυνατή η επιλογή εικόνας.');
    }
  }

  if (loading) return <SafeAreaView style={styles.safe}><View style={styles.center}><ActivityIndicator color={Colors.primary} /><Text style={styles.muted}>Φόρτωση προφίλ…</Text></View></SafeAreaView>;

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable onPress={() => router.back()}><Text style={styles.back}>‹ Πίσω</Text></Pressable>
        <Text style={styles.title}>Προφίλ & στοιχεία λογαριασμού</Text>
        <Text style={styles.subtitle}>Τα προσωπικά σου στοιχεία παραμένουν συνδεδεμένα με τον λογαριασμό σου, ανεξάρτητα από την εκμετάλλευση που χρησιμοποιείς.</Text>

        <View style={styles.card}>
          <View style={styles.profileRow}>
            <Pressable onPress={pickImage} disabled={saving} style={styles.avatarWrap}>
              {avatarUrl ? <Image source={{ uri: avatarUrl }} style={styles.avatar} /> : (
                <View style={styles.avatarFallback}><Text style={styles.avatarText}>{(fullName || user?.email || '?')[0].toUpperCase()}</Text></View>
              )}
              <Text style={styles.changePhoto}>Αλλαγή</Text>
            </Pressable>
            <View style={styles.profileCopy}>
              {editing ? (
                <TextInput value={fullName} onChangeText={setFullName} placeholder="Το όνομά σου" placeholderTextColor={Colors.subtle} style={styles.nameInput} autoFocus />
              ) : <Text style={styles.name}>{fullName || 'Πρόσθεσε το όνομά σου'}</Text>}
              <Text style={styles.email}>{user?.email}</Text>
              <Text style={styles.muted}>Μέλος από {user?.created_at ? new Date(user.created_at).getFullYear() : '—'}</Text>
            </View>
          </View>
          <Pressable style={styles.saveButton} onPress={editing ? saveProfile : () => setEditing(true)} disabled={saving}>
            <Text style={styles.saveButtonText}>{saving ? 'Αποθήκευση…' : editing ? 'Αποθήκευση στοιχείων' : 'Επεξεργασία ονόματος'}</Text>
          </Pressable>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>ΣΤΟΙΧΕΙΑ ΣΥΝΔΕΣΗΣ</Text>
          <View style={styles.card}>
            <View style={styles.infoRow}><Text style={styles.infoLabel}>Email</Text><Text style={styles.infoValue}>{user?.email || '—'}</Text></View>
            <Text style={styles.note}>Η αλλαγή email και κωδικού δεν υποστηρίζεται ακόμη από αυτή την οθόνη.</Text>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>TAXIS / ΑΑΔΕ</Text>
          <View style={styles.card}>
            <Text style={styles.taxisTitle}>Σύνδεση με TAXIS</Text>
            <Text style={styles.note}>Η διασύνδεση θα συνδέεται με το προσωπικό σου προφίλ και όχι με μία συγκεκριμένη εκμετάλλευση. Η αυτόματη εισαγωγή δηλωμένων αγροτεμαχίων δεν είναι ακόμη διαθέσιμη.</Text>
            <Pressable style={styles.taxisButton} onPress={() => Alert.alert('Σύντομα διαθέσιμο', 'Η διασύνδεση με το TAXIS προγραμματίζεται για μελλοντική έκδοση.')}>
              <Text style={styles.taxisButtonText}>Σύνδεση με TAXIS — σύντομα</Text>
            </Pressable>
          </View>
        </View>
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
