CREATE TABLE "membership_roles" (
	"company_id" uuid,
	"user_id" uuid,
	"role_id" uuid,
	CONSTRAINT "membership_roles_pkey" PRIMARY KEY("company_id","user_id","role_id")
);
--> statement-breakpoint
DROP TABLE "user_roles";--> statement-breakpoint
ALTER TABLE "roles" DROP CONSTRAINT "roles_name_key";--> statement-breakpoint
ALTER TABLE "roles" ADD COLUMN "company_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_company_id_name_key" UNIQUE("company_id","name");--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_id_company_id_key" UNIQUE("id","company_id");--> statement-breakpoint
CREATE INDEX "membership_roles_role_id_idx" ON "membership_roles" ("role_id");--> statement-breakpoint
ALTER TABLE "membership_roles" ADD CONSTRAINT "membership_roles_membership_fkey" FOREIGN KEY ("company_id","user_id") REFERENCES "memberships"("company_id","user_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "membership_roles" ADD CONSTRAINT "membership_roles_role_fkey" FOREIGN KEY ("role_id","company_id") REFERENCES "roles"("id","company_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_company_id_companies_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE;