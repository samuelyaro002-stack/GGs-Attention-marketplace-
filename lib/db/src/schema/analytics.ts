import { date, index, pgTable, primaryKey, text, timestamp, serial } from "drizzle-orm/pg-core";

/**
 * Light, privacy-first usage records. No IP addresses, no page views, no cookies:
 * only that a signed-in account was seen, and which Daily G$ claims were made through GG.
 */

/** One row per signed-in account, written the first time GG sees it after tracking was added. */
export const appUsersTable = pgTable("app_users", {
  privyUserId: text("privy_user_id").primaryKey(),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  /** email, twitter, google or wallet. Set once. */
  loginMethod: text("login_method"),
  language: text("language"),
});

/** One row per account per day it was active, so daily, weekly and monthly actives can be counted. */
export const userActiveDaysTable = pgTable("user_active_days", {
  privyUserId: text("privy_user_id").notNull(),
  day: date("day", { mode: "string" }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.privyUserId, table.day] }),
  index("user_active_days_day_idx").on(table.day),
]);

/** A Daily G$ claim made through GG, verified on Celo mainnet from the transaction receipt. */
export const dailyClaimsTable = pgTable("daily_claims", {
  id: serial("id").primaryKey(),
  txHash: text("tx_hash").notNull().unique(),
  privyUserId: text("privy_user_id").notNull(),
  wallet: text("wallet").notNull(),
  /** G$ amount in the token's smallest unit, as read from the UBIClaimed event. */
  amountRaw: text("amount_raw").notNull(),
  claimedAt: timestamp("claimed_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("daily_claims_claimed_at_idx").on(table.claimedAt),
  index("daily_claims_wallet_idx").on(table.wallet),
]);
