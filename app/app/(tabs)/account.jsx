import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Switch, Alert, TextInput, Image } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useState, useEffect } from 'react';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/auth';
import { useFarm } from '../../context/FarmContext';
import { useUserPreferences } from '../../context/UserPreferencesContext';
import { Icons } from '../../constants/icons';
import { Colors } from '../../constants/colors';

function Section({ title, children }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.sectionCard}>
        {children}
      </View>
    </View>
  );
}

function TabIcon({ icon, size }) {
  return (
    <Image
      source={icon}
      style={{
        width: size ?? 24,
        height: size ?? 24
      }}
      resizeMode="contain"
    />
  );
}

function ThresholdInput({ value, onΑποθήκευση, decimal = false }) {
  const [text, setText] = useState(String(value));

  useEffect(() => {
    setText(String(value));
  }, [value]);

  return (
    <TextInput
      style={styles.thresholdInput}
      value={text}
      onChangeText={setText}
      onEndΕπεξεργασίαing={() => {
        const num = decimal ? parseFloat(text) : parseInt(text);
        if (!isNaN(num) && num > 0) onΑποθήκευση(num);
        else setText(String(value)); // revert if invalid
      }}
      keyboardType="numeric"
    />
  );
}

function SettingRow({ label, description, value, onValueChange, isLast, switchIcon }) {
  return (
    <View style={[styles.settingRow, !isLast && styles.settingRowBorder]}>
      <View style={styles.settingText}>
        {switchIcon && <TabIcon icon={Icons[switchIcon]} size={22} />}
        <Text style={styles.settingLabel}>{label}</Text>
        {description && (
          <Text style={styles.settingDescription}>{description}</Text>
        )}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: Colors.offline, true: Colors.primary }}
        thumbColor={Colors.white}
      />
    </View>
  );
}

function InfoRow({ label, value, isLast }) {
  return (
    <View style={[styles.infoRow, !isLast && styles.infoRowBorder]}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}

export default function AccountScreen() {
  const { user } = useAuth();
  const { activeFarm } = useFarm();
  const { preferences, updatePreference } = useUserPreferences();
  const router = useRouter();

  const [fullName, setFullName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState(null);
  const [editing, setΕπεξεργασίαing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function loadProfile() {
      if (!user?.id) {
        setFullName('');
        setAvatarUrl(null);
        return;
      }

      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('full_name, avatar_path')
          .eq('user_id', user.id)
          .single();

        if (error) throw error;
        if (cancelled) return;

        setFullName(data.full_name ?? '');

        if (data.avatar_path) {
          const { data: signedImage, error: signedUrlError } = await supabase.storage
            .from('farm-avatars')
            .createSignedUrl(data.avatar_path, 60 * 60);

          if (signedUrlError) throw signedUrlError;
          if (!cancelled) setAvatarUrl(signedImage.signedUrl);
        } else {
          setAvatarUrl(null);
        }
      } catch (error) {
        if (!cancelled) {
          Alert.alert('Το προφίλ δεν είναι διαθέσιμο', error.message || 'Δεν ήταν δυνατή η φόρτωση του προφίλ.');
        }
      }
    }

    loadProfile();
    return () => { cancelled = true; };
  }, [user?.id]);

  async function saveProfile() {
    if (!user?.id) return;

    setSaving(true);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ full_name: fullName.trim() || null })
        .eq('user_id', user.id);

      if (error) throw error;
      setΕπεξεργασίαing(false);
    } catch (error) {
      Alert.alert('Η ενημέρωση προφίλ απέτυχε', error.message || 'Δεν ήταν δυνατή η αποθήκευση του προφίλ.');
    } finally {
      setSaving(false);
    }
  }

  async function pickImage() {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Απαιτείται άδεια', 'Επίτρεψε την πρόσβαση στη συλλογή φωτογραφιών.');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsΕπεξεργασίαing: true,
        aspect: [1, 1],
        quality: 0.5,
      });

      if (!result.canceled && result.assets?.[0]) {
        await uploadAvatar(result.assets[0]);
      }
    } catch (error) {
      Alert.alert('Η επιλογή εικόνας απέτυχε', error.message || 'Δεν ήταν δυνατή η επιλογή εικόνας.');
    }
  }

  async function uploadAvatar(asset) {
    if (!user?.id) return;

    const mimeType = asset.mimeType?.toLowerCase();
    const extensions = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
    };
    const fileExt = extensions[mimeType];

    if (!fileExt) {
      Alert.alert('Μη υποστηριζόμενη εικόνα', 'Επίλεξε εικόνα JPEG, PNG ή WebP.');
      return;
    }

    setSaving(true);
    try {
      const filePath = `${user.id}/avatar.${fileExt}`;
      const formData = new FormData();
      formData.append('file', {
        uri: asset.uri,
        name: `avatar.${fileExt}`,
        type: mimeType,
      });

      const { error: uploadError } = await supabase.storage
        .from('farm-avatars')
        .upload(filePath, formData, {
          upsert: true,
          contentType: mimeType,
        });

      if (uploadError) throw uploadError;

      const { error: profileError } = await supabase
        .from('profiles')
        .update({ avatar_path: filePath })
        .eq('user_id', user.id);

      if (profileError) throw profileError;

      const { data: signedImage, error: signedUrlError } = await supabase.storage
        .from('farm-avatars')
        .createSignedUrl(filePath, 60 * 60);

      if (signedUrlError) throw signedUrlError;
      setAvatarUrl(signedImage.signedUrl);
    } catch (error) {
      Alert.alert('Η μεταφόρτωση εικόνας προφίλ απέτυχε', error.message || 'Δεν ήταν δυνατή η μεταφόρτωση της εικόνας προφίλ.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSignOut() {
    Alert.alert(
      'Αποσύνδεση',
      'Θέλεις σίγουρα να αποσυνδεθείς;',
      [
        { text: 'Άκυρο', style: 'cancel' },
        {
          text: 'Αποσύνδεση',
          style: 'destructive',
          onPress: async () => {
            await supabase.auth.signOut();
            router.replace('/login');
          },
        },
      ]
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: Colors.background }}>
      <ScrollView style={styles.container} contentContainerStyle={styles.content}>

        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.title}>Λογαριασμός</Text>
        </View>

        {/* Profile */}
