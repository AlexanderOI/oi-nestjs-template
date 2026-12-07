/** The email or the username is already taken by another user. */
export class DuplicateUserError extends Error {
  constructor(options?: ErrorOptions) {
    super('Email or username already registered', options);
    this.name = 'DuplicateUserError';
  }
}
