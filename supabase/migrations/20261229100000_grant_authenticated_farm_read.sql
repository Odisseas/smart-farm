-- The farms SELECT RLS policy scopes rows to members with farm.read.
-- The table-level grant is also required for the Data API to evaluate that policy.
GRANT SELECT ON TABLE public.farms TO authenticated;