<Section title="Προφίλ">
  <View style={styles.profileRow}>
    {/* Avatar */}
    <TouchableOpacity onPress={pickImage} style={styles.avatarContainer}>
      {avatarUrl ? (
        <Image source={{ uri: avatarUrl }} style={styles.avatarImage} />
      ) : (
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>
            {fullName?.[0]?.toUpperCase() ?? user?.email?.[0]?.toUpperCase() ?? '?'}
          </Text>
        </View>
      )}
      <View style={styles.avatarΕπεξεργασίαBadge}>
        <Text style={styles.avatarΕπεξεργασίαBadgeText}>📷</Text>
      </View>
    </TouchableOpacity>

    {/* Name / Email */}
    <View style={styles.profileInfo}>
      {editing ? (
        <TextInput
          style={styles.nameInput}
          value={fullName}
          onChangeText={setFullName}
          placeholder="Το όνομά σου"
          placeholderTextColor={Colors.subtle}
          autoFocus
        />
      ) : (
        <Text style={styles.profileName}>
          {fullName || 'Πρόσθεσε το όνομά σου'}
        </Text>
      )}
      <Text style={styles.profileEmail}>{user?.email}</Text>
      <Text style={styles.profileSince}>
        Μέλος από {new Date(user?.created_at).getFullYear()}
      </Text>
    </View>

    {/* Επεξεργασία / Αποθήκευση button */}
    <TouchableOpacity
      style={styles.editButton}
      onPress={editing ? saveProfile : () => setΕπεξεργασίαing(true)}
      disabled={saving}
    >
      <Text style={styles.editButtonText}>
        {saving ? '...' : editing ? 'Αποθήκευση' : 'Επεξεργασία'}
      </Text>
    </TouchableOpacity>
  </View>
