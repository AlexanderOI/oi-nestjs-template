export class DuplicateUserError extends Error {
  constructor(options?: ErrorOptions) {
    super('Email or username already registered', options);
    this.name = 'DuplicateUserError';
  }
}
