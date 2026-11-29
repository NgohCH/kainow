-- Sub-project 11a.4 (D145, spec §7): Reschedule turns forecasts into one batch of change requests, one
-- reschedule_task per task, which the Owner or Sponsor approves. The change_requests kind list is rebuilt as the union
-- of the values the database holds now and the new one (as 0044 did).
DO $$
DECLARE
  con    record;
  vals   text[] := ARRAY[]::text[];
BEGIN
  FOR con IN
    SELECT c.conname, pg_get_constraintdef(c.oid) AS def
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
     WHERE c.conrelid = 'change_requests'::regclass AND c.contype = 'c' AND cardinality(c.conkey) = 1 AND a.attname = 'kind'
  LOOP
    vals := vals || ARRAY(SELECT m[1] FROM regexp_matches(con.def, '''([^'']+)''', 'g') AS m);
    EXECUTE format('ALTER TABLE change_requests DROP CONSTRAINT %I', con.conname);
  END LOOP;
  IF cardinality(vals) = 0 THEN
    RAISE EXCEPTION 'change_requests has no CHECK on kind';
  END IF;
  vals := ARRAY(SELECT DISTINCT v FROM unnest(vals || ARRAY['reschedule_task']) AS v ORDER BY v);
  EXECUTE format('ALTER TABLE change_requests ADD CONSTRAINT %I CHECK (kind IN (%s))',
                 'change_requests_kind_check',
                 (SELECT string_agg(quote_literal(v), ', ') FROM unnest(vals) AS v));
END;
$$;
