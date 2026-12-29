// Every table of the app, for Drizzle and drizzle-kit; each module owns its own.
// Schema files use relative imports: scripts (bun) and drizzle-kit load them
// outside the app, where `#/` resolves to dist/.
export * from './modules/audit/audit.schema.js';
export * from './modules/auth/auth.schema.js';
export * from './modules/company/company.schema.js';
export * from './modules/invitation/invitation.schema.js';
export * from './modules/role/role.schema.js';
export * from './modules/user/user.schema.js';
