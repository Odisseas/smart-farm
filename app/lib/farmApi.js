import { supabase } from './supabase';
import { buildFarmReadModel } from './farmReadModel.mjs';
import { buildFarmDashboardModel } from './farmDashboard.mjs';
import { getCachedProfile } from './profileCache';

async function loadIrrigationActorProfiles(userIds) {
  const ids = [...new Set((userIds ?? []).filter(Boolean))];
  if (!ids.length) return {};
  const { data, error } = await supabase.from('profiles')
    .select('user_id,display_name,full_name,avatar_path').in('user_id', ids);
  if (error) throw new Error(`Unable to load irrigation action profiles: ${error.message}`);
  const profiles = await Promise.all((data ?? []).map(async row => {
    try {
      const profile = await getCachedProfile(row.user_id, { profileData: row });
      return [row.user_id, { user_id: row.user_id, display_name: profile.displayName || profile.fullName || 'Μέλος εκμετάλλευσης', avatar_url: profile.avatarUrl ?? null }];
    } catch {
      return [row.user_id, { user_id: row.user_id, display_name: row.display_name || row.full_name || 'Μέλος εκμετάλλευσης', avatar_url: null }];
    }
  }));
  return Object.fromEntries(profiles);
}

const queries = {
  fields: () => supabase.from('fields').select('id,farm_id,name,station_id,area_stremma,crop_type,seed_variety,irrigation_type,image_path,owner_name,declarant_name,is_rented,renter_name,tax_declaration_ref,agrotiko_code,notes,created_at,updated_at,archived_at').is('archived_at', null),
  stations: () => supabase.from('pump_stations').select('id,farm_id,name,location_notes,latitude,longitude,power_source,pump_model,reel_model,notes,created_at,updated_at,archived_at').is('archived_at', null),
  sensors: () => supabase.from('sensors').select('id,farm_id,device_id,field_id,code,measurement_type,unit,placement,enabled,retired_at').eq('enabled', true).is('retired_at', null),
  devices: () => supabase.from('devices').select('id,farm_id,station_id,parent_device_id,device_role,device_type,name,serial_number,enabled,firmware_version,retired_at').is('retired_at', null),
  deviceStates: () => supabase.from('device_state').select('device_id,farm_id,reported_health,reported_at,last_received_at,reported_firmware_version,health_summary'),
  actuators: () => supabase.from('actuators').select('id,farm_id,device_id,station_id,actuator_type,code,name,enabled,retired_at').eq('enabled', true).is('retired_at', null),
  actuatorStates: () => supabase.from('actuator_state').select('actuator_id,farm_id,desired_state,reported_state,evidence_type,reported_at,received_at'),
  powerStates: () => supabase.from('station_power_state').select('station_id,farm_id,mains_status,reported_at,received_at'),
  operations: () => supabase.from('station_operations').select('id,farm_id,station_id,schedule_id,source,status,requested_duration_seconds,remaining_duration_seconds,stop_deadline_at,stop_intent,started_at,start_received_at,ended_at,end_received_at,end_reason,created_at,updated_at').order('created_at', { ascending: false }).limit(200),
  segments: () => supabase.from('field_irrigation_segments').select('id,farm_id,station_id,operation_id,field_id,started_at,start_received_at,ended_at,end_received_at,start_source,end_source,end_reason').is('ended_at', null),
  junctions: () => supabase.from('junctions').select('id,farm_id,station_id,name,notes,created_at,updated_at,retired_at'),
  junctionLinks: () => supabase.from('junction_field_links').select('id,farm_id,station_id,junction_id,field_id,attached_at,attached_by,detached_at,detached_by,reason'),
  assignments: () => supabase.from('field_station_assignments').select('id,farm_id,field_id,station_id,assignment_type,starts_at,ends_at,created_at'),
  safetySettings: () => supabase.from('station_safety_settings').select('farm_id,station_id,maximum_runtime_seconds,cooldown_seconds,power_stable_seconds,telemetry_max_age_seconds'),
};

