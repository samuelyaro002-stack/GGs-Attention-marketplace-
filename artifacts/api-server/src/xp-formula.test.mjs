import assert from "node:assert/strict";
import test from "node:test";
import { FORMULA, MAX_POST_XP, baselineOf, parseMetrics, scorePost, weightedEngagement } from "./xp-formula.ts";

const post = { impressions: 10_000, likes: 100, reposts: 10, replies: 5, bookmarks: 10 };

test("weighted engagement counts reposts and replies more than likes", () => {
  assert.equal(weightedEngagement(post), 100 + 30 + 15 + 20);
});

test("a post with no history scores reach plus engagement, with neutral growth", () => {
  const r = scorePost(post, 3, null);
  assert.ok(r.ok);
  assert.equal(r.breakdown.reachPoints, 200);
  assert.equal(r.breakdown.engagementPoints, 321);
  assert.equal(r.breakdown.growthMultiplier, 1);
  assert.equal(r.breakdown.xp, 521);
});

test("beating your own baseline raises XP, falling short lowers it a little, and both are capped", () => {
  assert.equal(scorePost(post, 3, 100).breakdown.xp, 782); // x1.5, the cap
  assert.equal(scorePost(post, 3, 300).breakdown.xp, 469); // x0.9, the floor
  assert.equal(scorePost(post, 3, 165).breakdown.xp, 521); // exactly on baseline
});

test("a tiny baseline cannot be gamed: the baseline floor applies", () => {
  const withZero = scorePost(post, 3, 0);
  const withFloor = scorePost(post, 3, FORMULA.growth.baselineFloor);
  assert.equal(withZero.breakdown.xp, withFloor.breakdown.xp);
});

test("owner quality rating scales the result", () => {
  assert.equal(scorePost(post, 1, null).breakdown.xp, Math.round(521 * 0.4));
  assert.equal(scorePost(post, 5, null).breakdown.xp, Math.round(521 * 1.5));
});

test("one viral outlier cannot exceed the per post maximum", () => {
  const viral = { impressions: 900_000_000, likes: 50_000_000, reposts: 10_000_000, replies: 10_000_000, bookmarks: 10_000_000 };
  const r = scorePost(viral, 5, 10);
  assert.ok(r.ok);
  assert.equal(r.breakdown.xp, MAX_POST_XP);
  assert.equal(MAX_POST_XP, 1800);
});

test("quality must be a whole number from 1 to 5", () => {
  for (const bad of [0, 6, 2.5, "3", null, undefined]) assert.equal(scorePost(post, bad, null).ok, false);
});

test("a very high engagement rate is flagged but still scored", () => {
  const r = scorePost({ impressions: 2000, likes: 900, reposts: 0, replies: 0, bookmarks: 0 }, 3, null);
  assert.ok(r.ok);
  assert.deepEqual(r.breakdown.flags, ["high_engagement_rate"]);
  assert.ok(r.breakdown.xp > 0);
  assert.deepEqual(scorePost(post, 3, null).breakdown.flags, []);
});

test("baseline is the median of the last five approved posts", () => {
  assert.equal(baselineOf([]), null);
  assert.equal(baselineOf([40]), 40);
  assert.equal(baselineOf([10, 30]), 20);
  assert.equal(baselineOf([100, 5, 50, 70, 20, 9999]), 50); // only the first five count: 100, 5, 50, 70, 20
});

test("typed numbers are validated", () => {
  assert.ok(parseMetrics({ impressions: "500", likes: "10", reposts: 0, replies: 0, bookmarks: 0 }).ok);
  for (const bad of [null, "x", {}, { impressions: -1, likes: 0, reposts: 0, replies: 0, bookmarks: 0 },
    { impressions: 10.5, likes: 0, reposts: 0, replies: 0, bookmarks: 0 },
    { impressions: 2e9, likes: 0, reposts: 0, replies: 0, bookmarks: 0 },
    { impressions: 10, likes: 0, reposts: 0, replies: 0 }]) {
    assert.equal(parseMetrics(bad).ok, false);
  }
  const inconsistent = parseMetrics({ impressions: 10, likes: 8, reposts: 3, replies: 0, bookmarks: 0 });
  assert.equal(inconsistent.ok, false);
  assert.equal(inconsistent.code, "metrics_inconsistent");
});
