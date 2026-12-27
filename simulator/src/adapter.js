async function loadFarmTargets(supabase, farmId) {
  if (!farmId) throw new Error('A farm ID is required.');

  const { data, error } = await supabase.rpc('get_simulator_targets', {
    p_farm_id: farmId,
  });
  if (error) throw new Error(`Unable to load simulator targets for farm ${farmId}: ${error.message}`);
  if (!data || data.farm_id !== farmId) {
    throw new Error('Simulator target inventory did not match the requested farm.');
  }

  return {
    devices: Array.isArray(data.devices) ? data.devices : [],
    sensors: Array.isArray(data.sensors) ? data.sensors : [],
    actuators: Array.isArray(data.actuators) ? data.actuators : [],
  };
}

async function applySimulationBatch(supabase, batch) {
  const result = {
    sensorReadings: 0,
    duplicateRetries: 0,
    healthReports: 0,
    actuatorEvidence: 0,
    actuatorDecisions: [],
  };

  for (const event of batch.sensorEvents) {
    const args = {
      p_device_id: event.deviceId,
      p_sensor_id: event.sensorId,
      p_source_reading_id: event.sourceReadingId,
      p_recorded_at: event.recordedAt,
      p_value: event.value,
      p_quality: event.quality,
      p_metadata: event.metadata,
    };
    for (let attempt = 0; attempt < event.repeatCount; attempt += 1) {
      const { error } = await supabase.rpc('ingest_sensor_reading', args);
      if (error) throw new Error(`Sensor ingestion failed for ${event.sensorId}: ${error.message}`);
      if (attempt > 0) result.duplicateRetries += 1;
    }
    result.sensorReadings += 1;
  }

  for (const event of batch.healthEvents) {
    const { error } = await supabase.rpc('record_device_health', {
      p_device_id: event.deviceId,
      p_reported_health: event.reportedHealth,
      p_reported_at: event.reportedAt,
      p_firmware_version: event.firmwareVersion,
      p_health_summary: event.healthSummary,
    });
    if (error) throw new Error(`Device health report failed for ${event.deviceId}: ${error.message}`);
    result.healthReports += 1;
  }

  for (const event of batch.actuatorEvents) {
    const { data, error } = await supabase.rpc('record_actuator_evidence', {
      p_device_id: event.deviceId,
      p_actuator_id: event.actuatorId,
      p_source_event_id: event.sourceEventId,
      p_reported_state: event.reportedState,
      p_evidence_type: event.evidenceType,
      p_reported_at: event.reportedAt,
      p_command_id: event.commandId,
      p_metadata: event.metadata,
    });
    if (error) throw new Error(`Actuator evidence failed for ${event.actuatorId}: ${error.message}`);
    result.actuatorEvidence += 1;
    result.actuatorDecisions.push(data?.decision ?? 'unknown');
  }

  return result;
}

module.exports = { applySimulationBatch, loadFarmTargets };
