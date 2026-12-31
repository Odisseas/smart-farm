import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,,
  KeyboardAvoidingView, Platform, Image,
} from 'react-native';
import { useAppAlert } from '../context/DialogContext';
import { useState } from 'react';
import { useRouter } from 'expo-router';
import { supabase } from '../lib/supabase';
import { AUTH_REDIRECT_URL } from '../lib/auth-callback.mjs';
import { Icons } from '../constants/icons';
import { Colors } from '../constants/colors';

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

export default function LoginScreen() {
  const appAlert = useAppAlert();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [isSignUp, setIsSignUp] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function handleAuth() {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) {
      appAlert('Error', 'Please enter your email and password');
      return;
    }

    setLoading(true);
    try {
      if (isSignUp) {
        const { error } = await supabase.auth.signUp({
          email: normalizedEmail,
          password,
          options: { emailRedirectTo: AUTH_REDIRECT_URL },
        });
        if (error) throw error;

        appAlert(
          'Check your email',
          'We sent you a confirmation link. Open it on this device to return to Smart Farm and finish signing in.'
        );
        setIsSignUp(false);
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password,
        });
        if (error) throw error;
        router.replace('/');
      }
    } catch (error) {
      appAlert(isSignUp ? 'Sign up failed' : 'Login failed', error.message || 'Please try again.');
    } finally {
      setLoading(false);
    }
  }

  async function handlePasswordReset() {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      appAlert('Email required', 'Enter your email address above, then tap Forgot password.');
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo: AUTH_REDIRECT_URL,
      });
      if (error) throw error;
      appAlert('Check your email', 'If an account exists for this address, a password reset link has been sent.');
    } catch (error) {
      appAlert('Password reset failed', error.message || 'Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <View style={styles.content}>
        <View style={styles.header}>
          <Text style={styles.logo}>
            <Image source={Icons.logo} resizeMode="contain" />
          </Text>
          <Text style={styles.title}>Smart Farm</Text>
          <Text style={styles.subtitle}>
            {isSignUp ? 'Create your account' : 'Sign in to continue'}
          </Text>
        </View>

        <View style={styles.form}>
          <Text style={styles.label}>Email</Text>
          <TextInput
            style={styles.input}
            placeholder="you@example.com"
            placeholderTextColor={Colors.subtle}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            autoComplete="email"
          />

          <Text style={styles.label}>Password</Text>
          <View style={styles.passwordInputWrapper}>
            <TextInput
              style={[styles.input, styles.passwordInput]}
              placeholder="••••••••"
              placeholderTextColor={Colors.subtle}
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!showPassword}
              autoComplete={isSignUp ? 'new-password' : 'current-password'}
              autoCapitalize="none"
            />
            <PasswordVisibilityToggle
              visible={showPassword}
              onPress={() => setShowPassword(value => !value)}
              label="password"
            />
          </View>

          <TouchableOpacity
            style={[styles.button, loading && styles.buttonDisabled]}
            onPress={handleAuth}
            disabled={loading}
          >
            <Text style={styles.buttonText}>
              {loading ? 'Please wait...' : isSignUp ? 'Δημιουργία Λογαριασμού' : 'Σύνδεση'}
            </Text>
          </TouchableOpacity>

          {!isSignUp ? (
            <TouchableOpacity
              style={styles.switchButton}
              onPress={handlePasswordReset}
              disabled={loading}
            >
              <Text style={styles.switchText}>Forgot password?</Text>
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity
            style={styles.switchButton}
            onPress={() => {
              setIsSignUp(value => !value);
              setShowPassword(false);
            }}
            disabled={loading}
          >
            <Text style={styles.switchText}>
              {isSignUp
                ? 'Έχετε ήδη λογαριασμό? Συνδεθείτε τώρα'
                : "Δεν έχετε λογαριασμό? Δημιουργήστε τώρα"}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  content: {
    flex: 1,
    padding: 24,
    justifyContent: 'center',
  },
  header: {
    alignItems: 'center',
    marginBottom: 48,
  },
  logo: {
    width: 100,
    height: 100,
    marginBottom: 12,
  },
  title: {
    fontSize: 32,
    fontWeight: 'bold',
    color: Colors.text,
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 16,
    color: Colors.subtle,
  },
  form: {
    gap: 8,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: 4,
    marginTop: 8,
  },
  input: {
    backgroundColor: Colors.white,
    borderRadius: 12,
    padding: 16,
    fontSize: 16,
    color: Colors.text,
    borderWidth: 1,
    borderColor: Colors.card,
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
    padding: 18,
    alignItems: 'center',
    marginTop: 16,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: Colors.white,
    fontSize: 16,
    fontWeight: '700',
  },
  switchButton: {
    alignItems: 'center',
    marginTop: 16,
    padding: 8,
  },
  switchText: {
    color: Colors.primary,
    fontSize: 14,
    fontWeight: '500',
  },
});