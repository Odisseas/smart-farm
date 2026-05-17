import { supabase } from './supabase';

function generateUUID() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    const r = Math.random() * 16 | 0;
    const v = c == 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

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

export async function processDueSchedules() {
  const { error } = await supabase.rpc('process_due_schedules');
  if (error) console.log('processDueSchedules error:', JSON.stringify(error));
}

export async function getUpcomingSchedules(stationId, withinMinutes = 30) {
  const { data, error } = await supabase
    .from('irrigation_schedules')
    .select('*')
    .eq('station_id', stationId)
    .eq('active', true)
    .gte('scheduled_at', new Date().toISOString())
    .lte('scheduled_at', new Date(Date.now() + withinMinutes * 60000).toISOString())
    .order('scheduled_at', { ascending: true });

  if (error) {
    console.log('getUpcomingSchedules error:', JSON.stringify(error));
    return [];
  }
  return data ?? [];
}

export async function getAllUpcomingSchedules(stationId) {
  const { data, error } = await supabase
    .from('irrigation_schedules')
    .select('*')
    .eq('station_id', stationId)
    .eq('active', true)
    .gte('scheduled_at', new Date().toISOString())
    .order('scheduled_at', { ascending: true });

  if (error) {
    console.log('getAllUpcomingSchedules error:', JSON.stringify(error));
    return [];
  }
  return data ?? [];
}

export async function cancelSchedule(scheduleId) {
  const { error } = await supabase
    .from('irrigation_schedules')
    .update({ active: false })
    .eq('id', scheduleId);

  if (error) {
    console.log('cancelSchedule error:', JSON.stringify(error));
    return false;
  }
  return true;
}

// Update relay state
export async function setRelayState(stationId, fieldId, state) {
  const { error: deviceError } = await supabase
    .from('device_status')
    .update({
      relay_state: state,
      field_id: state ? fieldId : null,
      updated_at: new Date().toISOString(),
    })
    .eq('station_id', stationId);

  const { error: stationError } = await supabase
    .from('pump_stations')
    .update({
      active_field_id: state ? fieldId : null,
    })
    .eq('id', stationId);

  // Create or close irrigation event
  if (state) {
    // Starting — create new event
    await supabase
      .from('irrigation_events')
      .insert({
        id: generateUUID(),
        field_id: fieldId,
        station_id: stationId,
        started_at: new Date().toISOString(),
        trigger: 'manual',
      });
  } else {
    // Stopping — close the open event
    console.log('Looking for open event with stationId:', stationId);
    const { data: openEvent } = await supabase
      .from('irrigation_events')
      .select('*')
      .eq('station_id', stationId)
      .is('ended_at', null)
      .limit(1)
      .maybeSingle();

    console.log('Open event found:', openEvent);

    if (openEvent) {
      const durationMinutes = Math.round(
        (new Date() - new Date(openEvent.started_at)) / 60000
      );
      
      console.log('Duration minutes:', durationMinutes);
      const { error: eventError } = await supabase
        .from('irrigation_events')
        .update({
          ended_at: new Date().toISOString(),
          duration_minutes: durationMinutes,
        })
        .eq('id', openEvent.id);

      console.log('Event close error:', eventError);
    }
  }

  if (deviceError || stationError) {
    console.log('setRelayState error:', deviceError?.message ?? stationError?.message);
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

export async function getActiveIrrigationEvent(stationId) {
  const { data, error } = await supabase
    .from('irrigation_events')
    .select('*')
    .eq('station_id', stationId)
    .is('ended_at', null)
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.log('getActiveIrrigationEvent error:', JSON.stringify(error));
    return null;
  }
  return data;
}

export async function setIrrigationStopTime(eventId, stopAfterMinutes) {
  const stopAt = new Date(Date.now() + stopAfterMinutes * 60000);

  const { error } = await supabase
    .from('irrigation_events')
    .update({ stop_at: stopAt.toISOString() })
    .eq('id', eventId);

  if (error) {
    console.log('setIrrigationStopTime error:', JSON.stringify(error));
    return false;
  }
  return true;
}