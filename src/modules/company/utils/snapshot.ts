import type { Company } from '#/modules/company/company.repository';

export const companySnapshot = ({
  name,
  slug,
  active,
}: Pick<Company, 'name' | 'slug' | 'active'>) => ({ name, slug, active });