export async function getFarmReadModel(farmId) {
  if (!farmId) throw new Error('An active farm is required to load farm data.');
  const entries = Object.entries(queries);
  const results = await Promise.all(entries.map(async ([key, build]) => {
    const { data, error } = await build().eq('farm_id', farmId);
    if (error) throw new Error(`Unable to load ${key}: ${error.message}`);
    return [key, data ?? []];
  }));
  const collections = Object.fromEntries(results);

  const relevantOperationIds = (collections.operations ?? [])
    .filter(operation => ['starting', 'running', 'stop_pending', 'state_uncertain', 'interrupted'].includes(operation.status))
    .map(operation => operation.id);

  // These reads do not depend on one another once the base collections arrive.
  // Run them together rather than serially waiting for acknowledgements and then
  // fetching sensor readings in successive batches.
  const sensors = collections.sensors ?? [];
  const [routingResult, preparationResult, readings] = await Promise.all([
    relevantOperationIds.length
      ? supabase
        .from('routing_acknowledgements')
        .select('id,farm_id,schedule_id,operation_id,station_id,target_field_id,acknowledgement_type,acknowledged_at')
        .eq('farm_id', farmId)
        .in('operation_id', relevantOperationIds)
      : Promise.resolve({ data: [], error: null }),
    relevantOperationIds.length
      ? supabase
        .from('field_preparation_acknowledgements')
        .select('id,farm_id,station_id,field_id,schedule_id,schedule_version_id,operation_id,acknowledgement_type,junction_ids,junction_snapshot,acknowledged_by,acknowledged_at,note')
        .eq('farm_id', farmId)
        .in('operation_id', relevantOperationIds)
      : Promise.resolve({ data: [], error: null }),
    Promise.all(sensors.map(async sensor => {
      const { data, error } = await supabase
        .from('sensor_readings')
        .select('id,farm_id,sensor_id,recorded_at,received_at,value,quality,metadata')
        .eq('farm_id', farmId)
        .eq('sensor_id', sensor.id)
        .order('recorded_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(`Unable to load latest reading for sensor ${sensor.id}: ${error.message}`);
      return data;
    })),
  ]);

  if (routingResult.error) throw new Error(`Unable to load active routing acknowledgements: ${routingResult.error.message}`);
  if (preparationResult.error) throw new Error(`Unable to load operation preparation acknowledgements: ${preparationResult.error.message}`);
  collections.routingAcknowledgements = routingResult.data ?? [];
  collections.preparationAcknowledgements = preparationResult.data ?? [];
  collections.readings = readings.filter(Boolean);
  return buildFarmReadModel(collections, farmId);
}


export async function getSensorReadingHistoryBetween(farmId, sensorId, startAt, endAt) {
  if (!farmId || !sensorId || !startAt || !endAt) throw new Error('A farm, sensor and time range are required.');
  const pageSize = 500;
  const readings = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from('sensor_readings')
      .select('id,sensor_id,recorded_at,received_at,value,quality,metadata')
      .eq('farm_id', farmId)
      .eq('sensor_id', sensorId)
      .gte('recorded_at', startAt)
      .lte('recorded_at', endAt)
      .order('recorded_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(`Unable to load sensor reading history: ${error.message}`);
    readings.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
  }
  return readings;
}

export async function getSensorReadingHistory(farmId, sensorId, limit = 48) {
  if (!farmId || !sensorId) throw new Error('An active farm and sensor are required.');
  const boundedLimit = Math.min(200, Math.max(1, Number(limit) || 48));
  const { data, error } = await supabase
    .from('sensor_readings')
    .select('id,sensor_id,recorded_at,received_at,value,quality,metadata')
    .eq('farm_id', farmId)
    .eq('sensor_id', sensorId)
    .order('recorded_at', { ascending: false })
    .limit(boundedLimit);
  if (error) throw new Error(`Unable to load sensor reading history: ${error.message}`);
  return data ?? [];
}


export async function getFarmDashboardData(farmId, scheduleWindowHours = 12) {
  if (!farmId) throw new Error('An active farm is required to load dashboard data.');

  const now = new Date();
  const boundedWindowHours = Math.min(168, Math.max(1, Number(scheduleWindowHours) || 12));

  const [farmReadModel, pendingResult, overdueResult, heldResult, pausedResult, activeScheduleResult, alertResult, resolvedScheduleAlertResult, operationResult] = await Promise.all([
    getFarmReadModel(farmId),
    supabase
      .from('irrigation_schedules')
      .select('id,farm_id,station_id,field_id,scheduled_at,scheduled_end_at,planned_duration_seconds,remaining_duration_seconds,auto_restart_after_power_loss,status,version,hold_reason,held_at,created_at,updated_at')
      .eq('farm_id', farmId)
      .eq('status', 'pending')
      .gte('scheduled_at', now.toISOString())
      .order('scheduled_at', { ascending: true })
      .limit(100),
    supabase
      .from('irrigation_schedules')
      .select('id,farm_id,station_id,field_id,scheduled_at,scheduled_end_at,planned_duration_seconds,remaining_duration_seconds,auto_restart_after_power_loss,status,version,hold_reason,held_at,created_at,updated_at')
      .eq('farm_id', farmId)
      .eq('status', 'pending')
      .lt('scheduled_at', now.toISOString())
      .order('scheduled_at', { ascending: false })
      .limit(20),
    supabase
      .from('irrigation_schedules')
      .select('id,farm_id,station_id,field_id,scheduled_at,scheduled_end_at,planned_duration_seconds,remaining_duration_seconds,auto_restart_after_power_loss,status,version,hold_reason,held_at,created_at,updated_at')
      .eq('farm_id', farmId)
      .eq('status', 'held')
      .order('updated_at', { ascending: false })
      .limit(50),
    supabase
      .from('irrigation_schedules')
      .select('id,farm_id,station_id,field_id,scheduled_at,scheduled_end_at,planned_duration_seconds,remaining_duration_seconds,status,version,hold_reason,held_at,created_at,updated_at,auto_restart_after_power_loss')
      .eq('farm_id', farmId)
      .eq('status', 'paused')
      .order('updated_at', { ascending: false })
      .limit(50),
    supabase
      .from('irrigation_schedules')
      .select('id,farm_id,station_id,field_id,scheduled_at,scheduled_end_at,planned_duration_seconds,remaining_duration_seconds,status,version,hold_reason,held_at,created_at,updated_at,auto_restart_after_power_loss')
      .eq('farm_id', farmId)
      .in('status', ['starting', 'running', 'cancelling'])
      .order('updated_at', { ascending: false })
      .limit(50),
    supabase
      .from('alerts')
      .select('id,farm_id,station_id,schedule_id,operation_id,category,severity,status,title,summary,first_occurred_at,last_occurred_at,occurrence_count,created_at')
      .eq('farm_id', farmId)
      .eq('status', 'open')
      .order('last_occurred_at', { ascending: false })
      .limit(25),
    supabase
      .from('alerts')
      .select('id,farm_id,schedule_id,status,source_type,deduplication_key,resolved_at,resolved_reason')
      .eq('farm_id', farmId)
      .eq('status', 'resolved')
      .eq('source_type', 'schedule')
      .not('schedule_id', 'is', null)
      .order('resolved_at', { ascending: false })
      .limit(100),
    supabase
      .from('station_operations')
      .select('id,farm_id,station_id,schedule_id,source,status,requested_duration_seconds,remaining_duration_seconds,stop_deadline_at,stop_intent,started_at,start_received_at,ended_at,end_received_at,end_reason,created_at,updated_at')
      .eq('farm_id', farmId)
      .not('ended_at', 'is', null)
      .order('end_received_at', { ascending: false })
      .limit(20),
  ]);

  if (pendingResult.error) throw new Error(`Unable to load pending irrigation schedules: ${pendingResult.error.message}`);
  if (overdueResult.error) throw new Error(`Unable to load overdue irrigation schedules: ${overdueResult.error.message}`);
  if (heldResult.error) throw new Error(`Unable to load held irrigation schedules: ${heldResult.error.message}`);
  if (pausedResult.error) throw new Error(`Unable to load paused irrigation schedules: ${pausedResult.error.message}`);
  if (activeScheduleResult.error) throw new Error(`Unable to load active irrigation schedules: ${activeScheduleResult.error.message}`);
  if (alertResult.error) throw new Error(`Unable to load farm alerts: ${alertResult.error.message}`);
  if (resolvedScheduleAlertResult.error) throw new Error(`Unable to load resolved overdue schedule alerts: ${resolvedScheduleAlertResult.error.message}`);
  if (operationResult.error) throw new Error(`Unable to load recent station operations: ${operationResult.error.message}`);

  return buildFarmDashboardModel({
    farmReadModel,
    schedules: [...(pendingResult.data ?? []), ...(overdueResult.data ?? []), ...(heldResult.data ?? []), ...(pausedResult.data ?? [])],
    activeSchedules: activeScheduleResult.data ?? [],
    alerts: alertResult.data ?? [],
    resolvedScheduleAlerts: resolvedScheduleAlertResult.data ?? [],
    recentOperations: operationResult.data ?? [],
  }, now.getTime(), boundedWindowHours);
}


export async function getDemoIrrigationSimulations(farmId, { stationId = null, fieldId = null, limit = 20, activeOnly = false } = {}) {
  if (!farmId) throw new Error('An active farm is required to load demo simulations.');
  const boundedLimit = Math.min(100, Math.max(1, Number(limit) || 20));
  let query = supabase
    .from('demo_irrigation_simulations')
    .select('id,farm_id,station_id,field_id,duration_seconds,remaining_duration_seconds,status,started_at,planned_end_at,paused_at,ended_at,end_reason')
    .eq('farm_id', farmId)
    .order('started_at', { ascending: false });
  if (stationId) query = query.eq('station_id', stationId);
  if (fieldId) query = query.eq('field_id', fieldId);
  if (activeOnly) {
    const allActive = [];
    query = query.in('status', ['running', 'paused']);
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await query.range(offset, offset + pageSize - 1);
      if (error) throw new Error(`Unable to load demo irrigation simulations: ${error.message}`);
      allActive.push(...(data ?? []));
      if (!data || data.length < pageSize) break;
    }
    return allActive;
  }
  const { data, error } = await query.limit(boundedLimit);
  if (error) throw new Error(`Unable to load demo irrigation simulations: ${error.message}`);
  return data ?? [];
}


