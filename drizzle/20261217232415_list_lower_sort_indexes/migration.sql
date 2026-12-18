CREATE INDEX "companies_lower_name_id_idx" ON "companies" (lower("name"),"id");--> statement-breakpoint
CREATE INDEX "invitations_company_id_email_id_idx" ON "invitations" ("company_id","email","id");--> statement-breakpoint
CREATE INDEX "users_lower_name_id_idx" ON "users" (lower("name"),"id");--> statement-breakpoint
CREATE INDEX "users_lower_email_id_idx" ON "users" (lower("email"),"id");