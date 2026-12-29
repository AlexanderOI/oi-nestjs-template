import type { User } from '#/modules/user/user.schema';

export const profileSnapshot = ({
  name,
  username,
}: Pick<User, 'name' | 'username'>) => ({ name, username });
