import { type Column, ilike, type SQL, type SQLWrapper } from 'drizzle-orm';

export const escapeLike = (text: string) => text.replace(/[\\%_]/g, '\\$&');

export function contains(column: Column | SQLWrapper, q: string): SQL {
  return ilike(column, `%${escapeLike(q)}%`);
}
