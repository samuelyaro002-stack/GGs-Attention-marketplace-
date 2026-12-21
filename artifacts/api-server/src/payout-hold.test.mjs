import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_PAYOUT_HOLD_HOURS, payoutHold, payoutHoldHours, payoutHoldReason } from "./payout-hold.ts";

const at = (iso) => new Date(iso);
const approved = (iso) => ({ reviewStatus: "approved", reviewedAt: at(iso) });

test("the hold length comes from the environment, with safe limits", () => {
  assert.equal(payoutHoldHours(undefined), DEFAULT_PAYOUT_HOLD_HOURS);
  assert.equal(payoutHoldHours(""), 72);
  assert.equal(payoutHoldHours("24"), 24);
  assert.equal(payoutHoldHours("0"), 0);
  assert.equal(payoutHoldHours("-5"), 72);
  assert.equal(payoutHoldHours("soon"), 72);
  assert.equal(payoutHoldHours("100000"), 720);
});

test("the clock runs from the latest approval, so a late approval restarts it", () => {
  const rows = [approved("2026-12-20T10:00:00Z"), approved("2026-12-22T08:00:00Z")];
  const hold = payoutHold(rows, at("2026-12-23T08:00:00Z"), 72);
  assert.equal(hold.releasesAt.toISOString(), "2026-12-25T08:00:00.000Z");
  assert.equal(hold.active, true);
  assert.equal(payoutHold(rows, at("2026-12-25T08:00:00Z"), 72).active, false, "unlocks at the exact moment");
  assert.equal(payoutHold(rows, at("2026-12-26T00:00:00Z"), 72).active, false);
});

test("older demo rows, rejections and an unset hold never lock anything", () => {
  assert.equal(payoutHold([{ reviewStatus: "legacy", reviewedAt: null }, { reviewStatus: "rejected", reviewedAt: at("2026-12-22T08:00:00Z") }], at("2026-12-22T09:00:00Z"), 72).active, false);
  assert.equal(payoutHold([approved("2026-12-22T08:00:00Z")], at("2026-12-22T09:00:00Z"), 0).active, false);
  assert.equal(payoutHold([], at("2026-12-22T09:00:00Z"), 72).releasesAt, null);
  assert.equal(payoutHold([{ reviewStatus: "approved", reviewedAt: null }], new Date(), 72).active, false);
});

test("waiting and disputed proofs are counted", () => {
  const hold = payoutHold([{ reviewStatus: "submitted" }, { reviewStatus: "checked" }, { reviewStatus: "disputed" }, approved("2026-12-20T08:00:00Z")], at("2026-12-29T08:00:00Z"), 72);
  assert.equal(hold.unreviewed, 2); assert.equal(hold.disputed, 1); assert.equal(hold.active, false);
});

test("the reason names the unlock time, and disputes come first", () => {
  const rows = [approved("2026-12-22T08:00:00Z")];
  assert.match(payoutHoldReason(payoutHold(rows, at("2026-12-23T08:00:00Z"), 72)), /unlocks payouts on 2026-12-25 08:00 UTC \(72 hour hold\)/);
  assert.equal(payoutHoldReason(payoutHold(rows, at("2026-12-30T08:00:00Z"), 72)), null);
  const both = payoutHold([...rows, { reviewStatus: "disputed" }], at("2026-12-23T08:00:00Z"), 72);
  assert.match(payoutHoldReason(both), /1 disputed proof need an admin decision/);
});
