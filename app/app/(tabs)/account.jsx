import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Switch, Alert, TextInput, Image } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useState, useEffect } from 'react';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/auth';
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

function ThresholdInput({ value, onSave, decimal = false }) {
  const [text, setText] = useState(String(value));

  useEffect(() => {
    setText(String(value));
  }, [value]);

  return (
    <TextInput
      style={styles.thresholdInput}
      value={text}
      onChangeText={setText}
      onEndEditing={() => {
        const num = decimal ? parseFloat(text) : parseInt(text);
        if (!isNaN(num) && num > 0) onSave(num);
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
  const { preferences, updatePreference } = useUserPreferences();
  const router = useRouter();

  const [fullName, setFullName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    loadProfile();
  }, []);

  async function loadProfile() {
    const { data, error } = await supabase
      .from('profiles')
      .select('full_name, avatar_url')
      .eq('user_id', user.id)
      .single();

    if (data) {
      setFullName(data.full_name ?? '');
      setAvatarUrl(data.avatar_url);
    }
  }

  async function saveProfile() {
      setSaving(true);
  const { error } = await supabase
    .from('profiles')
    .upsert({
      user_id: user.id,
      full_name: fullName,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' });

  if (error) {
    console.log('Profile save error:', JSON.stringify(error));
    Alert.alert('Error', error.message);
  } else {
    setEditing(false);
  }
  setSaving(false);
  }

  async function pickImage() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Permission needed', 'Please allow access to your photo library');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.5,
    });

    if (!result.canceled) {
      await uploadAvatar(result.assets[0].uri);
    }
  }

  async function uploadAvatar(uri) {
    setSaving(true);
    try {
      const fileExt = uri.split('.').pop().toLowerCase();
      const filePath = `${user.id}/avatar.${fileExt}`;

      const formData = new FormData();
      formData.append('file', {
        uri,
        name: `avatar.${fileExt}`,
        type: `image/${fileExt}`,
      });

      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(filePath, formData, { 
          upsert: true,
          contentType: `image/${fileExt}`,
        });

      if (uploadError) {
        console.log('Upload error:', JSON.stringify(uploadError));
        throw uploadError;
      }

      const { data } = supabase.storage
        .from('avatars')
        .getPublicUrl(filePath);

      const { error: profileError } = await supabase
        .from('profiles')
        .upsert({
          user_id: user.id,
          avatar_url: data.publicUrl,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id' });

      if (profileError) {
        console.log('Profile update error:', JSON.stringify(profileError));
        throw profileError;
      }

      setAvatarUrl(data.publicUrl);
    } catch (error) {
      console.log('Full error:', JSON.stringify(error));
      Alert.alert('Error', error.message);
    }
    setSaving(false);
  }

  async function handleSignOut() {
    Alert.alert(
      'Sign Out',
      'Are you sure you want to sign out?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out',
          style: 'destructive',
          onPress: async () => {
            await supabase.auth.signOut();
            router.replace('/login');
          },
        },
      ]
    );
  }

  async function handleSignOut() {
    Alert.alert(
      'Sign Out',
      'Are you sure you want to sign out?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign Out',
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
      <View style={styles.avatarEditBadge}>
        <Text style={styles.avatarEditBadgeText}>📷</Text>
      </View>
    </TouchableOpacity>

    {/* Name / Email */}
    <View style={styles.profileInfo}>
      {editing ? (
        <TextInput
          style={styles.nameInput}
          value={fullName}
          onChangeText={setFullName}
          placeholder="Your name"
          placeholderTextColor={Colors.subtle}
          autoFocus
        />
      ) : (
        <Text style={styles.profileName}>
          {fullName || 'Add your name'}
        </Text>
      )}
      <Text style={styles.profileEmail}>{user?.email}</Text>
      <Text style={styles.profileSince}>
        Member since {new Date(user?.created_at).getFullYear()}
      </Text>
    </View>

    {/* Edit / Save button */}
    <TouchableOpacity
      style={styles.editButton}
      onPress={editing ? saveProfile : () => setEditing(true)}
      disabled={saving}
    >
      <Text style={styles.editButtonText}>
        {saving ? '...' : editing ? 'Save' : 'Edit'}
      </Text>
    </TouchableOpacity>
  </View>
</Section>

        {/* TAXIS */}
        <Section title="Στοιχεία TAXIS / ΑΑΔΕ">
          <View style={styles.taxisRow}>
            <View>
              <Text style={styles.taxisTitle}>Connect to TAXIS</Text>
              <Text style={styles.taxisSubtitle}>
                Auto-import your declared fields
              </Text>
            </View>
            <TouchableOpacity
              style={styles.taxisButton}
              onPress={() => Alert.alert('Coming Soon', 'TAXIS integration is planned for a future update!')}
            >
              <Text style={styles.taxisButtonText}>Σύνδεση</Text>
            </TouchableOpacity>
          </View>
        </Section>

        {/* Pump Stations */}
        <Section title="Πομόνες">
          {/* Dummy stations for now */}
          {[
            { id: '1', name: 'North Station', fields: 2 },
            { id: '2', name: 'South Station', fields: 1 },
          ].map((station, index, arr) => (
            <View
              key={station.id}
              style={[styles.stationRow, index < arr.length - 1 && styles.infoRowBorder]}
            >
              <View>
                <Text style={styles.stationName}>{station.name}</Text>
                <Text style={styles.stationFields}>
                  {station.fields} field{station.fields > 1 ? 's' : ''}
                </Text>
              </View>
              <TouchableOpacity style={styles.configButton}>
                <TabIcon icon={Icons.config} size='14' />
                <Text style={styles.configButtonText}>Config</Text>
              </TouchableOpacity>
            </View>
          ))}
          <TouchableOpacity style={styles.addStationButton}>
            <TabIcon icon={Icons.add} size='18' />
            <Text style={styles.addStationText}>Προσθήκη</Text>
          </TouchableOpacity>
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
            switchIcon='waterPressure'
            label="Πίεση Νερού"
            value={preferences.show_water_pressure}
            onValueChange={(val) => updatePreference('show_water_pressure', val)}
          />
          <SettingRow
            switchIcon='soilMoisture'
            label="Υγρασία Εδάφους"
            value={preferences.show_soil_moisture}
            onValueChange={(val) => updatePreference('show_soil_moisture', val)}
          />
          <SettingRow
            switchIcon='rain'
            label="Βροχή"
            value={preferences.show_rain}
            onValueChange={(val) => updatePreference('show_rain', val)}
          />
        </Section>

        {/* Alert Thresholds */}
        <Section title="Όρια Ειδοποιήσεων">
          <View style={styles.thresholdRow}>
            <Text style={styles.thresholdLabel}>💨 Άνεμος (km/h)</Text>
            <ThresholdInput
            value={preferences.alert_wind_threshold}
            onSave={(val) => updatePreference('alert_wind_threshold', val)}
          />
          </View>
          <View style={[styles.thresholdRow, styles.infoRowBorder]}>
            <Text style={styles.thresholdLabel}>💧 Πίεση αντλίας (bar)</Text>
            <ThresholdInput
            value={preferences.alert_pressure_low}
            onSave={(val) => updatePreference('alert_pressure_low', val)}
            decimal={true}  // ← allows 1.5, 2.3 etc
          />
          </View>
          <View style={[styles.thresholdRow, styles.infoRowBorder]}>
            <Text style={styles.thresholdLabel}>🌧️ Βροχή (mm)</Text>
            <ThresholdInput
              value={preferences.alert_rain_mm}
              onSave={(val) => updatePreference('alert_rain_mm', val)}
              decimal={true}
            />
          </View>
          <View style={[styles.thresholdRow, styles.infoRowBorder]}>
            <Text style={styles.thresholdLabel}>⏱ Cooldown αντλίας (δευτ.)</Text>
            <ThresholdInput
              value={preferences.cooldown_seconds}
              onSave={(val) => updatePreference('cooldown_seconds', val)}
            />
          </View>
          <View style={[styles.thresholdRow, styles.infoRowBorder]}>
            <Text style={styles.thresholdLabel}>📅 Εύρος προγράμματος (ώρες)</Text>
            <ThresholdInput
              value={preferences.schedule_window_hours}
              onSave={(val) => updatePreference('schedule_window_hours', val)}
            />
          </View>
        </Section>

        {/* Weather */}
        <Section title="Καιρός">
          <SettingRow
            label="🌤️ Εμφάνιση καιρού"
            description="Εμφάνιση πρόβλεψης καιρού στο dashboard"
            value={preferences.weather_enabled}
            onValueChange={(val) => updatePreference('weather_enabled', val)}
            isLast
          />
        </Section>

        {/* App Info */}
        <Section title="Σχετικά με την εφαρμογή">
          <InfoRow label="Version" value="0.1.0" />
          <InfoRow label="Environment" value="Development" />
          <InfoRow label="Database" value="Supabase" isLast />
        </Section>

        {/* Sign Out */}
        <TouchableOpacity style={styles.signOutButton} onPress={handleSignOut}>
          <Text style={styles.signOutText}>Sign Out</Text>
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
avatarEditBadge: {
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
avatarEditBadgeText: {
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