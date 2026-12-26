import { and, eq, gt, ilike } from 'drizzle-orm';
import type { PostgresDatabase } from '@mkconnect/database';
import { apiKeys, sessions, users } from '@mkconnect/database/postgres';

export type AuthUser = {
  id: string;
  email: string;
  name: string | null;
  passwordHash: string | null;
  status: string;
};

export type AuthSession = {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
};

export interface AuthRepository {
  findUserByEmail(email: string): Promise<AuthUser | undefined>;
  createUser(input: { email: string; name?: string; passwordHash: string }): Promise<AuthUser>;
  createSession(input: { userId: string; tokenHash: string; expiresAt: Date; ipAddress?: string; userAgent?: string }): Promise<void>;
  findSession(tokenHash: string, now: Date): Promise<{ session: AuthSession; user: AuthUser } | undefined>;
  revokeSession(tokenHash: string): Promise<void>;
}

export function createDrizzleAuthRepository(db: PostgresDatabase): AuthRepository {
  return {
    async findUserByEmail(email) {
      const [user] = await db.select({
        id: users.id, email: users.email, name: users.name,
        passwordHash: users.passwordHash, status: users.status,
      }).from(users).where(ilike(users.email, email.toLowerCase())).limit(1);
      return user;
    },
    async createUser(input) {
      const [user] = await db.insert(users).values({
        email: input.email.toLowerCase(),
        name: input.name,
        passwordHash: input.passwordHash,
      }).returning({
        id: users.id, email: users.email, name: users.name,
        passwordHash: users.passwordHash, status: users.status,
      });
      return user;
    },
    async createSession(input) {
      await db.insert(sessions).values(input);
    },
    async findSession(tokenHash, now) {
      const [row] = await db.select({
        session: {
          id: sessions.id, userId: sessions.userId,
          tokenHash: sessions.tokenHash, expiresAt: sessions.expiresAt,
        },
        user: {
          id: users.id, email: users.email, name: users.name,
          passwordHash: users.passwordHash, status: users.status,
        },
      }).from(sessions).innerJoin(users, eq(sessions.userId, users.id))
        .where(and(
          eq(sessions.tokenHash, tokenHash),
          gt(sessions.expiresAt, now),
          eq(users.status, 'active'),
        )).limit(1);
      return row;
    },
    async revokeSession(tokenHash) {
      await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
    },
  };
}
