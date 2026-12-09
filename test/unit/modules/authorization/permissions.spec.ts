import {
  ALL_COMPANY_PERMISSIONS,
  COMPANY_MODULE_LABELS,
  COMPANY_PERMISSION_LABELS,
  COMPANY_PERMISSIONS,
  companyPermissionCatalog,
} from '#/modules/authorization/permissions';

// users-roles-crud S1: every company permission has an English label, kept
// next to the catalog. The label maps are typed by the catalog, so adding a
// permission without its label fails the type check; this test also fails.
describe('company permission labels', () => {
  it('label every company module and permission', () => {
    for (const module of Object.keys(COMPANY_PERMISSIONS)) {
      expect(
        COMPANY_MODULE_LABELS[module as keyof typeof COMPANY_MODULE_LABELS],
        module,
      ).toMatch(/^[A-Z]\S*( \S+)*$/);
    }
    for (const permission of ALL_COMPANY_PERMISSIONS) {
      expect(COMPANY_PERMISSION_LABELS[permission], permission).toMatch(
        /^[A-Z]\S*( \S+)*$/,
      );
    }
  });

  it('label nothing outside the company catalog', () => {
    expect(Object.keys(COMPANY_PERMISSION_LABELS).sort()).toEqual(
      [...ALL_COMPANY_PERMISSIONS].sort(),
    );
    expect(Object.keys(COMPANY_MODULE_LABELS).sort()).toEqual(
      Object.keys(COMPANY_PERMISSIONS).sort(),
    );
  });

  it('group the catalog by module, in catalog order', () => {
    const catalog = companyPermissionCatalog();

    expect(catalog.map((group) => group.module)).toEqual(
      Object.keys(COMPANY_PERMISSIONS),
    );
    expect(
      catalog.flatMap((group) => group.permissions.map((p) => p.key)),
    ).toEqual(ALL_COMPANY_PERMISSIONS);
    expect(catalog[1]).toEqual({
      module: 'users',
      label: 'Users',
      permissions: [
        { key: 'users.view', label: 'View users' },
        { key: 'users.create', label: 'Invite users' },
        { key: 'users.edit', label: 'Edit users' },
        { key: 'users.delete', label: 'Deactivate users' },
      ],
    });
  });
});
