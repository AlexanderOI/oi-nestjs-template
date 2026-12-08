import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type SessionRecord,
  type SessionStore,
} from '@nestjs/authentication';

// The app signs in with tokens, not cookie sessions, but password reset ends
// the user's sessions too: this store says there are none.
@Injectable()
export class NoSessionStore implements SessionStore {
  constructor(storage: AuthenticationStorage) {
    storage.registerSource({ sessions: this });
  }

  async getSession(): Promise<SessionRecord | undefined> {
    return undefined;
  }

  async createSession(): Promise<void> {
    throw new Error(
      'Cookie sessions are not enabled: implement a SessionStore to use them',
    );
  }

  async touchSession(): Promise<void> {}

  async deleteSession(): Promise<boolean> {
    return false;
  }

  async listUserSessions(): Promise<SessionRecord[]> {
    return [];
  }

  async deleteUserSessions(): Promise<void> {}
}
