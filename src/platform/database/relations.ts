import { defineRelations } from 'drizzle-orm';
import * as schema from '#/platform/database/schema';

export const relations = defineRelations(schema, () => ({}));
