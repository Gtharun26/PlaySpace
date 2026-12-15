-- PLAYSPACE Migration 0001: Core Helpers
-- Uses PostgreSQL 13+ built-in gen_random_uuid() and hashtextextended().
-- Forward-only Supabase PostgreSQL migration.

-- Shared updated_at maintenance helper.
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
