-- How the user looks to everyone, in every club. Only their own row: there is no way to name another. Returns the ID,
-- or null without a user or for something the page wouldn't send. The avatar is a seed that ends up in an address.
CREATE FUNCTION access.edit_profile(new_name text, new_seed text) RETURNS text
  LANGUAGE sql SECURITY DEFINER SET search_path = ''
  BEGIN ATOMIC
    UPDATE public.profiles p SET display_name = btrim(new_name), avatar_seed = new_seed
      WHERE p.id = access.me() AND length(btrim(new_name)) BETWEEN 1 AND 60 AND new_seed ~ '^[A-Za-z0-9_-]{1,64}$'
      RETURNING p.id;
  END;
--> statement-breakpoint
REVOKE ALL ON FUNCTION access.edit_profile(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION access.edit_profile(text, text) TO usuals_app;
