import type { Role } from '#/modules/role/role.repository';

export const roleSnapshot = ({
  name,
  description,
  permissions,
}: Pick<Role, 'name' | 'description' | 'permissions'>) => ({
  name,
  description,
  permissions: [...permissions].sort(),
});

export const roleRefs = (roles: { id: string; name: string }[]) =>
  roles
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
