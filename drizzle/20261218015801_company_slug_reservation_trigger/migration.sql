-- Keeps company_slugs in step with companies whoever writes them, not only
-- CompanyRepository: the slug a company takes and the one it leaves stay
-- reserved for it, and a slug another company holds raises unique_violation
-- (23505), as the app's own reservation does. The app reserves the same rows
-- after its write, so both together store each slug once.
CREATE OR REPLACE FUNCTION "reserve_company_slug"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    INSERT INTO "company_slugs" ("slug", "company_id")
    VALUES (OLD."slug", NEW."id")
    ON CONFLICT ("slug") DO NOTHING;
  END IF;

  INSERT INTO "company_slugs" ("slug", "company_id")
  VALUES (NEW."slug", NEW."id")
  ON CONFLICT ("slug") DO NOTHING;

  IF NOT EXISTS (
    SELECT 1 FROM "company_slugs"
    WHERE "slug" = NEW."slug" AND "company_id" = NEW."id"
  ) THEN
    RAISE EXCEPTION 'The slug "%" is reserved for another company', NEW."slug"
      USING ERRCODE = 'unique_violation', CONSTRAINT = 'company_slugs_pkey';
  END IF;

  RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "companies_reserve_slug" ON "companies";
--> statement-breakpoint
CREATE TRIGGER "companies_reserve_slug"
AFTER INSERT OR UPDATE OF "slug" ON "companies"
FOR EACH ROW EXECUTE FUNCTION "reserve_company_slug"();
