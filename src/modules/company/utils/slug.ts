// Lowercase letters, digits and inner hyphens, 3 to 50 characters.
export const SLUG_PATTERN = /^(?=.{3,50}$)[a-z0-9]+(?:-+[a-z0-9]+)*$/;
const MAX = 50;

export function slugify(text: string): string {
  const base = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX)
    .replace(/-+$/, '');
  if (base.length === 0) return 'company';
  return base.length < 3 ? `${base}-company` : base;
}

export function nextFreeSlug(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const head = base.slice(0, MAX - suffix.length).replace(/-+$/, '');
    const candidate = `${head}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}
