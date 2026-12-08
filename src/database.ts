import { defineRelations } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '#/schema';

export const relations = defineRelations(schema, () => ({}));

export type Database = NodePgDatabase<typeof relations>;
