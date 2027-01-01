import { Linking } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Stack, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef } from 'react';
import * as Notifications from 'expo-notifications';
import { AuthProvider, useAuth } from '../context/auth';
import { DialogProvider, useAppDialog } from '../context/DialogContext';
import { UserPreferencesProvider } from '../context/UserPreferencesContext';
import { AppDataProvider } from '../context/AppDataContext';
import { FarmProvider, useFarm } from '../context/FarmContext';
import { FarmPermissionsProvider } from '../context/FarmPermissionsContext';
import { Colors } from '../constants/colors';
import { supabase } from '../lib/supabase';
import { parseAuthCallbackUrl } from '../lib/auth-callback.mjs';
import { resolveNotificationRoute } from '../lib/notificationRouting.mjs';

SplashScreen.preventAutoHideAsync();

function RootLayoutNav() {
  const { user, loading } = useAuth();
  const { showDialog } = useAppDialog();
  const { activeFarm, loading: farmsLoading } = useFarm();
  const router = useRouter();
  const segments = useSegments();
  const handledAuthUrls = useRef(new Set());
  const handledNotificationResponses = useRef(new Set());
  const invitationOnboardingCheck = useRef(null);

  useEffect(() => {
    let mounted = true;

    async function handleAuthUrl(rawUrl) {
      const callback = parseAuthCallbackUrl(rawUrl);
      if (!callback || handledAuthUrls.current.has(rawUrl)) return;

      handledAuthUrls.current.add(rawUrl);

      try {
        if (callback.error) {
          throw new Error(callback.errorDescription || callback.error);
        }

        let error = null;

        if (callback.accessToken && callback.refreshToken) {
          ({ error } = await supabase.auth.setSession({
            access_token: callback.accessToken,
            refresh_token: callback.refreshToken,
          }));
        } else if (callback.tokenHash && callback.type) {
          ({ error } = await supabase.auth.verifyOtp({
            token_hash: callback.tokenHash,
            type: callback.type,
          }));
        } else if (callback.code) {
          ({ error } = await supabase.auth.exchangeCodeForSession(callback.code));
        } else {
          throw new Error('The confirmation link did not contain a valid authentication code.');
        }

        if (error) throw error;
        if (mounted) router.replace(callback.type === 'recovery' ? '/reset-password' : '/');
      } catch (error) {
        if (mounted) {
          router.replace('/login');
          showDialog({ title: 'Authentication link failed', message: error.message || 'The link may have expired. Please request a new one.' });
        }
      }
    }

    const subscription = Linking.addEventListener('url', ({ url }) => {
      void handleAuthUrl(url);
    });

    Linking.getInitialURL()
      .then(url => {
        if (mounted && url) return handleAuthUrl(url);
        return null;
      })
      .catch(() => {
        if (mounted) {
          showDialog({ title: 'Authentication link failed', message: 'Smart Farm could not read the link. Please request a new email and try again.' });
        }
      });

    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [router, showDialog]);

  useEffect(() => {
    if (loading || !user || farmsLoading || !activeFarm?.id) return;

    let mounted = true;
    const openInbox = async response => {
      const identifier = response?.notification?.request?.identifier;
      if (!mounted || !identifier || handledNotificationResponses.current.has(identifier)) return;
      handledNotificationResponses.current.add(identifier);
      const destination = resolveNotificationRoute(response.notification.request.content?.data, activeFarm?.id);
      router.push(destination || '/notifications');
      await Notifications.clearLastNotificationResponseAsync().catch(() => {});
    };
    const subscription = Notifications.addNotificationResponseReceivedListener(openInbox);
    Notifications.getLastNotificationResponseAsync()
      .then(response => { if (response) return openInbox(response); return null; })
      .catch(() => {});
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [router, user?.id, loading, farmsLoading, activeFarm?.id]);

  useEffect(() => {
    if (loading || (user && farmsLoading)) return;

    const inLogin = segments[0] === 'login';
    const inFarmSelection = segments[0] === 'farms';
    const inInvitationInbox = segments[0] === 'invitations';
    const inAuthCallback = segments[0] === 'auth';
    const inPasswordRecovery = segments[0] === 'reset-password';

    if (!user) {
      invitationOnboardingCheck.current = null;
      if (!inLogin && !inAuthCallback) router.replace('/login');
      return;
    }

    if (inLogin && activeFarm) {
      router.replace('/');
      return;
    }

    const needsFarmDestination = !activeFarm
      && !inFarmSelection
      && !inInvitationInbox
      && !inPasswordRecovery
      && !inAuthCallback;

    if (!inLogin && !needsFarmDestination) return;
    if (activeFarm) return;

    const userId = user.id;
    if (invitationOnboardingCheck.current === userId) return;
    invitationOnboardingCheck.current = userId;

    let cancelled = false;
    async function routeFirstRun() {
      const { data, error } = await supabase.rpc('get_my_pending_farm_invitations');
      if (cancelled) return;

      const hasPendingInvitations = !error && Array.isArray(data) && data.length > 0;
      router.replace(hasPendingInvitations ? '/invitations' : '/farms');
    }

    routeFirstRun().catch(() => {
      if (!cancelled) router.replace('/farms');
    });

    return () => {
      cancelled = true;
      if (invitationOnboardingCheck.current === userId) {
        invitationOnboardingCheck.current = null;
      }
    };
  }, [user, loading, farmsLoading, activeFarm?.id, segments[0], router]);

  useEffect(() => {
    SplashScreen.hideAsync();
  }, []);

  return (
    <Stack screenOptions={{ headerShown: false, animation: "slide_from_right", gestureEnabled: true, fullScreenGestureEnabled: true }}>
      <Stack.Screen name="login" options={{ headerShown: false }} />
      <Stack.Screen name="farms" options={{ headerShown: false }} />
      <Stack.Screen name="auth/callback" options={{ headerShown: false }} />
      <Stack.Screen name="reset-password" options={{ headerShown: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="farm-fields" options={{ headerShown: false, animation: "slide_from_right" }} />
      <Stack.Screen name="farm-network" options={{ headerShown: false, animation: "slide_from_right" }} />
      <Stack.Screen name="alert-history" options={{ headerShown: false, animation: "slide_from_right" }} />
      <Stack.Screen name="irrigation-history" options={{ headerShown: false, animation: "slide_from_right" }} />
      <Stack.Screen name="field/[id]" options={{ headerShown: false, animation: "slide_from_right" }} />
      <Stack.Screen name="field/[id]/history" options={{ headerShown: false, animation: "slide_from_right" }} />
      <Stack.Screen name="irrigation/[id]" options={{ headerShown: false, animation: "slide_from_right" }} />
      <Stack.Screen name="station/[id]" options={{ headerShown: false, animation: "slide_from_right" }} />
      <Stack.Screen name="junction/[id]" options={{ headerShown: false }} />
      <Stack.Screen name="sensor/[id]" options={{ headerShown: false }} />
      <Stack.Screen name="members" options={{ headerShown: false }} />
      <Stack.Screen name="invitations" options={{ headerShown: false, animation: "slide_from_right" }} />
      <Stack.Screen name="structure/new" options={{ headerShown: false }} />
      <Stack.Screen name="structure/link" options={{ headerShown: false }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: Colors.background }}>
      <StatusBar style="dark" backgroundColor={Colors.background} />
      <DialogProvider>
      <AuthProvider>
        <FarmProvider>
          <FarmPermissionsProvider>
          <UserPreferencesProvider>
            <AppDataProvider>
              <RootLayoutNav />
            </AppDataProvider>
          </UserPreferencesProvider>
          </FarmPermissionsProvider>
        </FarmProvider>
      </AuthProvider>
      </DialogProvider>
    </GestureHandlerRootView>
  );
}