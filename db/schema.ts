import { jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// Small key/value store for the console's state: the Admin passcode hash,
// session signing key, and the encrypted router and customer lists.
export const appState = pgTable('app_state', {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Session tokens revoked by logout or passcode change, kept until they expire.
export const revokedTokens = pgTable('revoked_tokens', {
  jti: text().primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});
