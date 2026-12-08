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