export async function getFieldIrrigationHistory(farmId, fieldId, limit = 12) {
  if (!farmId || !fieldId) throw new Error('An active farm and field are required.');
  const boundedLimit = Math.min(50, Math.max(1, Number(limit) || 12));
  const { data, error } = await supabase
    .from('field_irrigation_segments')
    .select('id,farm_id,station_id,operation_id,field_id,started_at,start_received_at,ended_at,end_received_at,start_source,end_source,end_reason')
    .eq('farm_id', farmId)
    .eq('field_id', fieldId)
    .order('started_at', { ascending: false })
    .limit(boundedLimit);
  if (error) throw new Error(`Unable to load field irrigation history: ${error.message}`);
  return data ?? [];
}


export async function getPausedFieldIrrigationSchedules(farmId, fieldId) {
  if (!farmId || !fieldId) throw new Error('An active farm and field are required.');
  const pageSize = 500;
  const schedules = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from('irrigation_schedules')
      .select('id,farm_id,station_id,field_id,scheduled_at,scheduled_end_at,planned_duration_seconds,remaining_duration_seconds,status,version,hold_reason,held_at,created_at,updated_at,auto_restart_after_power_loss')
      .eq('farm_id', farmId)
      .eq('field_id', fieldId)
      .eq('status', 'paused')
      .order('updated_at', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(`Unable to load paused field irrigation schedules: ${error.message}`);
    schedules.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
  }
  return schedules;
}

