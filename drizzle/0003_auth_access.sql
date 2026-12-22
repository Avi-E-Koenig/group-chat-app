GRANT USAGE ON SCHEMA auth TO usuals_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA auth TO usuals_auth;
--> statement-breakpoint
-- What the app must do whenever Better Auth changes something runs as triggers, in Better Auth's own transaction.
-- That way neither side can be forgotten, and the auth role needs no access to the app's tables.
CREATE FUNCTION access.create_profile() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name, avatar_seed) VALUES (NEW.id, NEW.name, NEW.id);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER create_profile AFTER INSERT ON auth."user"
  FOR EACH ROW EXECUTE FUNCTION access.create_profile();
--> statement-breakpoint
-- However a session ends (sign-out, revoked elsewhere, account deleted), its live connection must end too (ADR 0007).
CREATE FUNCTION access.revoke_live_access() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.realtime_jobs (kind, profile_id) VALUES ('revoke', OLD.user_id);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER revoke_live_access AFTER DELETE ON auth.session
  FOR EACH ROW EXECUTE FUNCTION access.revoke_live_access();
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.create_profile(), access.revoke_live_access() FROM PUBLIC;
