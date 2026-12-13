import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { relations } from '#/database';
import { InvitationRepository } from '#/modules/invitation/invitation.repository';
import { companies, invitations } from '#/schema';

// companies S9: a write on company-owned rows names the company, so a token
// of company A can never claim an invitation through company B.
describe('InvitationRepository.claim', () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof relations>>;
  let repository: InvitationRepository;
  let companyA: string;
  let companyB: string;
  const tokenHash = 'a'.repeat(64);

  // One database for the file: each test gets a fresh pending invitation.
  beforeAll(async () => {
    client = new PGlite();
    db = drizzle({ client, relations });
    await migrate(db, { migrationsFolder: './drizzle' });
    repository = new InvitationRepository(db as never);
    [{ id: companyA }, { id: companyB }] = await db
      .insert(companies)
      .values([
        { name: 'A', slug: 'company-a' },
        { name: 'B', slug: 'company-b' },
      ])
      .returning({ id: companies.id });
  });

  beforeEach(async () => {
    await db.delete(invitations);
    await db.insert(invitations).values({
      companyId: companyA,
      email: 'ana@example.com',
      tokenHash,
      expiresAt: new Date(Date.now() + 3_600_000),
    });
  });

  afterAll(async () => {
    await client.close();
  });

  const acceptedAt = async () =>
    (
      await db
        .select({ acceptedAt: invitations.acceptedAt })
        .from(invitations)
        .where(eq(invitations.tokenHash, tokenHash))
    )[0].acceptedAt;

  it('does not claim the invitation through another company', async () => {
    const claimed = await db.transaction((tx) =>
      repository.claim(companyB, tokenHash, tx as never),
    );

    expect(claimed).toBe(false);
    expect(await acceptedAt()).toBeNull();
  });

  it('claims it once through its own company', async () => {
    const first = await db.transaction((tx) =>
      repository.claim(companyA, tokenHash, tx as never),
    );
    const second = await db.transaction((tx) =>
      repository.claim(companyA, tokenHash, tx as never),
    );

    expect([first, second]).toEqual([true, false]);
    expect(await acceptedAt()).toBeInstanceOf(Date);
  });
});