export async function getPausedDemoIrrigationSimulations(farmId, fieldId) {
  if (!farmId || !fieldId) throw new Error('An active farm and field are required.');
  const pageSize = 500;
  const simulations = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from('demo_irrigation_simulations')
      .select('id,farm_id,station_id,field_id,duration_seconds,remaining_duration_seconds,status,started_at,planned_end_at,paused_at,ended_at,end_reason')
      .eq('farm_id', farmId)
      .eq('field_id', fieldId)
      .eq('status', 'paused')
      .order('started_at', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(`Unable to load paused demo irrigations: ${error.message}`);
    simulations.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
  }
  return simulations;
}

export async function getPausedStationSchedules(farmId, stationId) {
  if (!farmId || !stationId) throw new Error('An active farm and station are required.');
  const pageSize = 500;
  const schedules = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('irrigation_schedules')
      .select('id,farm_id,station_id,field_id,scheduled_at,scheduled_end_at,planned_duration_seconds,remaining_duration_seconds,status,version,hold_reason,held_at,created_at,updated_at,auto_restart_after_power_loss')
      .eq('farm_id', farmId).eq('station_id', stationId).eq('status', 'paused')
      .order('updated_at', { ascending: false }).range(offset, offset + pageSize - 1);
    if (error) throw new Error(`Unable to load paused station schedules: ${error.message}`);
    schedules.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
  }
  return schedules;
}

