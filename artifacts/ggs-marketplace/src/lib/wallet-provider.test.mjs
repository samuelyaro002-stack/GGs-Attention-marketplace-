import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { getAddress } from 'viem';

// A browser stand-in: events for wallet announcements, and session storage.
const store = new Map();
globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
globalThis.window = Object.assign(new EventTarget(), {});
const wallets = [];
window.addEventListener('eip6963:requestProvider', () => {
  for (const w of wallets) window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: w }));
});
const wallet = (name, rdns, accounts = ['0x52908400098527886e0f7030069857d2e4169ee7']) => ({
  info: { uuid: `${rdns}-uuid`, rdns, name, icon: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
  provider: { request: async ({ method }) => (method === 'eth_requestAccounts' ? accounts : null), name },
});

const mod = await import('./wallet-provider.ts');
beforeEach(() => { store.clear(); wallets.length = 0; delete window.ethereum; mod.resetWalletStateForTests(); });

test('wallets that announce themselves are all listed, and the picker decides which is used', async () => {
  wallets.push(wallet('MetaMask', 'io.metamask'), wallet('Binance Wallet', 'com.binance.w3w'));
  let asked = 0;
  mod.registerWalletPicker((request) => { asked += 1; assert.deepEqual(request.wallets.map((w) => w.name), ['Binance Wallet', 'MetaMask']); request.resolve(request.wallets.find((w) => w.name === 'MetaMask')); });
  const chosen = await mod.chooseWallet();
  assert.equal(chosen.name, 'MetaMask'); assert.equal(asked, 1);
  assert.equal(store.get('gg.wallet'), 'io.metamask');
  assert.equal((await mod.chooseWallet()).name, 'MetaMask'); assert.equal(asked, 1, 'remembered for the session');
  assert.equal(mod.chosenWallet().name, 'MetaMask');
  assert.equal((await mod.chooseWallet({ forcePrompt: true })).name, 'MetaMask'); assert.equal(asked, 2, 'asks again on request');
});

test('even a single wallet is confirmed once, so a deposit never jumps to an unchosen wallet', async () => {
  wallets.push(wallet('Binance Wallet', 'com.binance.w3w'));
  let asked = 0;
  mod.registerWalletPicker((request) => { asked += 1; request.resolve(request.wallets[0]); });
  await mod.chooseWallet(); await mod.chooseWallet();
  assert.equal(asked, 1);
});

test('cancelling the picker stops the deposit with a clear message', async () => {
  wallets.push(wallet('MetaMask', 'io.metamask'));
  mod.registerWalletPicker((request) => request.reject(new Error('Wallet choice cancelled.')));
  await assert.rejects(mod.chooseWallet(), /cancelled/);
  assert.equal(mod.chosenWallet(), null);
  wallets.length = 0;
  mod.registerWalletPicker((request) => request.resolve(request.wallets[0]));
});

test('with no wallet installed the person is told what to do', async () => {
  await assert.rejects(mod.chooseWallet(), /No wallet found/);
});

test('an older wallet that only sets window.ethereum still appears, and several of them are told apart', async () => {
  const a = { request: async () => ['0x52908400098527886e0f7030069857d2e4169ee7'], isMetaMask: true };
  const b = { request: async () => [], isCoinbaseWallet: true };
  window.ethereum = { ...a, providers: [a, b] };
  assert.deepEqual(mod.listWallets().map((w) => w.name), ['Coinbase Wallet', 'MetaMask']);
  mod.resetWalletStateForTests(); delete window.ethereum;
  window.ethereum = { request: async () => [] };
  assert.deepEqual(mod.listWallets().map((w) => w.name), ['Browser wallet']);
});

test('a wallet that announces itself is not listed twice through window.ethereum', async () => {
  const w = wallet('MetaMask', 'io.metamask'); wallets.push(w); window.ethereum = w.provider;
  assert.equal(mod.listWallets().length, 1);
});

test('wallet announcements are checked: bad shapes and non-image icons are ignored or dropped', async () => {
  wallets.push({ info: { uuid: 'x', rdns: 'bad', name: 'Bad' }, provider: {} });
  wallets.push({ info: { uuid: 'y', rdns: 'evil', name: 'Evil', icon: 'https://example.com/steal.png' }, provider: { request: async () => [] } });
  const list = mod.listWallets();
  assert.deepEqual(list.map((w) => w.name), ['Evil']); assert.equal(list[0].icon, null);
});

test('requesting an address returns a checksummed address from the chosen wallet', async () => {
  wallets.push(wallet('MetaMask', 'io.metamask'));
  mod.registerWalletPicker((request) => request.resolve(request.wallets[0]));
  const { address, wallet: used } = await mod.requestWalletAddress();
  assert.equal(address, getAddress('0x52908400098527886e0f7030069857d2e4169ee7'));
  assert.match(address, /^0x[0-9a-fA-F]{40}$/); assert.notEqual(address, address.toLowerCase(), 'returned checksummed'); assert.equal(used.name, 'MetaMask');
});
