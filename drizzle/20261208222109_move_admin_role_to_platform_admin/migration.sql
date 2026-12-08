-- The global admin role becomes users.is_platform_admin. The global roles
-- belong to no company, so they and their assignments go before the next
-- migration makes roles.company_id NOT NULL; each company gets its own roles.
UPDATE "users" SET "is_platform_admin" = true
WHERE "id" IN (
	SELECT "ur"."user_id" FROM "user_roles" "ur"
	JOIN "roles" "r" ON "r"."id" = "ur"."role_id"
	WHERE "r"."name" = 'admin' AND "r"."is_system"
);--> statement-breakpoint
DELETE FROM "user_roles";--> statement-breakpoint
DELETE FROM "roles";
