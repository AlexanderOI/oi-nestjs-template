// The catalog of permissions: roles are built from these. Add a module's
// actions here, then guard its routes with @RequirePermission().
export const PERMISSIONS = {
  users: ['view', 'create', 'edit', 'delete'],
  roles: ['view', 'create', 'edit', 'delete'],
} as const;

type Catalog = typeof PERMISSIONS;

export type Permission = {
  [M in keyof Catalog]: `${M}.${Catalog[M][number]}`;
}[keyof Catalog];

export const ALL_PERMISSIONS = Object.entries(PERMISSIONS).flatMap(
  ([module, actions]) => actions.map((action) => `${module}.${action}`),
) as Permission[];

const known = new Set<string>(ALL_PERMISSIONS);

export function isPermission(value: string): value is Permission {
  return known.has(value);
}
