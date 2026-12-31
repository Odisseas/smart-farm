import { useState } from 'react';
import {
  ActivityIndicator,,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useAppAlert } from '../context/DialogContext';
import { useRouter } from 'expo-router';
import { Colors } from '../constants/colors';
import { supabase } from '../lib/supabase';

function PasswordVisibilityToggle({ visible, onPress, label }) {
  return (
    <TouchableOpacity
      style={styles.visibilityButton}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={visible ? `Hide ${label}` : `Show ${label}`}
      accessibilityHint="Toggles password visibility"
      hitSlop={10}
    >
      <View style={styles.eye}>
        <View style={styles.eyePupil} />
        {!visible ? <View style={styles.eyeSlash} /> : null}
      </View>
    </TouchableOpacity>
  );
}

export default function ResetPasswordScreen() {
  const appAlert = useAppAlert();
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [saving, setSaving] = useState(false);

  async function handleSavePassword() {
    if (!password || !confirmPassword) {
      appAlert('Password required', 'Enter and confirm your new password.');
      return;
    }

    if (password.length < 8) {
      appAlert('Password too short', 'Use at least 8 characters.');
      return;
    }

    if (password !== confirmPassword) {
      appAlert('Passwords do not match', 'Check both password fields and try again.');
      return;
    }

    setSaving(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;

      appAlert('Password updated', 'Your password has been changed.');
      router.replace('/');
    } catch (error) {
      appAlert('Could not update password', error.message || 'The reset link may have expired. Request a new one and try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.content}>
        <Text style={styles.eyebrow}>SMART FARM</Text>
        <Text style={styles.title}>Choose a new password</Text>
        <Text style={styles.subtitle}>
          Enter a new password for your Smart Farm account.
        </Text>

        <Text style={styles.label}>New password</Text>
        <View style={styles.passwordInputWrapper}>
          <TextInput
            style={[styles.input, styles.passwordInput]}
            value={password}
            onChangeText={setPassword}
            placeholder="At least 8 characters"
            placeholderTextColor={Colors.subtle}
            secureTextEntry={!showPassword}
            autoComplete="new-password"
            autoCapitalize="none"
          />
          <PasswordVisibilityToggle
            visible={showPassword}
            onPress={() => setShowPassword(value => !value)}
            label="password"
          />
        </View>

        <Text style={styles.label}>Confirm new password</Text>
        <View style={styles.passwordInputWrapper}>
          <TextInput
            style={[styles.input, styles.passwordInput]}
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            placeholder="Enter it again"
            placeholderTextColor={Colors.subtle}
            secureTextEntry={!showConfirmPassword}
            autoComplete="new-password"
            autoCapitalize="none"
          />
          <PasswordVisibilityToggle
            visible={showConfirmPassword}
            onPress={() => setShowConfirmPassword(value => !value)}
            label="password confirmation"
          />
        </View>

        <Pressable
          style={[styles.button, saving && styles.buttonDisabled]}
          onPress={handleSavePassword}
          disabled={saving}
        >
          {saving ? (
            <ActivityIndicator color={Colors.white} />
          ) : (
            <Text style={styles.buttonText}>Update password</Text>
          )}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
    justifyContent: 'center',
  },
  content: {
    padding: 24,
  },
  eyebrow: {
    color: Colors.primary,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 2,
    marginBottom: 10,
  },
  title: {
    color: Colors.text,
    fontSize: 27,
    fontWeight: '800',
    marginBottom: 8,
  },
  subtitle: {
    color: Colors.subtle,
    fontSize: 14,
    lineHeight: 21,
    marginBottom: 24,
  },
  label: {
    color: Colors.text,
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 7,
    marginTop: 12,
  },
  input: {
    backgroundColor: Colors.white,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.card,
    color: Colors.text,
    fontSize: 16,
    padding: 15,
    marginBottom: 8,
  },
  passwordInputWrapper: {
    position: 'relative',
    justifyContent: 'center',
  },
  passwordInput: {
    paddingRight: 56,
  },
  visibilityButton: {
    position: 'absolute',
    right: 16,
    top: 0,
    bottom: 8,
    width: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eye: {
    width: 19,
    height: 13,
    borderWidth: 1.6,
    borderColor: Colors.subtle,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyePupil: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: Colors.subtle,
  },
  eyeSlash: {
    position: 'absolute',
    width: 23,
    height: 1.6,
    backgroundColor: Colors.subtle,
    transform: [{ rotate: '-42deg' }],
  },
  button: {
    backgroundColor: Colors.primary,
    borderRadius: 12,
    padding: 17,
    alignItems: 'center',
    marginTop: 24,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: Colors.white,
    fontSize: 16,
    fontWeight: '700',
  },
});