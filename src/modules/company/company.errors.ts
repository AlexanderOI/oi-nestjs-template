// An account being deleted got a membership in a company its transaction had
// not locked: the caller rolls back and starts again.
export class MembershipsChangedError extends Error {
  constructor() {
    super('The account joined a company during its deletion');
    this.name = 'MembershipsChangedError';
  }
}

export class SlugTakenError extends Error {
  constructor(options?: ErrorOptions) {
    super('This slug is already taken', options);
    this.name = 'SlugTakenError';
  }
}