export async function getPausedStationDemoSimulations(farmId, stationId) {
  if (!farmId || !stationId) throw new Error('An active farm and station are required.');
  const pageSize = 500;
  const simulations = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('demo_irrigation_simulations')
      .select('id,farm_id,station_id,field_id,duration_seconds,remaining_duration_seconds,status,started_at,planned_end_at,paused_at,ended_at,end_reason')
      .eq('farm_id', farmId).eq('station_id', stationId).eq('status', 'paused')
      .order('started_at', { ascending: false }).range(offset, offset + pageSize - 1);
    if (error) throw new Error(`Unable to load paused station demo irrigations: ${error.message}`);
    simulations.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
  }
  return simulations;
}

export async function getStationOperationHistory(farmId, stationId, limit = 12) {
  if (!farmId || !stationId) throw new Error('An active farm and station are required.');
  const boundedLimit = Math.min(50, Math.max(1, Number(limit) || 12));
  const { data, error } = await supabase
    .from('station_operations')
    .select('id,farm_id,station_id,schedule_id,source,status,requested_duration_seconds,remaining_duration_seconds,stop_deadline_at,stop_intent,started_at,start_received_at,ended_at,end_received_at,end_reason,created_at,updated_at')
    .eq('farm_id', farmId)
    .eq('station_id', stationId)
    .not('ended_at', 'is', null)
    .order('end_received_at', { ascending: false })
    .limit(boundedLimit);
  if (error) throw new Error(`Unable to load station operation history: ${error.message}`);
  const operations = data ?? [];
  if (!operations.length) return operations;
  const { data: segments, error: segmentError } = await supabase
    .from('field_irrigation_segments')
    .select('operation_id,field_id')
    .eq('farm_id', farmId)
    .in('operation_id', operations.map(operation => operation.id));
  if (segmentError) throw new Error(`Unable to load station operation field context: ${segmentError.message}`);
  const fieldByOperation = new Map((segments ?? []).map(segment => [segment.operation_id, segment.field_id]));
  return operations.map(operation => ({ ...operation, field_id: fieldByOperation.get(operation.id) ?? null }));
}


