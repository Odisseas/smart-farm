-- Install a database-native scheduler, but keep irrigation processing in read-only mode.
-- This job only inspects due schedules; it never claims schedules or queues pump commands.
BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_cron;

SELECT cron.schedule(
  'smart-farm-irrigation-scheduler-dry-run',
  '* * * * *',
  'SELECT private.process_due_irrigation_schedules(false, 10);'
);

COMMENT ON EXTENSION pg_cron IS
  'Used by Smart Farm development to invoke the irrigation scheduler in read-only dry-run mode every minute.';

COMMIT;
