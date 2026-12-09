// Platform permissions belong to the platform admin and need no company;
// company permissions come from the member's roles in the request's company
// (X-Company-Id).
export const PLATFORM_PERMISSIONS = {
  companies: ['view', 'edit', 'deactivate'],
} as const;

export const COMPANY_PERMISSIONS = {
  company: ['edit'],
  users: ['view', 'create', 'edit', 'delete'],
  roles: ['view', 'create', 'edit', 'delete'],
} as const;

type Flatten<Catalog extends Record<string, readonly string[]>> = {
  [M in keyof Catalog & string]: `${M}.${Catalog[M][number]}`;
}[keyof Catalog & string];

export type PlatformPermission = Flatten<typeof PLATFORM_PERMISSIONS>;
export type CompanyPermission = Flatten<typeof COMPANY_PERMISSIONS>;
export type Permission = PlatformPermission | CompanyPermission;
export type CompanyModule = keyof typeof COMPANY_PERMISSIONS;

// Shown by GET /permissions. Typed by the catalog: a new company permission
// does not compile without its label.
export const COMPANY_MODULE_LABELS: Record<CompanyModule, string> = {
  company: 'Company',
  users: 'Users',
  roles: 'Roles',
};

export const COMPANY_PERMISSION_LABELS: Record<CompanyPermission, string> = {
  'company.edit': 'Edit the company',
  'users.view': 'View users',
  'users.create': 'Invite users',
  'users.edit': 'Edit users',
  'users.delete': 'Deactivate users',
  'roles.view': 'View roles',
  'roles.create': 'Create roles',
  'roles.edit': 'Edit roles',
  'roles.delete': 'Delete roles',
};

function flatten<P extends string>(
  catalog: Record<string, readonly string[]>,
): P[] {
  return Object.entries(catalog).flatMap(([module, actions]) =>
    actions.map((action) => `${module}.${action}` as P),
  );
}

export const ALL_PLATFORM_PERMISSIONS =
  flatten<PlatformPermission>(PLATFORM_PERMISSIONS);
export const ALL_COMPANY_PERMISSIONS =
  flatten<CompanyPermission>(COMPANY_PERMISSIONS);
export const ALL_PERMISSIONS: Permission[] = [
  ...ALL_PLATFORM_PERMISSIONS,
  ...ALL_COMPANY_PERMISSIONS,
];

const known = new Set<string>(ALL_PERMISSIONS);
const companyKnown = new Set<string>(ALL_COMPANY_PERMISSIONS);

export function isPermission(value: string): value is Permission {
  return known.has(value);
}

export function isCompanyPermission(value: string): value is CompanyPermission {
  return companyKnown.has(value);
}

export interface PermissionGroup {
  module: CompanyModule;
  label: string;
  permissions: { key: CompanyPermission; label: string }[];
}

export function companyPermissionCatalog(): PermissionGroup[] {
  return (Object.keys(COMPANY_PERMISSIONS) as CompanyModule[]).map(
    (module) => ({
      module,
      label: COMPANY_MODULE_LABELS[module],
      permissions: ALL_COMPANY_PERMISSIONS.filter((key) =>
        key.startsWith(`${module}.`),
      ).map((key) => ({ key, label: COMPANY_PERMISSION_LABELS[key] })),
    }),
  );
}