export async function getIrrigationDetailData(farmId, operationId) {
  if (!farmId || !operationId) throw new Error('An active farm and irrigation operation are required.');
  const [operationResult, historyResult, segmentResult, model] = await Promise.all([
    supabase
      .from('station_operations')
      .select('id,farm_id,station_id,schedule_id,source,status,requested_duration_seconds,remaining_duration_seconds,stop_deadline_at,stop_intent,started_at,start_received_at,ended_at,end_received_at,end_reason,created_at,updated_at,requested_by_user_id,stop_requested_by')
      .eq('farm_id', farmId)
      .eq('id', operationId)
      .maybeSingle(),
    supabase
      .from('station_operation_history')
      .select('id,event_type,previous_status,new_status,actor_type,actor_user_id,reason,metadata,occurred_at,received_at')
      .eq('farm_id', farmId)
      .eq('operation_id', operationId)
      .order('occurred_at', { ascending: true }),
    supabase
      .from('field_irrigation_segments')
      .select('id,field_id,started_at,start_received_at,ended_at,end_received_at,start_source,start_reason,end_source,end_reason,started_by_user_id,ended_by_user_id')
      .eq('farm_id', farmId)
      .eq('operation_id', operationId)
      .order('started_at', { ascending: true }),
    getFarmReadModel(farmId),
  ]);
  if (operationResult.error) throw new Error(`Unable to load irrigation operation: ${operationResult.error.message}`);
  if (historyResult.error) throw new Error(`Unable to load irrigation timeline: ${historyResult.error.message}`);
  if (segmentResult.error) throw new Error(`Unable to load field irrigation segments: ${segmentResult.error.message}`);
  const operation = operationResult.data;
  if (!operation) throw new Error('Η λειτουργία άρδευσης δεν βρέθηκε.');
  const station = model.stations.find(item => item.id === operation.station_id) ?? null;
  const segments = segmentResult.data ?? [];
  const actorProfiles = await loadIrrigationActorProfiles([
    operation.requested_by_user_id, operation.stop_requested_by,
    ...((historyResult.data ?? []).map(item => item.actor_user_id)),
    ...segments.flatMap(item => [item.started_by_user_id, item.ended_by_user_id]),
  ]);
  const fields = segments.map(segment => ({
    ...segment,
    started_by_profile: actorProfiles[segment.started_by_user_id] ?? null,
    ended_by_profile: actorProfiles[segment.ended_by_user_id] ?? null,
    field: model.fields.find(item => item.id === segment.field_id) ?? null,
  }));
  const schedule = operation.schedule_id
    ? await supabase
      .from('irrigation_schedules')
      .select('id,scheduled_at,scheduled_end_at,planned_duration_seconds,status,version')
      .eq('farm_id', farmId)
      .eq('id', operation.schedule_id)
      .maybeSingle()
    : { data: null, error: null };
  if (schedule.error) throw new Error(`Unable to load irrigation schedule: ${schedule.error.message}`);

  const sensors = (station?.sensors ?? []).filter(sensor =>
    ['temperature', 'temperature_c', 'wind', 'wind_speed', 'wind_speed_kmh', 'wind_direction', 'wind_direction_deg'].includes(sensor.measurement_type)
  );
  const startAt = operation.started_at ?? operation.created_at;
  const endAt = operation.ended_at ?? new Date().toISOString();
  const readings = await Promise.all(sensors.map(async sensor => ({
    sensor,
    readings: await getSensorReadingHistoryBetween(farmId, sensor.id, startAt, endAt),
  })));
  const telemetry = readings.map(item => ({
    ...item,
    readings: item.readings.sort((a, b) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at)),
  }));
  return {
    operation: { ...operation,
      requested_by_profile: actorProfiles[operation.requested_by_user_id] ?? null,
      stop_requested_by_profile: actorProfiles[operation.stop_requested_by] ?? null,
    },
    station,
    fields,
    history: (historyResult.data ?? []).map(item => ({ ...item, actor_profile: actorProfiles[item.actor_user_id] ?? null })),
    schedule: schedule.data ?? null,
    telemetry,
  };
}

export async function getCompletedIrrigationSchedules(farmId, { fieldId = null, stationId = null, limit = 30 } = {}) {
  if (!farmId) throw new Error('An active farm is required to load completed schedules.');
  let query = supabase
    .from('irrigation_schedules')
    .select('id,farm_id,station_id,field_id,scheduled_at,scheduled_end_at,planned_duration_seconds,status,version')
    .eq('farm_id', farmId)
    .in('status', ['completed', 'failed'])
    .order('scheduled_at', { ascending: false })
    .limit(Math.min(50, Math.max(1, Number(limit) || 30)));
  if (fieldId) query = query.eq('field_id', fieldId);
  if (stationId) query = query.eq('station_id', stationId);
  const { data: schedules, error } = await query;
  if (error) throw new Error(`Unable to load completed irrigation schedules: ${error.message}`);
  if (!schedules?.length) return [];
  const { data: operations, error: operationError } = await supabase
    .from('station_operations')
    .select('id,schedule_id')
    .eq('farm_id', farmId)
    .in('schedule_id', schedules.map(item => item.id))
    .not('ended_at', 'is', null);
  if (operationError) throw new Error(`Unable to match completed schedules to operations: ${operationError.message}`);
  const operationBySchedule = new Map((operations ?? []).map(item => [item.schedule_id, item.id]));
  return schedules
    .map(schedule => ({ ...schedule, operation_id: operationBySchedule.get(schedule.id) ?? null }))
    .filter(schedule => schedule.operation_id);
}

