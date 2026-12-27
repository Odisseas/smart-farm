const { SCENARIOS } = require('./generator');

const APPLY_CONFIRMATION = 'I_ACCEPT_DEVELOPMENT_DATABASE_WRITES';

function parseArgs(args = []) {
  const result = { watch: false, scenario: null, seed: null };
  for (const arg of args) {
    if (arg === '--watch') result.watch = true;
    else if (arg === '--once') result.watch = false;
    else if (arg.startsWith('--scenario=')) result.scenario = arg.slice('--scenario='.length);
    else if (arg.startsWith('--seed=')) result.seed = arg.slice('--seed='.length);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return result;
}

function parseConfig(env = process.env, args = []) {
  const cli = parseArgs(args);
  const mode = env.SIMULATOR_MODE || 'dry-run';
  if (!['dry-run', 'apply'].includes(mode)) throw new Error('SIMULATOR_MODE must be dry-run or apply.');

  const scenario = cli.scenario || env.SIMULATOR_SCENARIO || 'normal';
  if (!SCENARIOS.includes(scenario)) throw new Error(`Unsupported SIMULATOR_SCENARIO: ${scenario}`);

  const intervalMs = Number(env.SIMULATOR_INTERVAL_MS || 300_000);
  if (!Number.isInteger(intervalMs) || intervalMs < 1_000) {
    throw new Error('SIMULATOR_INTERVAL_MS must be an integer of at least 1000.');
  }
  if (mode === 'apply' && cli.watch && intervalMs < 30_000) {
    throw new Error('Apply mode requires SIMULATOR_INTERVAL_MS to be at least 30000.');
  }

  const config = {
    mode,
    scenario,
    seed: cli.seed || env.SIMULATOR_SEED || 'smart-farm-dev',
    intervalMs,
    watch: cli.watch,
    farmId: env.SIMULATOR_FARM_ID || null,
    supabaseUrl: env.SUPABASE_URL || null,
    serviceRoleKey: env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || null,
    allowOperationTransitions: env.SIMULATOR_ALLOW_OPERATION_TRANSITIONS === 'true',
    allowSafetyStopTriggers: env.SIMULATOR_ALLOW_SAFETY_STOP_TRIGGERS === 'true',
  };

  if (mode === 'apply') {
    if (env.SIMULATOR_CONFIRM !== APPLY_CONFIRMATION) {
      throw new Error(`Apply mode requires SIMULATOR_CONFIRM=${APPLY_CONFIRMATION}.`);
    }
    if (!config.farmId) throw new Error('SIMULATOR_FARM_ID is required in apply mode.');
    if (!config.supabaseUrl || !config.serviceRoleKey) {
      throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY (or legacy SUPABASE_SERVICE_ROLE_KEY) are required in apply mode.');
    }

    let target;
    try {
      target = new URL(config.supabaseUrl);
    } catch {
      throw new Error('SUPABASE_URL must be a valid absolute URL.');
    }

    const expectedRef = 'czrzabklbaqtivgjkyno';
    const expectedHost = `${expectedRef}.supabase.co`;
    const localAllowed = env.SIMULATOR_ALLOW_LOCAL_TARGET === 'true' &&
      ['localhost', '127.0.0.1'].includes(target.hostname);
    const nonDevAllowed = env.SIMULATOR_ALLOW_NON_DEV_TARGET === 'true';
    if (target.hostname !== expectedHost && !localAllowed && !nonDevAllowed) {
      throw new Error(`Refusing non-development Supabase target "${target.hostname}". Expected ${expectedHost}.`);
    }
  }

  return config;
}

function assertScenarioAllowed(config) {
  if (config.mode !== 'apply') return;
  if (
    ['independent_feedback_on', 'independent_feedback_off'].includes(config.scenario) &&
    !config.allowOperationTransitions
  ) {
    throw new Error('This scenario can change operation lifecycle. Set SIMULATOR_ALLOW_OPERATION_TRANSITIONS=true explicitly.');
  }
  if (
    ['power_loss', 'device_fault'].includes(config.scenario) &&
    !config.allowSafetyStopTriggers
  ) {
    throw new Error('This scenario can trigger a safety stop. Set SIMULATOR_ALLOW_SAFETY_STOP_TRIGGERS=true explicitly.');
  }
}

module.exports = {
  APPLY_CONFIRMATION,
  assertScenarioAllowed,
  parseArgs,
  parseConfig,
};
