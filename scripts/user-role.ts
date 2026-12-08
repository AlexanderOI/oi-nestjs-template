// Roles now belong to a company (odd/tasks/companies.md): a user gets them
// through their membership, so this command refuses until the company roles
// commands exist. The platform admin is made with bun run admin:create.
const [email, roleName] = process.argv.slice(2);
if (!email || !roleName) {
  console.error('Usage: bun run user:role <email> <role>');
} else {
  console.error(
    'Roles belong to a company now: give them through the company membership. ' +
      'For the platform admin run ADMIN_EMAIL=<email> bun run admin:create.',
  );
}
process.exitCode = 1;
