export class RoleNameTakenError extends Error {
  constructor(options?: ErrorOptions) {
    super('A role with this name already exists', options);
    this.name = 'RoleNameTakenError';
  }
}
