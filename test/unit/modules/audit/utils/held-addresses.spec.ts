import { heldAddresses } from '#/modules/audit/utils/held-addresses';

describe('heldAddresses', () => {
  const day = (n: number) => new Date(Date.UTC(2026, 0, n));

  it('holds the current address since sign-up without changes', () => {
    expect(
      heldAddresses({ email: 'a@example.com', createdAt: day(1) }, []),
    ).toEqual([{ email: 'a@example.com', from: day(1), until: null }]);
  });

  it('follows each change, an address held twice included', () => {
    expect(
      heldAddresses({ email: 'a@example.com', createdAt: day(1) }, [
        { previousEmail: 'a@example.com', createdAt: day(2) },
        { previousEmail: 'b@example.com', createdAt: day(3) },
      ]),
    ).toEqual([
      { email: 'a@example.com', from: day(1), until: day(2) },
      { email: 'b@example.com', from: day(2), until: day(3) },
      { email: 'a@example.com', from: day(3), until: null },
    ]);
  });
});
