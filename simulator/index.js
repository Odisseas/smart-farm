const { createClient } = require('@supabase/supabase-js');

// Config
require('dotenv').config();

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
// const STATION_ID = '11111111-1111-1111-1111-111111111111';
// const FIELD_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// Simulate realistic sensor values with slight variation
function randomBetween(min, max) {
  return Math.round((Math.random() * (max - min) + min) * 10) / 10;
}

async function getAllStations() {
  const { data, error } = await supabase
    .from('pump_stations')
    .select('id, active_field_id');
  
  if (error) { console.error('Could not fetch stations:', error.message); return []; }
  return data;
}

function generateReading() {
  const hour = new Date().getHours();
  const isDaytime = hour >= 6 && hour <= 20;

  return {
    recorded_at: new Date().toISOString(),
    temperature_c: randomBetween(isDaytime ? 22 : 16, isDaytime ? 36 : 22),
    humidity_pct: randomBetween(40, 75),
    pressure_hpa: randomBetween(1008, 1020),
    wind_speed_kmh: randomBetween(10, 30),
    soil_moisture_pct: randomBetween(30, 65),
    water_pressure_bar: randomBetween(2.8, 3.8),
    rain_detected: Math.random() < 0.15,
    rain_mm: 0,
    power_status: Math.random() > 0.015,
  };
}

async function insertReadings() {
  const stations = await getAllStations();
  
  for (const station of stations) {
    const reading = generateReading();
    if (reading.rain_detected) reading.rain_mm = randomBetween(0.2, 5);

    const insert = {
      id: crypto.randomUUID(),
      station_id: station.id,
      ...reading
    };

    // Only include field_id if it actually has a value
    if (station.active_field_id) {
      insert.field_id = station.active_field_id;
    }

    console.log('Inserting:', JSON.stringify(insert));

    const { error } = await supabase
      .from('sensor_readings')
      .insert(insert);

    if (error) {
      console.error(`❌ Failed for station ${station.id}:`, error.message);
    } else {
      console.log(`✅ Reading inserted for station ${station.id} at ${new Date().toLocaleTimeString()}`);
    }
  }
}

console.log('🌱 Smart Farm Simulator starting...');
console.log(`🔄 Interval: every ${INTERVAL_MS / 1000 / 60} minutes`);
console.log('');

insertReadings();
setInterval(insertReadings, INTERVAL_MS);