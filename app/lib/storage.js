import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

function getWebStorage() {
  if (typeof window === 'undefined') return null;

  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export async function getStoredItem(key) {
  if (Platform.OS === 'web') {
    try {
      return getWebStorage()?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  return SecureStore.getItemAsync(key);
}

export async function setStoredItem(key, value) {
  if (Platform.OS === 'web') {
    try {
      getWebStorage()?.setItem(key, value);
    } catch {
      // Storage may be unavailable or blocked by the browser.
    }
    return;
  }

  return SecureStore.setItemAsync(key, value);
}

export async function removeStoredItem(key) {
  if (Platform.OS === 'web') {
    try {
      getWebStorage()?.removeItem(key);
    } catch {
      // Storage may be unavailable or blocked by the browser.
    }
    return;
  }

  return SecureStore.deleteItemAsync(key);
}
