import assert from "node:assert/strict";
import test from "node:test";
import {
  canLaunchCampaign, extractLinkedTwitter, fetchPrivyUser, normalizeWebsite,
  normalizeXHandle, parseProjectInput, reviewRight,
} from "./profiles.ts";

test("X handles are cleaned and validated", () => {
  assert.equal(normalizeXHandle("@GG_Attention"), "GG_Attention");
  assert.equal(normalizeXHandle("https://x.com/gg_attention?s=20"), "gg_attention");
  assert.equal(normalizeXHandle("https://twitter.com/gg_attention/"), "gg_attention");
  for (const bad of ["", "a b", "toolonghandle_123456", "@@x", "https://evil.com/x", null, 5]) {
    assert.equal(normalizeXHandle(bad), null);
  }
});

test("websites must be https with a real host", () => {
  assert.equal(normalizeWebsite("ggattention.app"), "https://ggattention.app");
  assert.equal(normalizeWebsite("https://GGattention.app/about/"), "https://ggattention.app/about");
  for (const bad of ["http://insecure.app", "javascript:alert(1)", "https://user:pw@a.com", "localhost", "", null]) {
    assert.equal(normalizeWebsite(bad), null);
  }
});

test("project input needs name, X handle and website", () => {
  assert.deepEqual(parseProjectInput({ displayName: " GG ", xHandle: "@gg", website: "gg.app" }),
    { displayName: "GG", xHandle: "gg", website: "https://gg.app" });
  for (const body of [{}, { displayName: "G", xHandle: "gg", website: "gg.app" },
    { displayName: "GG", xHandle: "no way", website: "gg.app" }, { displayName: "GG", xHandle: "gg", website: "http://gg.app" }]) {
    assert.ok("error" in parseProjectInput(body));
  }
});

test("linked X account is read from Privy's user shape", () => {
  const user = { linked_accounts: [{ type: "email" }, { type: "twitter_oauth", subject: "123", username: "Joey_X" }] };
  assert.deepEqual(extractLinkedTwitter(user), { subject: "123", username: "Joey_X" });
  assert.equal(extractLinkedTwitter({ linked_accounts: [{ type: "twitter_oauth", subject: "", username: "a" }] }), null);
  assert.equal(extractLinkedTwitter({}), null);
});

test("Privy lookup sends app id and basic auth, and fails closed", async () => {
  let seen;
  const ok = async (url, init) => { seen = { url, init }; return { ok: true, status: 200, json: async () => ({ linked_accounts: [] }) }; };
  await fetchPrivyUser("did:privy:abc", "app1", "secret1", ok);
  assert.equal(seen.url, "https://api.privy.io/v1/users/did%3Aprivy%3Aabc");
  assert.equal(seen.init.headers["privy-app-id"], "app1");
  assert.equal(seen.init.headers.Authorization, `Basic ${Buffer.from("app1:secret1").toString("base64")}`);
  await assert.rejects(fetchPrivyUser("did:privy:abc", "a", "b", async () => ({ ok: false, status: 401, json: async () => ({}) })));
});

test("only approved projects or admins can launch campaigns", () => {
  assert.equal(canLaunchCampaign(false, { status: "approved" }), true);
  assert.equal(canLaunchCampaign(false, { status: "pending" }), false);
  assert.equal(canLaunchCampaign(false, { status: "rejected" }), false);
  assert.equal(canLaunchCampaign(false, null), false);
  assert.equal(canLaunchCampaign(true, null), true);
});

test("only the campaign launcher reviews proof; admins only on disputes", () => {
  assert.equal(reviewRight("did:privy:owner", "did:privy:owner", false, false), "owner");
  assert.equal(reviewRight("did:privy:owner", "did:privy:owner", true, false), "owner");
  assert.equal(reviewRight("did:privy:other", "did:privy:owner", false, false), null);
  assert.equal(reviewRight("did:privy:other", "did:privy:owner", false, true), null);
  assert.equal(reviewRight("did:privy:admin", "did:privy:owner", true, false), null);
  assert.equal(reviewRight("did:privy:admin", "did:privy:owner", true, true), "admin-dispute");
  assert.equal(reviewRight("did:privy:admin", null, true, true), "admin-dispute");
  assert.equal(reviewRight("did:privy:admin", null, true, false), null);
  assert.equal(reviewRight("did:privy:x", null, false, true), null);
});
