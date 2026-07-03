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

// Fetch all fields with their station and latest sensor reading
export async function getStations() {
  const { data, error } = await supabase
    .from('pump_stations')
    .select(`*`)
    .order('name');

  if (error) {
    console.log('getStations error:', JSON.stringify(error));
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

// Fetch ALL irrigations
export async function getRecentIrrigationsAllStations(limit = 5) {
  const { data, error } = await supabase
    .from('irrigation_events')
    .select(`
      *,
      fields (name, crop_type),
      pump_stations (name),
      irrigation_schedules!schedule_id (status)
    `)
    .not('ended_at', 'is', null)
    .order('ended_at', { ascending: false })
    .limit(limit * 2); // fetch more to account for filtered ones

  if (error) {
    console.log('getRecentIrrigationsAllStations error:', JSON.stringify(error));
    return [];
  }

  // Filter out paused schedule events and limit
  return (data ?? [])
    .filter(event => 
      !event.irrigation_schedules || 
      event.irrigation_schedules.status !== 'paused'
    )
    .slice(0, limit);
}

// Fetch ALL Schedules
export async function getUpcomingSchedulesAllStations(withinHours = 12) {
  const { data, error } = await supabase
    .from('irrigation_schedules')
    .select(`
      *,
      fields (name, crop_type),
      pump_stations (name)
    `)
    .eq('active', true)
    .gte('scheduled_at', new Date().toISOString())
    .lte('scheduled_at', new Date(Date.now() + withinHours * 3600000).toISOString())
    .order('scheduled_at', { ascending: true });

  if (error) {
    console.log('getUpcomingSchedulesAllStations error:', JSON.stringify(error));
    return [];
  }
  return (data ?? []).map(schedule => {
    const startDate = new Date(schedule.scheduled_at);

    const endDate = new Date(
      startDate.getTime() +
      schedule.duration_minutes * 60000
    );

    return {
      ...schedule,
      start_date: startDate,
      end_date: endDate,
      end_at: endDate.toISOString(),
    };
  });
}

// Fetch currently irrigating stations
export async function getIrrigatingStations() {
  const { data, error } = await supabase
    .from('device_status')
    .select(`
      *,
      pump_stations (
        id,
        name,
        active_field_id
      )
    `)
    .eq('relay_state', true);

  if (error) {
    console.log('getIrrigatingStations error:', JSON.stringify(error));
    return [];
  }

  // Fetch field details separately for each station
  if (!data) return [];
  
  const enriched = await Promise.all(
    data.map(async (station) => {
      if (!station.pump_stations?.active_field_id) return station;
      
      const { data: field } = await supabase
        .from('fields')
        .select('name, crop_type')
        .eq('id', station.pump_stations.active_field_id)
        .maybeSingle();

        const { data: activeEvent } = await supabase
          .from('irrigation_events')
          .select('started_at, stop_at')
          .eq('station_id', station.pump_stations?.id)
          .is('ended_at', null)
          .order('started_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        const { data: schedule } = await supabase
        .from('irrigation_schedules')
        .select('original_duration_minutes, duration_minutes')
        .eq('id', activeEvent?.schedule_id)
        .maybeSingle();
      
        return {
          ...station,
          pump_stations: { ...station.pump_stations, active_field: field },
          activeEvent: { ...activeEvent, original_duration_minutes: schedule?.original_duration_minutes },
        };
    })
  );

  return enriched;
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

// get ALL paused schedules
export async function getPausedSchedulesAllStations() {
  const { data, error } = await supabase
    .from('irrigation_schedules')
    .select(`
      *,
      fields (name, crop_type),
      pump_stations (name)
    `)
    .eq('status', 'paused')
    .eq('active', true)
    .order('paused_at', { ascending: false });

  if (error) {
    console.log('getPausedSchedulesAllStations error:', JSON.stringify(error));
    return [];
  }
  return data ?? [];
}

export async function getRecentlyFinishedEvents(fieldId, withinMinutes = 120) {
  const { data, error } = await supabase
    .from('irrigation_events')
    .select(`
      *,
      irrigation_schedules!schedule_id (status)
    `)
    .eq('field_id', fieldId)
    .not('ended_at', 'is', null)
    .gte('ended_at', new Date(Date.now() - withinMinutes * 60000).toISOString())
    .order('ended_at', { ascending: false });

  if (error) {
    console.log('getRecentlyFinishedEvents error:', JSON.stringify(error));
    return [];
  }

  // Filter out events linked to paused schedules
  return (data ?? []).filter(event => 
    !event.irrigation_schedules || 
    ['completed', 'cancelled'].includes(event.irrigation_schedules.status)
  );
}

export async function getAllStationsWithReadings() {
  const { data, error } = await supabase
    .from('pump_stations')
    .select('id, name');

  if (error || !data) return [];

  const enriched = await Promise.all(
    data.map(async (station) => {
      const { data: reading } = await supabase
        .from('sensor_readings')
        .select('*')
        .eq('station_id', station.id)
        .order('recorded_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      return { ...station, latestReading: reading };
    })
  );

  return enriched;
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

// Detect Schedule conflict detections
export async function getConflictingSchedules(stationId, startTime, endTime) {
  const { data, error } = await supabase
    .from('irrigation_schedules')
    .select('*, fields(name)')
    .eq('station_id', stationId)
    .eq('active', true)
    .in('status', ['pending', 'in_progress', 'paused'])
    .or(`scheduled_at.lte.${endTime},and(scheduled_at.gte.${startTime})`);

  if (error) {
    console.log('getConflictingSchedules error:', JSON.stringify(error));
    return [];
  }

  // Filter more precisely in JS
  const start = new Date(startTime);
  const end = new Date(endTime);

  return (data ?? []).filter(sched => {
    const schedStart = new Date(sched.scheduled_at);
    const schedEnd = new Date(
      schedStart.getTime() + (sched.duration_minutes ?? 0) * 60000
    );

    // True overlap: schedules intersect
    return schedStart < end && schedEnd > start;
  });
}

// Set RELAY state
export async function setRelayState(stationId, fieldId, state, autoRestart = false) {
  const { error: deviceError } = await supabase
    .from('device_status')
    .update({
      relay_state: state,
      field_id: state ? fieldId : null,
      auto_restart: autoRestart,
      updated_at: new Date().toISOString(),
    })
    .eq('station_id', stationId);

  const { error: stationError } = await supabase
    .from('pump_stations')
    .update({
      active_field_id: state ? fieldId : null,
    })
    .eq('id', stationId);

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
    // Stopping — close open event and handle schedule
    const { data: openEvent } = await supabase
      .from('irrigation_events')
      .select('*')
      .eq('station_id', stationId)
      .is('ended_at', null)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (openEvent) {
      const durationMinutes = Math.round(
        (new Date() - new Date(openEvent.started_at)) / 60000
      );

      const { error: eventError } = await supabase
        .from('irrigation_events')
        .update({
          ended_at: new Date().toISOString(),
          duration_minutes: durationMinutes,
          pause_reason: 'manual',
        })
        .eq('id', openEvent.id);

      // Handle linked schedule
      if (openEvent.schedule_id) {
        console.log('Found linked schedule:', openEvent.schedule_id);
        const { data: schedule } = await supabase
          .from('irrigation_schedules')
          .select('*')
          .eq('id', openEvent.schedule_id)
          .maybeSingle();

        console.log('Schedule data:', schedule);

        if (schedule) {
          const elapsed = Math.round(
            (new Date() - new Date(openEvent.started_at)) / 60000
          );
          
          // Use remaining_minutes as budget if set (resumed schedule)
          // Otherwise use original_duration
          const budget = schedule.remaining_minutes ?? 
                        schedule.original_duration_minutes ?? 
                        schedule.duration_minutes ?? 0;
          
          const remaining = Math.max(0, budget - elapsed);

          console.log('Schedule stop:', { elapsed, budget, remaining });

          await supabase
            .from('irrigation_schedules')
            .update({
              status: remaining > 1 ? 'paused' : 'completed',
              remaining_minutes: remaining > 1 ? remaining : null,
              paused_at: remaining > 1 ? new Date().toISOString() : null,
              active: remaining > 1 ? true : false,
            })
            .eq('id', schedule.id);
        }
      }
    }
  }

  if (deviceError || stationError) {
    console.log('setRelayState error:', deviceError?.message ?? stationError?.message);
    return false;
  }

  return true;
}

// Resume paused schedules
export async function resumeSchedule(scheduleId) {
  const { data: schedule, error } = await supabase
    .from('irrigation_schedules')
    .select('*')
    .eq('id', scheduleId)
    .maybeSingle();

  if (error || !schedule) return false;

  // Turn on relay
  const { error: deviceError } = await supabase
    .from('device_status')
    .update({
      relay_state: true,
      field_id: schedule.field_id,
      updated_at: new Date().toISOString(),
    })
    .eq('station_id', schedule.station_id);

  await supabase
    .from('pump_stations')
    .update({ active_field_id: schedule.field_id })
    .eq('id', schedule.station_id);

  // Create new event linked to schedule
  const stopAt = schedule.remaining_minutes
    ? new Date(Date.now() + schedule.remaining_minutes * 60000).toISOString()
    : null;

  await supabase
    .from('irrigation_events')
    .insert({
      id: generateUUID(),
      field_id: schedule.field_id,
      station_id: schedule.station_id,
      started_at: new Date().toISOString(),
      stop_at: stopAt,
      trigger: 'scheduled',
      schedule_id: scheduleId,
    });

  // Update schedule status
  await supabase
    .from('irrigation_schedules')
    .update({
      status: 'in_progress',
      paused_at: null,
    })
    .eq('id', scheduleId);

  return !deviceError;
}

// Get Paused schedules for given station
export async function getPausedSchedules(stationId) {
  const { data, error } = await supabase
    .from('irrigation_schedules')
    .select('*, fields(name, crop_type)')
    .eq('station_id', stationId)
    .eq('status', 'paused')
    .eq('active', true)  // ← only active ones
    .order('paused_at', { ascending: false });

  if (error) {
    console.log('getPausedSchedules error:', JSON.stringify(error));
    return [];
  }
  return data ?? [];
}

// Helper — derive field status from latest sensor reading
export function deriveFieldStatus(reading) {
  if (!reading) return { status: 'offline', statusMessage: 'Το χωράφι είναι offline' };

  if (!reading.power_status) {
    return { status: 'danger', statusMessage: 'Διακοπή ρεύματος!' };
  }

  if (reading.water_pressure_bar < 1.5) {
    return { status: 'danger', statusMessage: 'Απώλεια πίεσης πομόνας!' };
  }

  if (reading.wind_speed_kmh > 29) {
    return { status: 'warning', statusMessage: 'Δυνατός Άνεμος', speed: reading.wind_speed_kmh };
  }

  if (reading.soil_moisture_pct < 30) {
    return { status: 'warning', statusMessage: 'Soil moisture low' };
  }

  if (reading.rain_detected) {
    return { status: 'warning', statusMessage: `Βροχή — ${reading.rain_mm}mm` };
  }

  return { status: 'ok', statusMessage: 'Όλα δείχνουν εντάξει!' };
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

export async function setIrrigationStopTime(eventId, stopDateTime) {
  const { error } = await supabase
    .from('irrigation_events')
    .update({ stop_at: stopDateTime.toISOString() })
    .eq('id', eventId);

  if (error) {
    console.log('setIrrigationStopTime error:', JSON.stringify(error));
    return false;
  }
  return true;
}

/**
 * Convert wind speed from km/h to Beaufort (Bf)
 * @param {number} kmh - Wind speed in km/h
 * @returns {number} Beaufort scale (0-12)
 */
export function kmhToBeaufort(kmh) {
  if (kmh < 1) return 0;
  if (kmh < 6) return 1;
  if (kmh < 12) return 2;
  if (kmh < 20) return 3;
  if (kmh < 29) return 4;
  if (kmh < 39) return 5;
  if (kmh < 50) return 6;
  if (kmh < 62) return 7;
  if (kmh < 75) return 8;
  if (kmh < 89) return 9;
  if (kmh < 103) return 10;
  if (kmh < 118) return 11;
  return 12;
}

/**
 * Get Beaufort description in Greek
 * @param {number} bf - Beaufort scale (0-12)
 * @returns {string} Description in Greek
 */
export function getBeaufortDescription(bf) {
  const descriptions = [
    'Ηρέmia', 'Ζέφυρος', 'Απαλός άνεμος', 'Ασθενής άνεμος',
    'Μέτριος άνεμος', 'Ισχυρός άνεμος', 'Δυνατός άνεμος',
    'Σκληρός άνεμος', 'Θυελλώδης άνεμος', 'Θύελλα',
    'Σοβαρή θύελλα', 'Βίαια θύελλα', 'Τυφώνας'
  ];
  return descriptions[bf] || 'Άγνωστο';
}