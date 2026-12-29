import { PGlite } from '@electric-sql/pglite';
import { Logger } from '@nestjs/common';
import { DrizzleModule } from '@nestjs/drizzle';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { Test, type TestingModule } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { relations } from '#/database';
import { AUDIT_DESCRIPTIONS, AuditAction } from '#/modules/audit/audit-actions';
import { AuditListener } from '#/modules/audit/audit.listener';
import { AuditModule } from '#/modules/audit/audit.module';
import { AuditRepository } from '#/modules/audit/audit.repository';
import { type AuditRecord, AuditService } from '#/modules/audit/audit.service';
import { auditLogs, companies, users } from '#/schema';
import { auditSettled } from '../../../support/audit.js';

describe('AuditService', { timeout: 30_000 }, () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof relations>>;
  let app: TestingModule;
  let audit: AuditService;
  let userId: string;
  let companyId: string;
  let closed: boolean;

  beforeEach(async () => {
    client = new PGlite();
    db = drizzle({ client, relations });
    await migrate(db, { migrationsFolder: './drizzle' });

    [{ id: userId }] = await db
      .insert(users)
      .values({
        email: 'ana@example.com',
        name: 'Ana',
        username: 'ana',
        password: 'x',
      })
      .returning();
    [{ id: companyId }] = await db
      .insert(companies)
      .values({ name: 'Acme', slug: 'acme' })
      .returning();

    app = await Test.createTestingModule({
      imports: [
        DrizzleModule.forRoot({ db }),
        EventEmitterModule.forRoot(),
        AuditModule,
      ],
    }).compile();
    await app.init();
    audit = app.get(AuditService);
    closed = false;
  });

  afterEach(async () => {
    vi.useRealTimers();
    if (!closed) await app.close();
    vi.restoreAllMocks();
  });

  const record = (over: Partial<AuditRecord> = {}) =>
    audit.record({
      action: AuditAction.UPDATE_ROLE,
      userId,
      companyId,
      entityId: 'role-1',
      ...over,
    });

  const rows = async () => {
    await auditSettled(app);
    return db.select().from(auditLogs);
  };

  // Holds every insert until `open()`, then runs the real one.
  const gateInserts = () => {
    const repository = app.get(AuditRepository, { strict: false });
    const insert = repository.insert.bind(repository);
    const written: string[] = [];
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    vi.spyOn(repository, 'insert').mockImplementation(async (values) => {
      await gate;
      await insert(values);
      written.push(values.action);
    });
    return { open, written };
  };

  it('stores every column, with the description of the catalog', async () => {
    record({ before: { name: 'Old' }, after: { name: 'New' } });

    await expect(rows()).resolves.toEqual([
      {
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        userId,
        companyId,
        action: AuditAction.UPDATE_ROLE,
        description: AUDIT_DESCRIPTIONS.UPDATE_ROLE,
        entityId: 'role-1',
        before: { name: 'Old' },
        after: { name: 'New' },
        createdAt: expect.any(Date),
      },
    ]);
  });

  it('dates the row when record() is called, not when it is inserted', async () => {
    const { open } = gateInserts();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2030-01-02T03:04:05.000Z'));

    record();
    vi.setSystemTime(new Date('2030-01-02T04:00:00.000Z'));
    open();

    const [row] = await rows();
    expect(row.createdAt).toEqual(new Date('2030-01-02T03:04:05.000Z'));
  });

  it('returns before the insert ends', async () => {
    const { open, written } = gateInserts();

    expect(record()).toBeUndefined();
    expect(written).toEqual([]);

    open();
    await expect(rows()).resolves.toHaveLength(1);
  });

  it('stores the data as it was when record() was called', async () => {
    const { open } = gateInserts();
    const before = { roles: ['a'] };

    record({ before, after: { roles: ['b'] } });
    before.roles.push('later');
    open();

    const [row] = await rows();
    expect(row.before).toEqual({ roles: ['a'] });
  });

  it('removes passwords, hashes and tokens at any depth', async () => {
    const sensitive = Object.fromEntries(
      [
        'password',
        'passwordHash',
        'currentPassword',
        'token_hash',
        'refreshToken',
        'clientSecret',
        'apiKey',
        'Authorization',
      ].map((key) => [key, 'x']),
    );

    record({
      before: { name: 'Ana', ...sensitive },
      after: { list: [{ nested: { id: 1, ...sensitive } }] },
    });

    const [row] = await rows();
    expect(row.before).toEqual({ name: 'Ana' });
    expect(row.after).toEqual({ list: [{ nested: { id: 1 } }] });
  });

  it('records nothing when before and after are equal', async () => {
    record({ before: { name: 'A', n: 1 }, after: { n: 1, name: 'A' } });

    await expect(rows()).resolves.toEqual([]);
  });

  it.each([
    ['created', undefined, { name: 'A' }],
    ['deleted', { name: 'A' }, null],
    ['without data', null, null],
  ])('keeps a null side: %s', async (_case, before, after) => {
    record({ before, after });

    const [row] = await rows();
    expect(row.before).toEqual(before ?? null);
    expect(row.after).toEqual(after ?? null);
  });

  it('only logs a failed insert, telling which record was lost but not its data', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});

    expect(() =>
      record({
        userId: '00000000-0000-0000-0000-000000000000',
        after: { name: 'private-value' },
      }),
    ).not.toThrow();

    await expect(rows()).resolves.toEqual([]);
    expect(log).toHaveBeenCalledOnce();
    expect(String(log.mock.calls)).toContain('UPDATE_ROLE');
    expect(String(log.mock.calls)).toContain('23503');
    expect(log.mock.calls[0][1]).toEqual({
      userId: '00000000-0000-0000-0000-000000000000',
      companyId,
      entityId: 'role-1',
      createdAt: expect.any(Date),
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain('private-value');
  });

  const circular: Record<string, unknown> = { name: 'private-value' };
  circular.self = circular;

  it.each([
    ['a circular object', circular],
    ['a bigint', { size: 1n }],
    [
      'a toJSON that throws',
      {
        toJSON: () => {
          throw new Error('private-value');
        },
      },
    ],
  ])('only logs data it cannot serialize: %s', async (_case, after) => {
    const log = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});

    expect(() => record({ after })).not.toThrow();

    await expect(rows()).resolves.toEqual([]);
    expect(log).toHaveBeenCalledOnce();
    expect(String(log.mock.calls)).not.toContain('private-value');
  });

  it('does not throw when reading the data throws', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const entry: AuditRecord = {
      action: AuditAction.UPDATE_ROLE,
      userId,
      companyId: null,
      entityId: null,
      get after(): unknown {
        throw new Error('private-value');
      },
    };

    expect(() =>
      app.get(AuditService, { strict: false }).record(entry),
    ).not.toThrow();
    await expect(rows()).resolves.toEqual([]);
  });

  // Nest closes the HTTP server, where the last requests finish, after
  // beforeApplicationShutdown: the database must still wait for their records.
  it('writes the records in progress before the database closes', async () => {
    const { open, written } = gateInserts();
    const closeDb = vi.spyOn(client, 'close').mockImplementation(async () => {
      written.push('database closed');
    });

    record();
    setTimeout(open, 50);
    closed = true;
    await app.close();

    expect(written).toEqual(['UPDATE_ROLE', 'database closed']);
    closeDb.mockRestore();
    await client.close();
  });

  it('stops waiting for a record that never ends', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const { open } = gateInserts();
    record();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const shutdown = app
      .get(AuditListener, { strict: false })
      .onApplicationShutdown();
    await vi.advanceTimersByTimeAsync(5_000);

    await expect(shutdown).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    vi.useRealTimers();
    open();
    await auditSettled(app);
  });
});
