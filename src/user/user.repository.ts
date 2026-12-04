import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import { isUniqueViolation, type Database } from '#/database/database';
import { users, type NewUser, type User } from '#/database/schema';

const publicColumns = {
  id: users.id,
  email: users.email,
  name: users.name,
  createdAt: users.createdAt,
  username: users.username,
  avatar: users.avatar,
  verified: users.verified,
};

@Injectable()
export class UserRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async create(data: NewUser): Promise<User> {
    try {
      const [user] = await this.db
        .insert(users)
        .values(data)
        .returning(publicColumns);
      return user;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('Email or username already registered');
      }
      throw error;
    }
  }

  async findById(id: string): Promise<User | null> {
    const [user] = await this.db
      .select(publicColumns)
      .from(users)
      .where(eq(users.id, id));
    return user ?? null;
  }

  async findCredentials(email: string) {
    const [row] = await this.db
      .select({ user: publicColumns, password: users.password })
      .from(users)
      .where(eq(users.email, email));
    return row ?? null;
  }
}