export async function getDemoIrrigationDetailData(farmId, simulationId) {
  if (!farmId || !simulationId) throw new Error('An active farm and demo irrigation are required.');
  const { data, error } = await supabase
    .from('demo_irrigation_simulations')
    .select('id,farm_id,station_id,field_id,duration_seconds,remaining_duration_seconds,status,started_at,planned_end_at,paused_at,ended_at,end_reason,started_by_user_id,paused_by_user_id,ended_by_user_id')
    .eq('farm_id', farmId)
    .eq('id', simulationId)
    .maybeSingle();
  if (error) throw new Error(`Unable to load demo irrigation: ${error.message}`);
  if (!data) throw new Error('Η δοκιμαστική άρδευση δεν βρέθηκε.');
  const [model, eventResult, readingResult] = await Promise.all([
    getFarmReadModel(farmId),
    supabase
      .from('demo_irrigation_events')
      .select('id,event_type,occurred_at,detail')
      .eq('farm_id', farmId)
      .eq('simulation_id', simulationId)
      .order('occurred_at', { ascending: true }),
    supabase
      .from('demo_irrigation_readings')
      .select('id,measurement_type,unit,recorded_at,value,quality,is_synthetic')
      .eq('farm_id', farmId)
      .eq('simulation_id', simulationId)
      .order('recorded_at', { ascending: true }),
  ]);
  if (eventResult.error) throw new Error(`Unable to load demo irrigation timeline: ${eventResult.error.message}`);
  if (readingResult.error) throw new Error(`Unable to load demo irrigation readings: ${readingResult.error.message}`);
  const allReadings = readingResult.data ?? [];
  const telemetry = ['temperature', 'wind_speed', 'wind_direction'].map(measurementType => {
    const readings = allReadings.filter(item => item.measurement_type === measurementType);
    return {
      sensor: {
        id: `demo-${measurementType}`,
        measurement_type: measurementType,
        unit: readings[0]?.unit ?? (measurementType === 'temperature' ? '°C' : 'km/h'),
      },
      readings,
    };
  });
  const actorProfiles = await loadIrrigationActorProfiles([data.started_by_user_id, data.paused_by_user_id, data.ended_by_user_id]);
  return {
    simulation: {
      ...data,
      started_by_profile: actorProfiles[data.started_by_user_id] ?? null,
      paused_by_profile: actorProfiles[data.paused_by_user_id] ?? null,
      ended_by_profile: actorProfiles[data.ended_by_user_id] ?? null,
    },
    station: model.stations.find(item => item.id === data.station_id) ?? null,
    field: model.fields.find(item => item.id === data.field_id) ?? null,
    history: eventResult.data ?? [],
    telemetry,
  };
}


