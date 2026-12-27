const BASE_URL = 'https://api.open-meteo.com/v1/forecast';
const weatherCache = new Map();
const CACHE_DURATION = 10 * 60 * 1000;

export async function fetchWeather(latitude, longitude, timezone = 'UTC') {
  if (latitude === null || latitude === undefined || longitude === null || longitude === undefined
    || !Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude))) {
    return null;
  }

  const lat = Number(latitude);
  const lng = Number(longitude);
  const cacheKey = `${lat.toFixed(4)}:${lng.toFixed(4)}:${timezone}`;
  const cached = weatherCache.get(cacheKey);

  if (cached && Date.now() - cached.savedAt < CACHE_DURATION) {
    return cached.data;
  }

  try {
    const params = new URLSearchParams({
      latitude: String(lat),
      longitude: String(lng),
      current: 'temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation,weather_code',
      hourly: 'precipitation_probability,wind_speed_10m,temperature_2m',
      timezone,
      forecast_days: '1',
    });
    const response = await fetch(`${BASE_URL}?${params.toString()}`);
    if (!response.ok) throw new Error(`Weather request failed: HTTP ${response.status}`);

    const data = await response.json();
    if (!data.current || !data.hourly) throw new Error('Weather response is incomplete');

    const currentHour = String(data.current.time ?? '').slice(0, 13);
    const foundIndex = data.hourly.time?.findIndex(time => time.startsWith(currentHour)) ?? -1;
    const currentHourIndex = foundIndex >= 0 ? foundIndex : 0;
    const next6Hours = {
      precipitation_probability: data.hourly.precipitation_probability.slice(currentHourIndex, currentHourIndex + 6),
      wind_speed: data.hourly.wind_speed_10m.slice(currentHourIndex, currentHourIndex + 6),
      temperature: data.hourly.temperature_2m.slice(currentHourIndex, currentHourIndex + 6),
    };

    const maxRainProbability = Math.max(0, ...next6Hours.precipitation_probability);
    const maxWind = Math.max(0, ...next6Hours.wind_speed);
    const result = {
      temperature: Math.round(data.current.temperature_2m),
      humidity: Math.round(data.current.relative_humidity_2m),
      windSpeed: Math.round(data.current.wind_speed_10m),
      precipitation: data.current.precipitation,
      weatherCode: data.current.weather_code,
      next6Hours,
      maxRainProbability,
      maxWind,
      warnings: generateWeatherWarnings(data.current, maxRainProbability, maxWind),
    };

    weatherCache.set(cacheKey, { data: result, savedAt: Date.now() });
    return result;
  } catch (error) {
    console.log('fetchWeather error:', error);
    return cached?.data ?? null;
  }
}

function generateWeatherWarnings(current, maxRainProbability, maxWind) {
  const warnings = [];

  if (maxRainProbability > 60) {
    warnings.push({
      type: 'rain',
      message: `Πιθανότητα βροχής ${maxRainProbability}% τις επόμενες 6 ώρες`,
      severity: maxRainProbability > 80 ? 'danger' : 'warning',
    });
  }

  if (maxWind > 40) {
    warnings.push({
      type: 'wind',
      message: `Ισχυροί άνεμοι έως ${Math.round(maxWind)} km/h — Το νερό δεν αποδίδει σωστά`,
      severity: 'danger',
    });
  } else if (maxWind > 25) {
    warnings.push({
      type: 'wind',
      message: `Άνεμοι έως ${Math.round(maxWind)} km/h τις επόμενες 6 ώρες`,
      severity: 'warning',
    });
  }

  if (current.temperature_2m > 35) {
    warnings.push({
      type: 'heat',
      message: `🌡️ Υψηλή θερμοκρασία ${Math.round(current.temperature_2m)}°C — Αυξήστε το πότισμα`,
      severity: 'warning',
    });
  }

  return warnings;
}

export function getWeatherIcon(code) {
  if (code === 0) return 'w1';
  if (code <= 2) return 'w2';
  if (code <= 3) return 'w3';
  if (code <= 49) return 'w4';
  if (code <= 59) return 'w5';
  if (code <= 69) return 'w6';
  if (code <= 79) return 'w7';
  if (code <= 82) return 'w8';
  if (code <= 99) return 'w9';
  return 'w10';
}
