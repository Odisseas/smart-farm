import { Image } from 'react-native';
import { supabase } from './supabase';

const photoCache = new Map();
const pendingPhotos = new Map();
const SIGNED_URL_TTL_MS = 55 * 60 * 1000;
const REFRESH_BUFFER_MS = 5 * 60 * 1000;

export async function getCachedFieldPhotoUrl(imagePath) {
  if (!imagePath) return null;
  const cached = photoCache.get(imagePath);
  if (cached?.url && cached.expiresAt > Date.now() + REFRESH_BUFFER_MS) return cached.url;
  if (pendingPhotos.has(imagePath)) return pendingPhotos.get(imagePath);

  const request = (async () => {
    const { data, error } = await supabase.storage
      .from('field-photos')
      .createSignedUrl(imagePath, Math.floor(SIGNED_URL_TTL_MS / 1000));
    if (error) throw error;

    const url = data?.signedUrl ?? null;
    if (!url) return null;
    await Image.prefetch(url).catch(() => false);
    photoCache.set(imagePath, { url, expiresAt: Date.now() + SIGNED_URL_TTL_MS });
    return url;
  })();

  pendingPhotos.set(imagePath, request);
  try {
    return await request;
  } finally {
    pendingPhotos.delete(imagePath);
  }
}

export function invalidateCachedFieldPhoto(imagePath) {
  if (imagePath) photoCache.delete(imagePath);
}
