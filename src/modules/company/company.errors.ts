export class SlugTakenError extends Error {
  constructor(options?: ErrorOptions) {
    super('This slug is already taken', options);
    this.name = 'SlugTakenError';
  }
}
