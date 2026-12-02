import { defineRelations } from 'drizzle-orm';
import * as schema from '#/database/schema';

// Relaciones para las consultas relacionales (db.query.<tabla>.findMany({ with })).
// Las claves foráneas reales se declaran con references() en schema.ts.
export const relations = defineRelations(schema, () => ({}));
