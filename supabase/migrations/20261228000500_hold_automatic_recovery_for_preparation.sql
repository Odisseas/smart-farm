-- An old valve-preparation attestation must never authorize an automatic
-- restart after an interruption. Keep recovery attempts auditable but held.
begin;

create or replace function public.attempt_automatic_operation_recovery(
  p_farm_id uuid,
  p_station_id uuid,
  p_parent_operation_id uuid,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_farm_id is null or p_station_id is null
     or p_parent_operation_id is null or p_idempotency_key is null then
    raise exception 'invalid_automatic_recovery_request'
      using errcode = '22023';
  end if;

  return public.record_station_operation_recovery_attempt(
    p_farm_id,
    p_station_id,
    p_parent_operation_id,
    p_idempotency_key,
    'held',
    'fresh_operator_preparation_required',
    pg_catalog.jsonb_build_object(
      'automatic_recovery_enabled', false,
      'reason',
        'A previous preparation acknowledgement cannot attest to valve positions after an interruption.'
    ),
    null
  );
end;
$$;

-- Preserve any existing trusted worker grants while preventing public/client calls.
revoke all on function public.attempt_automatic_operation_recovery(uuid,uuid,uuid,uuid)
  from public, anon, authenticated;

comment on function public.attempt_automatic_operation_recovery(uuid,uuid,uuid,uuid) is
  'Fails closed: automatic restart is held until the workflow can obtain a fresh human preparation acknowledgement for the interrupted operation.';

commit;
