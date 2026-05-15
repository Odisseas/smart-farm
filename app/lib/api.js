import { supabase } from './supabase';

// Fetch all fields with their station and latest sensor reading
export async function getFields() {
  const { data, error } = await supabase
    .from('fields')
    .select(`
      *,
      pump_stations (
        id,
        name,
        location_notes,
        power_source,
        active_field_id
      )
    `)
    .order('name');

  if (error) {
    console.log('getFields error:', JSON.stringify(error));
    return [];
  }

  return data;
}

// Fetch latest sensor reading for a station
export async function getLatestReading(stationId) {
  const { data, error } = await supabase
    .from('sensor_readings')
    .select('*')
    .eq('station_id', stationId)
    .order('recorded_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.log('getLatestReading error:', JSON.stringify(error));
    return null;
  }

  return data;
}

// Fetch recent sensor readings for a station (for history)
export async function getRecentReadings(stationId, limit = 20) {
  const { data, error } = await supabase
    .from('sensor_readings')
    .select('*')
    .eq('station_id', stationId)
    .order('recorded_at', { ascending: false })
    .limit(limit);

  if (error) {
    console.log('getRecentReadings error:', JSON.stringify(error));
    return [];
  }

  return data;
}

// Fetch device status for a station
export async function getDeviceStatus(stationId) {
  const { data, error } = await supabase
    .from('device_status')
    .select('*')
    .eq('station_id', stationId)
    .maybeSingle();

  if (error) {
    console.log('getDeviceStatus error:', JSON.stringify(error));
    return null;
  }

  return data;
}

// Fetch irrigation events for a field
export async function getIrrigationEvents(fieldId, limit = 10) {
  const { data, error } = await supabase
    .from('irrigation_events')
    .select('*')
    .eq('field_id', fieldId)
    .order('started_at', { ascending: false })
    .limit(limit);

  if (error) {
    console.log('getIrrigationEvents error:', JSON.stringify(error));
    return [];
  }

  return data;
}

// Update relay state
export async function setRelayState(stationId, fieldId, state) {
  const { error } = await supabase
    .from('device_status')
    .update({
      relay_state: state,
      field_id: state ? fieldId : null,
      updated_at: new Date().toISOString(),
    })
    .eq('station_id', stationId);

  if (error) {
    console.log('setRelayState error:', JSON.stringify(error));
    return false;
  }

  return true;
}

// Helper — derive field status from latest sensor reading
export function deriveFieldStatus(reading) {
  if (!reading) return { status: 'offline', statusMessage: 'No data received' };

  if (!reading.power_status) {
    return { status: 'danger', statusMessage: 'Grid power is offline!' };
  }

  if (reading.water_pressure_bar < 1.5) {
    return { status: 'danger', statusMessage: 'Water pressure low!' };
  }

  if (reading.wind_speed_kmh > 25) {
    return { status: 'warning', statusMessage: 'High wind speed' };
  }

  if (reading.soil_moisture_pct < 30) {
    return { status: 'warning', statusMessage: 'Soil moisture low' };
  }

  if (reading.rain_detected) {
    return { status: 'warning', statusMessage: `Rain detected — ${reading.rain_mm}mm` };
  }

  return { status: 'ok', statusMessage: 'All systems normal' };
}

export async function getFieldsByStation(stationId) {
  const { data, error } = await supabase
    .from('fields')
    .select('*')
    .eq('station_id', stationId);

  if (error) {
    console.log('getFieldsByStation error:', JSON.stringify(error));
    return [];
  }
  return data;
}