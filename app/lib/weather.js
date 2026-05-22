const BASE_URL = 'https://api.open-meteo.com/v1/forecast';

// CACHING UTILITIES
let weatherCache = null;
let weatherCacheTime = null;
const CACHE_DURATION = 10 * 60 * 1000; // 10 minutes

// Fixed coordinates for now — will come from station/field location later
const DEFAULT_LAT = 40.960070;
const DEFAULT_LNG = 25.139109;

export async function fetchWeather(lat = DEFAULT_LAT, lng = DEFAULT_LNG) {
  // Return cached data if fresh
  if (weatherCache && weatherCacheTime && Date.now() - weatherCacheTime < CACHE_DURATION) {
    return weatherCache;
  }

  try {
    const url = `${BASE_URL}?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation,weather_code&hourly=precipitation_probability,wind_speed_10m,temperature_2m&timezone=Europe%2FAthens&forecast_days=1`;

    const response = await fetch(url);
    const data = await response.json();

    const current = data.current;
    const hourly = data.hourly;

    // Get next 6 hours of data
    const currentHourIndex = new Date().getHours();
    const next6Hours = {
      precipitation_probability: hourly.precipitation_probability.slice(currentHourIndex, currentHourIndex + 6),
      wind_speed: hourly.wind_speed_10m.slice(currentHourIndex, currentHourIndex + 6),
      temperature: hourly.temperature_2m.slice(currentHourIndex, currentHourIndex + 6),
    };

    const maxRainProbability = Math.max(...next6Hours.precipitation_probability);
    const maxWind = Math.max(...next6Hours.wind_speed);

    return {
      temperature: Math.round(current.temperature_2m),
      humidity: Math.round(current.relative_humidity_2m),
      windSpeed: Math.round(current.wind_speed_10m),
      precipitation: current.precipitation,
      weatherCode: current.weather_code,
      next6Hours,
      maxRainProbability,
      maxWind,
      warnings: generateWeatherWarnings(current, maxRainProbability, maxWind),
    };
  } catch (error) {
    console.log('fetchWeather error:', error);
    return weatherCache; // Return stale cache on error rather than null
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
  // WMO Weather Code mapping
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