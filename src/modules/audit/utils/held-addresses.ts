export interface HeldAddress {
  email: string;
  from: Date;
  until: Date | null;
}

export interface EmailChange {
  previousEmail: string;
  createdAt: Date;
}

/**
 * Every address an account has had and when, from its email changes in order;
 * the current one has no end.
 */
export function heldAddresses(
  account: { email: string; createdAt: Date },
  changes: readonly EmailChange[],
): HeldAddress[] {
  const starts = [
    account.createdAt,
    ...changes.map((change) => change.createdAt),
  ];
  const earlier = changes.map(({ previousEmail, createdAt }, i) => ({
    email: previousEmail,
    from: starts[i],
    until: createdAt,
  }));

  return [
    ...earlier,
    { email: account.email, from: starts.at(-1)!, until: null },
  ];
}
