-- Marks bound the membership of every account the company's invitation
-- created: an account that created no company (sign-up always creates one),
-- is not a platform admin (admin:create makes those, not an invitation) and
-- belongs to exactly one company. An `invited` membership is not a membership
-- yet: it neither counts nor is bound; a disabled one counts. Idempotent.
UPDATE "memberships" AS "m"
SET "bound" = true
WHERE "m"."status" <> 'invited'
  AND "m"."bound" = false
  AND NOT EXISTS (
    SELECT 1 FROM "companies" AS "c" WHERE "c"."created_by" = "m"."user_id"
  )
  AND NOT EXISTS (
    SELECT 1 FROM "users" AS "u"
    WHERE "u"."id" = "m"."user_id" AND "u"."is_platform_admin" = true
  )
  AND (
    SELECT count(*) FROM "memberships" AS "o"
    WHERE "o"."user_id" = "m"."user_id" AND "o"."status" <> 'invited'
  ) = 1;
