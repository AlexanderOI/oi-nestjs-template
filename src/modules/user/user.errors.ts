export class DuplicateUserError extends Error {
  constructor(options?: ErrorOptions) {
    super('Email or username already registered', options);
    this.name = 'DuplicateUserError';
  }
}

export class UsernameTakenError extends Error {
  constructor(options?: ErrorOptions) {
    super('Username already registered', options);
    this.name = 'UsernameTakenError';
  }
}