</Section>

        {/* Active farm */}
        <Section title="Εκμετάλλευση">
          <View style={styles.taxisRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.taxisTitle}>{activeFarm?.name ?? 'Δεν έχει επιλεγεί εκμετάλλευση'}</Text>
              <Text style={styles.taxisSubtitle}>
                {activeFarm?.timezone ?? 'Επιλέξτε ή δημιουργήστε εκμετάλλευση'}
              </Text>
            </View>
            <View style={styles.farmActions}>
              <TouchableOpacity
                style={styles.taxisButton}
                onPress={() => router.push('/farms')}
              >
                <Text style={styles.taxisButtonText}>Αλλαγή</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.membersButton}
                onPress={() => router.push('/farm-management')}
              >
                <Text style={styles.membersButtonText}>Διαχείριση</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Section>

        <Section title="Ειδοποιήσεις">
          <View style={styles.taxisRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.taxisTitle}>Εισερχόμενα και προτιμήσεις</Text>
              <Text style={styles.taxisSubtitle}>Προσωπικές ειδοποιήσεις και κατηγορίες εντός εφαρμογής</Text>
            </View>
            <TouchableOpacity style={styles.taxisButton} onPress={() => router.push('/notifications')}>
              <Text style={styles.taxisButtonText}>Άνοιγμα</Text>
            </TouchableOpacity>
          </View>
        </Section>

        {/* TAXIS */}
        <Section title="Στοιχεία TAXIS / ΑΑΔΕ">
          <View style={styles.taxisRow}>
            <View>
              <Text style={styles.taxisTitle}>Σύνδεση με TAXIS</Text>
              <Text style={styles.taxisSubtitle}>
                Αυτόματη εισαγωγή των δηλωμένων χωραφιών σου
              </Text>
            </View>
            <TouchableOpacity
              style={styles.taxisButton}
              onPress={() => Alert.alert('Σύντομα διαθέσιμο', 'Η διασύνδεση με το TAXIS προγραμματίζεται για μελλοντική έκδοση.')}
            >
              <Text style={styles.taxisButtonText}>Σύνδεση</Text>
            </TouchableOpacity>
          </View>
        </Section>

        {/* Dashboard Toggles */}
        <Section title="Αρχική - Ενδείξεις">
          <SettingRow
            switchIcon='temperature'
            label="Θερμοκρασία"
            value={preferences.show_temperature}
            onValueChange={(val) => updatePreference('show_temperature', val)}
          />
          <SettingRow
            switchIcon='humidity'
            label="Υγρασία"
            value={preferences.show_humidity}
            onValueChange={(val) => updatePreference('show_humidity', val)}
          />
          <SettingRow
            switchIcon='wind'
            label="Ταχύτητα Ανέμου"
            value={preferences.show_wind}
            onValueChange={(val) => updatePreference('show_wind', val)}
          />
          <SettingRow
            switchIcon='rain'
            label="Βροχή"
            value={preferences.show_rain}
            onValueChange={(val) => updatePreference('show_rain', val)}
          />
        </Section>

        {/* Dashboard window */}
        <Section title="Παράθυρο προγραμμάτων">
          <View style={styles.thresholdRow}>
            <Text style={styles.thresholdLabel}>Επόμενα προγράμματα (ώρες)</Text>
            <ThresholdInput
              value={preferences.schedule_window_hours}
              onΑποθήκευση={(val) => updatePreference('schedule_window_hours', Math.min(168, val))}
            />
          </View>
          <Text style={{ color: Colors.subtle, fontSize: 11, lineHeight: 16, paddingHorizontal: 14, paddingBottom: 13 }}>
            Οι προσωπικές ρυθμίσεις αποθηκεύονται σε αυτή τη συσκευή. Τα όρια ασφαλείας και οι κανόνες λειτουργίας ορίζονται ξεχωριστά σε επίπεδο σταθμού.
          </Text>
        </Section>

        {/* Weather */}
        <Section title="Καιρός">
          <SettingRow
            label="🌤️ Εμφάνιση καιρού"
            description="Εμφάνιση πρόβλεψης καιρού στην αρχική"
            value={preferences.weather_enabled}
            onValueChange={(val) => updatePreference('weather_enabled', val)}
            isLast
          />
        </Section>

        {/* App Info */}
        <Section title="Σχετικά με την εφαρμογή">
          <InfoRow label="Έκδοση" value="0.1.0" />
          <InfoRow label="Περιβάλλον" value="Ανάπτυξη" />
          <InfoRow label="Βάση δεδομένων" value="Supabase" isLast />
        </Section>

        {/* Αποσύνδεση */}
        <TouchableOpacity style={styles.signOutButton} onPress={handleSignOut}>
          <Text style={styles.signOutText}>Αποσύνδεση</Text>
        </TouchableOpacity>

      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  content: {
    padding: 16,
    paddingBottom: 48,
  },
  header: {
    marginBottom: 16,
    marginTop: 8,
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: Colors.text,
  },
  section: {
    marginBottom: 24,
  },avatarContainer: {
  position: 'relative',
},
avatarImage: {
  width: 52,
  height: 52,
  borderRadius: 26,
},
avatarΕπεξεργασίαBadge: {
  position: 'absolute',
  bottom: -2,
  right: -2,
  backgroundColor: Colors.white,
  borderRadius: 10,
  width: 20,
  height: 20,
  alignItems: 'center',
  justifyContent: 'center',
},
avatarΕπεξεργασίαBadgeText: {
  fontSize: 11,
},
profileName: {
  fontSize: 16,
  fontWeight: '700',
  color: Colors.text,
},
nameInput: {
  fontSize: 16,
  fontWeight: '700',
  color: Colors.text,
  borderBottomWidth: 1,
  borderBottomColor: Colors.primary,
  paddingBottom: 2,
  marginBottom: 2,
},
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.subtle,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
    marginLeft: 4,
  },
  sectionCard: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    overflow: 'hidden',
    shadowColor: Colors.text,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    gap: 12,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: Colors.white,
    fontSize: 22,
    fontWeight: 'bold',
  },
  profileInfo: {
    flex: 1,
  },
  profileEmail: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.text,
  },
  profileSince: {
    fontSize: 12,
    color: Colors.subtle,
    marginTop: 2,
  },
  editButton: {
    backgroundColor: Colors.background,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  editButtonText: {
    color: Colors.primary,
    fontWeight: '600',
    fontSize: 13,
  },
  taxisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
  },
  taxisTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.text,
  },
  taxisSubtitle: {
    fontSize: 12,
    color: Colors.subtle,
    marginTop: 2,
  },
  taxisButton: {
    backgroundColor: Colors.primary,
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  taxisButtonText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 13,
  },
  farmActions: {
    alignItems: 'flex-end',
    gap: 8,
  },
  membersButton: {
    backgroundColor: Colors.background,
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  membersButtonText: {
    color: Colors.primary,
    fontWeight: '700',
    fontSize: 13,
  },
  stationRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
  },
  stationName: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.text,
  },
  stationFields: {
    fontSize: 12,
    color: Colors.subtle,
    marginTop: 2,
  },
  configButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.background,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  configButtonText: {
    fontSize: 13,
    color: Colors.text,
    fontWeight: '500',
  },
  addStationButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: Colors.background,
  },
  addStationText: {
    color: Colors.primary,
    fontWeight: '700',
    fontSize: 14,
  },
  settingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
  },
  settingRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: Colors.background,
  },
  settingText: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginRight: 12,
  },
  settingLabel: {
    fontSize: 14,
    color: Colors.text,
    fontWeight: '500',
  },
  settingDescription: {
    fontSize: 12,
    color: Colors.subtle,
    marginTop: 2,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
  },
  infoRowBorder: {
    borderBottomWidth: 1,
    borderBottomColor: Colors.background,
  },
  infoLabel: {
    fontSize: 15,
    color: Colors.subtle,
  },
  infoValue: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.text,
  },
  signOutButton: {
    backgroundColor: Colors.danger,
    borderRadius: 12,
    padding: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  signOutText: {
    color: Colors.white,
    fontWeight: '700',
    fontSize: 16,
  },
  thresholdRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 14,
  },
  thresholdLabel: {
    fontSize: 14,
    color: Colors.text,
    flex: 1,
  },
  thresholdInput: {
    backgroundColor: Colors.background,
    borderRadius: 8,
    padding: 8,
    width: 70,
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '700',
    color: Colors.primary,
  },
});