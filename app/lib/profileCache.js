import { Image } from 'react-native';
import { supabase } from './supabase';

const profileCache = new Map();
const SIGNED_URL_TTL_SECONDS = 60 * 60;
const REFRESH_BUFFER_MS = 5 * 60 * 1000;

export async function getCachedProfile(userId, { forceRefresh = false, profileData = null } = {}) {
  if (!userId) return { fullName: '', avatarPath: null, avatarUrl: null };
  const cached = profileCache.get(userId);
  if (!forceRefresh && cached && cached.expiresAt > Date.now() + REFRESH_BUFFER_MS
    && (!profileData || (cached.profile.fullName === (profileData.full_name ?? '')
      && cached.profile.displayName === (profileData.display_name ?? profileData.full_name ?? '')
      && cached.profile.avatarPath === (profileData.avatar_path ?? null)))) return cached.profile;

  let data = profileData;
  if (!data) {
    const result = await supabase.from('profiles')
      .select('display_name,full_name,avatar_path').eq('user_id', userId).single();
    if (result.error) throw result.error;
    data = result.data;
  }

  let avatarUrl = null;
  let expiresAt = Date.now() + SIGNED_URL_TTL_SECONDS * 1000;
  if (data.avatar_path) {
    if (cached?.profile.avatarPath === data.avatar_path && cached.avatarUrl && cached.expiresAt > Date.now() + REFRESH_BUFFER_MS) {
      avatarUrl = cached.avatarUrl;
      expiresAt = cached.expiresAt;
    } else {
      const { data: signedImage, error: signedError } = await supabase.storage
        .from('farm-avatars').createSignedUrl(data.avatar_path, SIGNED_URL_TTL_SECONDS);
      if (signedError) throw signedError;
      avatarUrl = signedImage.signedUrl;
      expiresAt = Date.now() + SIGNED_URL_TTL_SECONDS * 1000;
    }
  }
  if (avatarUrl) await Image.prefetch(avatarUrl).catch(() => false);
  const profile = {
    fullName: data.full_name ?? '',
    displayName: data.display_name ?? data.full_name ?? '',
    avatarPath: data.avatar_path ?? null,
    avatarUrl,
  };
  profileCache.set(userId, { profile, avatarUrl, expiresAt });
  return profile;
}

export function invalidateCachedProfile(userId) {
  if (userId) profileCache.delete(userId);
}

export function updateCachedProfile(userId, updates) {
  if (!userId) return;
  const cached = profileCache.get(userId);
  if (cached) profileCache.set(userId, { ...cached, profile: { ...cached.profile, ...updates } });
}
