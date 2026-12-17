-- Reserves the current slug of every existing company in company_slugs, where
-- the app keeps every slug a company has had. Idempotent.
INSERT INTO "company_slugs" ("slug", "company_id", "created_at")
SELECT "slug", "id", "created_at" FROM "companies"
ON CONFLICT ("slug") DO NOTHING;
