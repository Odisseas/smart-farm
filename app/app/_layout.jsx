import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Stack, useRouter, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AuthProvider, useAuth } from '../context/auth';
import { UserPreferencesProvider } from '../context/UserPreferencesContext';
import { AppDataProvider } from '../context/AppDataContext';
import { FarmProvider, useFarm } from '../context/FarmContext';
import { Colors } from '../constants/colors';

SplashScreen.preventAutoHideAsync();

function RootLayoutNav() {
  const { user, loading } = useAuth();
  const { activeFarm, loading: farmsLoading } = useFarm();
  const router = useRouter();
  const segments = useSegments();

  useEffect(() => {
    if (loading || (user && farmsLoading)) return;
    const inAuthGroup = segments[0] === 'login';
    const inFarmSelection = segments[0] === 'farms';

    if (!user && !inAuthGroup) router.replace('/login');
    else if (user && inAuthGroup) router.replace(activeFarm ? '/' : '/farms');
    else if (user && !activeFarm && !inFarmSelection) router.replace('/farms');
  }, [user, loading, farmsLoading, activeFarm?.id, segments[0]]);

  useEffect(() => {
    SplashScreen.hideAsync();
  }, []);

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="login" options={{ headerShown: false }} />
      <Stack.Screen name="farms" options={{ headerShown: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="field/[id]" options={{ headerShown: false }} />
      <Stack.Screen name="station/[id]" options={{ headerShown: false }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: Colors.background }}>
      <StatusBar style="dark" backgroundColor={Colors.background} />
        <AuthProvider>
          <FarmProvider>
            <UserPreferencesProvider>
              <AppDataProvider>
                <RootLayoutNav />
              </AppDataProvider>
            </UserPreferencesProvider>
          </FarmProvider>
        </AuthProvider>
    </GestureHandlerRootView>
  );
}