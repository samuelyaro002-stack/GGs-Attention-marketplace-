import {
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { z } from "zod/v4";

export const profileKindSchema = z.enum(["creator", "project"]);
export const projectStatusSchema = z.enum(["pending", "approved", "rejected"]);

/**
 * One Privy account can hold one creator profile and one project profile.
 * Creator: xHandle and xSubject come from the X account linked in Privy and are
 * verified server side. Project: the X handle and website are claimed by the owner
 * and checked by an admin before status becomes "approved".
 */
export const profilesTable = pgTable("profiles", {
  id: serial("id").primaryKey(),
  privyUserId: text("privy_user_id").notNull(),
  kind: text("kind").notNull(),
  displayName: text("display_name").notNull().default(""),
  xHandle: text("x_handle"),
  xSubject: text("x_subject"),
  website: text("website"),
  status: text("status").notNull().default("active"),
  reviewNote: text("review_note"),
  reviewedBy: text("reviewed_by"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("profiles_user_kind_uq").on(table.privyUserId, table.kind),
  uniqueIndex("profiles_creator_x_subject_uq")
    .on(table.xSubject)
    .where(sql`${table.kind} = 'creator' AND ${table.xSubject} IS NOT NULL`),
]);

export type Profile = typeof profilesTable.$inferSelect;
