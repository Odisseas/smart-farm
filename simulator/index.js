require('dotenv').config();

const { createClient } = require('@supabase/supabase-js');
const demoFarm = require('./fixtures/demo-farm.json');
const { assertScenarioAllowed, parseConfig } = require('./src/config');
const { applySimulationBatch, loadFarmTargets } = require('./src/adapter');
const { generateSimulationBatch } = require('./src/generator');

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function printBatch(batch, mode) {
  console.log(`\nSmart Farm simulator · ${mode} · scenario: ${batch.scenario}`);
  console.log(`Targets: ${JSON.stringify(batch.targetCounts)}`);
  console.log(`Events: ${batch.sensorEvents.length} sensor, ${batch.healthEvents.length} health, ${batch.actuatorEvents.length} actuator`);
  if (batch.skippedSensors.length) console.log('Skipped sensors:', batch.skippedSensors);
  for (const event of batch.sensorEvents) {
    console.log(`  sensor ${event.sensorId}: ${event.value} [${event.quality}] at ${event.recordedAt}${event.repeatCount > 1 ? ' (duplicate retry test)' : ''}`);
  }
  for (const event of batch.healthEvents) console.log(`  device ${event.deviceId}: health=${event.reportedHealth}`);
  for (const event of batch.actuatorEvents) {
    console.log(`  actuator ${event.actuatorId}: ${event.evidenceType} reports ${event.reportedState}`);
  }
  if (mode === 'dry-run') console.log('Dry run only: no Supabase connection or database writes were made.');
}

async function main() {
  const config = parseConfig(process.env, process.argv.slice(2));
  assertScenarioAllowed(config);

  let supabase = null;
  if (config.mode === 'apply') {
    supabase = createClient(config.supabaseUrl, config.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }

  let tick = 0;
  while (true) {
    const targets = config.mode === 'apply'
      ? await loadFarmTargets(supabase, config.farmId)
      : demoFarm;
    const seed = tick === 0 ? config.seed : `${config.seed}:${tick}`;
    const batch = generateSimulationBatch(targets, {
      scenario: config.scenario,
      seed,
      now: new Date(),
    });

    printBatch(batch, config.mode);
    if (config.mode === 'apply') {
      const applied = await applySimulationBatch(supabase, batch);
      console.log('Database ingestion completed:', applied);
      if (!batch.targetCounts.devices) {
        console.log('No active devices are registered for this farm; nothing was written.');
      }
    }

    tick += 1;
    if (!config.watch) break;
    console.log(`Next simulation tick in ${config.intervalMs} ms. Press Ctrl+C to stop.`);
    await sleep(config.intervalMs);
  }
}

main().catch(error => {
  console.error('Simulator stopped:', error.message);
  process.exitCode = 1;
});
