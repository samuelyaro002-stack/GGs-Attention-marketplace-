import { index, integer, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { campaignsTable, submissionsTable } from "./campaigns";

/**
 * Screenshot evidence a creator uploads for a campaign. The image itself lives in object
 * storage (private bucket); this row records who uploaded it, what it is and its hash.
 * A screenshot can be used once per campaign (unique hash), which stops reuse across creators.
 */
export const submissionProofsTable = pgTable("submission_proofs", {
  id: serial("id").primaryKey(),
  campaignId: integer("campaign_id").notNull().references(() => campaignsTable.id, { onDelete: "cascade" }),
  submissionId: integer("submission_id").references(() => submissionsTable.id, { onDelete: "cascade" }),
  creatorUserId: text("creator_user_id").notNull(),
  kind: text("kind").notNull(),
  storageKey: text("storage_key").notNull(),
  contentType: text("content_type").notNull(),
  bytes: integer("bytes").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  sha256: text("sha256").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("submission_proofs_campaign_hash_uq").on(table.campaignId, table.sha256),
  index("submission_proofs_creator_idx").on(table.creatorUserId, table.campaignId),
  index("submission_proofs_submission_idx").on(table.submissionId),
]);

export type SubmissionProof = typeof submissionProofsTable.$inferSelect;
