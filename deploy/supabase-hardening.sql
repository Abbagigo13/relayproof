-- Run once in the Supabase SQL editor, after the API has started and applied the migrations.
--
-- Supabase exposes every table in the public schema through its own REST API. RelayProof never uses that API
-- (it connects straight to Postgres), so turn row security on for every table. With no policies, the REST API
-- sees nothing. The API connects as the table owner (postgres), which row security does not apply to.
--
-- Run it again after a migration adds a new table.

DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated';
  END IF;
END $$;

-- Only if you run a remote verification runner with its own limited role (Docs/DEPLOYMENT.md, section 5):
-- row security would hide every row from that role, so give it a policy on the tables it uses.
-- Replace nothing; the role must already exist.
--
-- DO $$
-- DECLARE t text;
-- BEGIN
--   FOREACH t IN ARRAY ARRAY['Task','TaskVersion','VerificationJob','Submission','VerificationResult','VerificationArtifact'] LOOP
--     EXECUTE format('CREATE POLICY runner_access ON public.%I FOR ALL TO runner USING (true) WITH CHECK (true)', t);
--   END LOOP;
-- END $$;
