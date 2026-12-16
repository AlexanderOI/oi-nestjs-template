import {
  nextFreeUsername,
  USERNAME_PATTERN,
  usernameFromEmail,
} from '#/modules/user/utils/username';

describe('username', () => {
  it.each([
    ['ana@example.com', 'ana'],
    ['Ana.Lopez+news@example.com', 'ana_lopez_news'],
    ['José@example.com', 'jose'],
    ['al@example.com', 'al_user'],
    ['...@example.com', 'user'],
    [`${'x'.repeat(40)}@example.com`, 'x'.repeat(30)],
  ])('derives %s as %s, following the sign-up rules', (email, expected) => {
    const username = usernameFromEmail(email);
    expect(username).toBe(expected);
    expect(username).toMatch(USERNAME_PATTERN);
  });

  it('picks the base, then _2, _3… within 30 characters', () => {
    expect(nextFreeUsername('ana', new Set())).toBe('ana');
    expect(nextFreeUsername('ana', new Set(['ana', 'ana_2']))).toBe('ana_3');
    const long = 'y'.repeat(30);
    expect(nextFreeUsername(long, new Set([long]))).toBe(`${'y'.repeat(28)}_2`);
  });
});
