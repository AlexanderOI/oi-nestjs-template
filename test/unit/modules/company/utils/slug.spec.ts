import {
  nextFreeSlug,
  SLUG_PATTERN,
  slugify,
} from '#/modules/company/utils/slug';

describe('slug', () => {
  it.each([
    ['ana_lopez', 'ana-lopez'],
    ['  Acme  Corp! ', 'acme-corp'],
    ['Ñandú Café', 'nandu-cafe'],
    ['ab', 'ab-company'],
    ['___', 'company'],
    ['x'.repeat(80), 'x'.repeat(50)],
  ])('slugifies %j as %s', (input, expected) => {
    const slug = slugify(input);
    expect(slug).toBe(expected);
    expect(slug).toMatch(SLUG_PATTERN);
  });

  it('accepts lowercase letters, digits and inner hyphens, 3 to 50 long', () => {
    for (const ok of ['abc', 'a-b', 'acme-2', 'a'.repeat(50)]) {
      expect(ok).toMatch(SLUG_PATTERN);
    }
    for (const bad of ['ab', 'Abc', 'a_b', '-abc', 'abc-', 'a'.repeat(51)]) {
      expect(bad).not.toMatch(SLUG_PATTERN);
    }
  });

  it('picks the base, then -2, -3… skipping taken ones', () => {
    expect(nextFreeSlug('acme', new Set())).toBe('acme');
    expect(nextFreeSlug('acme', new Set(['acme']))).toBe('acme-2');
    expect(nextFreeSlug('acme', new Set(['acme', 'acme-2']))).toBe('acme-3');
  });

  it('shortens the base so the suffix fits in 50 characters', () => {
    const base = 'b'.repeat(50);
    const slug = nextFreeSlug(base, new Set([base]));
    expect(slug).toBe(`${'b'.repeat(48)}-2`);
    expect(slug).toMatch(SLUG_PATTERN);
  });
});
