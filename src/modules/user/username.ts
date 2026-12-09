export const USERNAME_PATTERN = /^[a-z0-9_]{3,30}$/;
const MAX = 30;

// From the local part of the email, folded to the sign-up rules.
export function usernameFromEmail(email: string): string {
  const base = email
    .split('@')[0]
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, MAX);
  if (base.length === 0) return 'user';
  return base.length < 3 ? `${base}_user` : base;
}

export function nextFreeUsername(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `_${n}`;
    const candidate = `${base.slice(0, MAX - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}