export async function getIrrigationHistoryData(farmId, { fieldId = null, stationId = null, limit = 500, demoMode = false } = {}) {
  if (!farmId) throw new Error('An active farm is required to load irrigation history.');
  if (fieldId && stationId) throw new Error('Choose either a field or a station history scope.');

  let operationQuery = supabase
    .from('station_operations')
    .select('id,farm_id,station_id,schedule_id,status,requested_duration_seconds,started_at,start_received_at,ended_at,end_received_at,end_reason,created_at,requested_by_user_id')
    .eq('farm_id', farmId)
    .or('ended_at.not.is.null,status.in.(failed,interrupted)')
    .order('started_at', { ascending: false })
    .limit(Math.min(500, Math.max(1, Number(limit) || 500)));
  if (stationId) operationQuery = operationQuery.eq('station_id', stationId);
  const [operationResult, simulationResult, model] = await Promise.all([
    operationQuery,
    demoMode
      ? (() => {
          let query = supabase.from('demo_irrigation_simulations')
            .select('id,farm_id,station_id,field_id,duration_seconds,status,started_at,planned_end_at,ended_at,end_reason,started_by_user_id')
            .eq('farm_id', farmId)
            .or(`status.in.(completed,stopped,cancelled,failed,interrupted),and(status.eq.running,planned_end_at.lte.${new Date().toISOString()})`)
            .order('started_at', { ascending: false })
            .limit(Math.min(500, Math.max(1, Number(limit) || 500)));
          if (stationId) query = query.eq('station_id', stationId);
          if (fieldId) query = query.eq('field_id', fieldId);
          return query;
        })()
      : Promise.resolve({ data: [], error: null }),
    Promise.all([
      supabase.from('fields').select('id,name,station_id').eq('farm_id', farmId).is('archived_at', null),
      supabase.from('pump_stations').select('id,name').eq('farm_id', farmId).is('archived_at', null),
    ]),
  ]);
  if (operationResult.error) throw new Error(`Unable to load irrigation operations: ${operationResult.error.message}`);
  if (simulationResult.error) throw new Error(`Unable to load demo irrigation history: ${simulationResult.error.message}`);
  const [fieldResult, stationResult] = model;
  if (fieldResult.error) throw new Error(`Unable to load irrigation fields: ${fieldResult.error.message}`);
  if (stationResult.error) throw new Error(`Unable to load irrigation stations: ${stationResult.error.message}`);

  const operations = operationResult.data ?? [];
  let segments = [];
  if (operations.length) {
    let segmentQuery = supabase.from('field_irrigation_segments')
      .select('operation_id,field_id')
      .eq('farm_id', farmId)
      .in('operation_id', operations.map(item => item.id));
    const segmentResult = await segmentQuery;
    if (segmentResult.error) throw new Error(`Unable to load irrigation field context: ${segmentResult.error.message}`);
    segments = segmentResult.data ?? [];
  }
  const fieldByOperation = new Map(segments.map(item => [item.operation_id, item.field_id]));
  const unresolvedScheduleIds = operations
    .filter(item => !fieldByOperation.has(item.id) && item.schedule_id)
    .map(item => item.schedule_id);
  if (unresolvedScheduleIds.length) {
    const scheduleResult = await supabase.from('irrigation_schedules')
      .select('id,field_id')
      .eq('farm_id', farmId)
      .in('id', unresolvedScheduleIds);
    if (scheduleResult.error) throw new Error(`Unable to load irrigation schedule context: ${scheduleResult.error.message}`);
    const fieldBySchedule = new Map((scheduleResult.data ?? []).map(item => [item.id, item.field_id]));
    operations.forEach(item => {
      if (!fieldByOperation.has(item.id) && fieldBySchedule.has(item.schedule_id)) {
        fieldByOperation.set(item.id, fieldBySchedule.get(item.schedule_id));
      }
    });
  }
  const fields = fieldResult.data ?? [];
  const stations = stationResult.data ?? [];
  const actorProfiles = await loadIrrigationActorProfiles([
    ...operations.map(item => item.requested_by_user_id),
    ...(simulationResult.data ?? []).map(item => item.started_by_user_id),
  ]);
  const operationItems = operations
    .filter(item => !fieldId || fieldByOperation.get(item.id) === fieldId)
    .map(item => ({
      ...item,
      field_id: fieldByOperation.get(item.id) ?? null,
      initiator_profile: actorProfiles[item.requested_by_user_id] ?? null,
      field: fields.find(field => field.id === fieldByOperation.get(item.id)) ?? null,
      station: stations.find(station => station.id === item.station_id) ?? null,
      source_kind: 'operation',
    }));
  const simulationItems = (simulationResult.data ?? []).map(item => ({
    ...item,
    status: item.status === 'running' && Date.parse(item.planned_end_at) <= Date.now() ? 'completed' : item.status,
    initiator_profile: actorProfiles[item.started_by_user_id] ?? null,
    field: fields.find(field => field.id === item.field_id) ?? null,
    station: stations.find(station => station.id === item.station_id) ?? null,
    source_kind: 'simulation',
  }));
  return {
    items: [...operationItems, ...simulationItems].sort((a, b) =>
      Date.parse(b.started_at ?? '') - Date.parse(a.started_at ?? '')),
    fields,
    stations,
  };
}
