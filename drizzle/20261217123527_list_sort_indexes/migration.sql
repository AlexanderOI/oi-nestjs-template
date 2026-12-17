CREATE INDEX "companies_created_at_id_idx" ON "companies" ("created_at","id");--> statement-breakpoint
CREATE INDEX "memberships_company_id_created_at_user_id_idx" ON "memberships" ("company_id","created_at","user_id");--> statement-breakpoint
CREATE INDEX "invitations_company_id_created_at_id_idx" ON "invitations" ("company_id","created_at","id");