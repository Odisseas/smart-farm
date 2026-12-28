BEGIN;

SELECT plan(4);

SELECT ok(
  EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron'),
  'pg_cron is installed for database-native scheduling'
);

SELECT ok(
  EXISTS (
    SELECT 1
    FROM cron.job
    WHERE jobname = 'smart-farm-irrigation-scheduler-dry-run'
      AND active
      AND schedule = '* * * * *'
  ),
  'the irrigation scheduler dry-run job is active every minute'
);

SELECT ok(
  EXISTS (
    SELECT 1
    FROM cron.job
    WHERE jobname = 'smart-farm-irrigation-scheduler-dry-run'
      AND command = 'SELECT private.process_due_irrigation_schedules(false, 10);'
  ),
  'the cron job invokes only the explicit read-only dry-run worker'
);

SELECT ok(
  NOT EXISTS (
    SELECT 1
    FROM cron.job
    WHERE jobname = 'smart-farm-irrigation-scheduler-dry-run'
      AND command ~* 'process_due_irrigation_schedules\\s*\\(\\s*true'
  ),
  'the cron job cannot invoke the apply-mode scheduler'
);

SELECT * FROM finish();
ROLLBACK;
