import assert from "node:assert/strict";
import test from "node:test";
import { selectedCeloNetworkId, selectedCeloChainId } from "./celo-reward-verification.ts";

const saved = process.env.CELO_REWARD_POOL_NETWORK;
function withNetwork(value, run) {
  if (value === undefined) delete process.env.CELO_REWARD_POOL_NETWORK;
  else process.env.CELO_REWARD_POOL_NETWORK = value;
  try { return run(); } finally {
    if (saved === undefined) delete process.env.CELO_REWARD_POOL_NETWORK;
    else process.env.CELO_REWARD_POOL_NETWORK = saved;
  }
}

test("network defaults to sepolia when unset or blank", () => {
  assert.equal(withNetwork(undefined, selectedCeloNetworkId), "sepolia");
  assert.equal(withNetwork("", selectedCeloNetworkId), "sepolia");
  assert.equal(withNetwork("   ", selectedCeloNetworkId), "sepolia");
});

test("network ignores stray whitespace, line breaks and capitals", () => {
  assert.equal(withNetwork("sepolia\n", selectedCeloNetworkId), "sepolia");
  assert.equal(withNetwork(" Sepolia ", selectedCeloNetworkId), "sepolia");
  assert.equal(withNetwork("MAINNET", selectedCeloNetworkId), "mainnet");
  assert.equal(typeof withNetwork("sepolia\n", selectedCeloChainId), "number");
});

test("an unknown network is still rejected with a 503", () => {
  assert.throws(
    () => withNetwork("alfajores", selectedCeloNetworkId),
    (error) => error.status === 503 && /must be sepolia or mainnet/.test(error.message),
  );
});
