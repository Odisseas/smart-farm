const { createClient } = require('@supabase/supabase-js');

// Config
require('dotenv').config();

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
const STATION_ID = '11111111-1111-1111-1111-111111111111';
const FIELD_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// Simulate realistic sensor values with slight variation
function randomBetween(min, max) {
  return Math.round((Math.random() * (max - min) + min) * 10) / 10;
}

function generateReading() {
  const hour = new Date().getHours();
  const isDaytime = hour >= 6 && hour <= 20;

  return {
    station_id: STATION_ID,
    field_id: FIELD_ID,
    recorded_at: new Date().toISOString(),
    temperature_c: randomBetween(isDaytime ? 22 : 16, isDaytime ? 36 : 22),
    humidity_pct: randomBetween(40, 75),
    pressure_hpa: randomBetween(1008, 1020),
    wind_speed_kmh: randomBetween(0, 30),
    soil_moisture_pct: randomBetween(30, 65),
    water_pressure_bar: randomBetween(2.8, 3.8),
    rain_detected: Math.random() < 0.05, // 5% chance of rain
    rain_mm: 0,
    power_status: Math.random() > 0.02, // 2% chance of outage
  };
}

async function insertReading() {
  const reading = generateReading();

  // If rain detected, add some mm
  if (reading.rain_detected) {
    reading.rain_mm = randomBetween(0.2, 5);
  }

  const { error } = await supabase
    .from('sensor_readings')
    .insert({ id: crypto.randomUUID(), ...reading });

  if (error) {
    console.error('❌ Insert failed:', error.message);
  } else {
    console.log(`✅ Reading inserted at ${new Date().toLocaleTimeString()}`);
    console.log(`   🌡️  Temp: ${reading.temperature_c}°C`);
    console.log(`   💧  Pressure: ${reading.water_pressure_bar} bar`);
    console.log(`   💨  Wind: ${reading.wind_speed_kmh} km/h`);
    console.log(`   🌱  Moisture: ${reading.soil_moisture_pct}%`);
    console.log(`   ⚡  Power: ${reading.power_status ? 'Online' : 'OFFLINE'}`);
    console.log(`   🌧️  Rain: ${reading.rain_detected ? reading.rain_mm + 'mm' : 'None'}`);
    console.log('');
  }
}

// Run immediately then every 5 minutes
console.log('🌱 Smart Farm Simulator starting...');
console.log(`📡 Station: ${STATION_ID}`);
console.log(`🔄 Interval: every ${INTERVAL_MS / 1000 / 60} minutes`);
console.log('');

insertReading();
setInterval(insertReading, INTERVAL_MS);