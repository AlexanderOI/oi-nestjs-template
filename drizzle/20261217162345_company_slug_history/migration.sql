CREATE TABLE "company_slugs" (
	"slug" text PRIMARY KEY,
	"company_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "logo" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX "company_slugs_company_id_idx" ON "company_slugs" ("company_id");--> statement-breakpoint
ALTER TABLE "company_slugs" ADD CONSTRAINT "company_slugs_company_id_companies_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE;