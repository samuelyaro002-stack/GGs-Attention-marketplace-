import { useSyncExternalStore } from 'react';
import { getAddress, isAddress, type Address } from 'viem';

/**
 * Wallet choice for deposits and withdrawals.
 *
 * Browsers can hold several wallets at once, and whichever one wrote `window.ethereum` last wins. That is how a deposit
 * could jump straight to Binance Wallet. Wallets that follow EIP-6963 announce themselves, so GG lists every one it finds
 * and asks which to use. The choice is kept for the browser session and can be changed.
 */
export type Eip1193Provider = {
  request: (args: { method: string; params?: unknown[] | object }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
};
export type WalletOption = { id: string; name: string; icon: string | null; provider: Eip1193Provider };
export type WalletRequest = { wallets: WalletOption[]; resolve: (wallet: WalletOption) => void; reject: (error: Error) => void };

const STORE_KEY = 'gg.wallet';
const found = new Map<string, WalletOption>();
const listeners = new Set<() => void>();
let started = false;
let announced = false;
let choiceId: string | null = null;
let pending: Promise<WalletOption> | null = null;
let picker: ((request: WalletRequest) => void) | null = null;
let version = 0;

const changed = () => { version += 1; listeners.forEach((listener) => listener()); };
const globalWindow = (): (Window & { ethereum?: unknown }) | null => (typeof window === 'undefined' ? null : (window as Window & { ethereum?: unknown }));

function readStored(): string | null { try { return sessionStorage.getItem(STORE_KEY); } catch { return null; } }
function writeStored(value: string | null) { try { if (value) sessionStorage.setItem(STORE_KEY, value); else sessionStorage.removeItem(STORE_KEY); } catch { /* storage may be blocked */ } }

/** Wallet icons arrive as data URIs. Only image data is ever used. */
function safeIcon(icon: unknown): string | null {
  return typeof icon === 'string' && /^data:image\/(png|jpe?g|webp|gif|svg\+xml);/i.test(icon) && icon.length < 200_000 ? icon : null;
}

function startDiscovery() {
  const w = globalWindow();
  if (!w || started) return;
  started = true;
  w.addEventListener('eip6963:announceProvider', (event) => {
    const detail = (event as CustomEvent).detail as { info?: { uuid?: unknown; rdns?: unknown; name?: unknown; icon?: unknown }; provider?: Eip1193Provider } | undefined;
    const info = detail?.info;
    if (!info || typeof info.name !== 'string' || typeof info.uuid !== 'string' || typeof detail?.provider?.request !== 'function') return;
    const id = typeof info.rdns === 'string' && info.rdns ? info.rdns : info.uuid;
    found.set(id, { id, name: info.name.slice(0, 40), icon: safeIcon(info.icon), provider: detail.provider });
    changed();
  });
  w.dispatchEvent(new Event('eip6963:requestProvider'));
}

function guessName(provider: Eip1193Provider & Record<string, unknown>): string {
  if (provider.isRabby) return 'Rabby';
  if (provider.isCoinbaseWallet) return 'Coinbase Wallet';
  if (provider.isTrust || provider.isTrustWallet) return 'Trust Wallet';
  if (provider.isBraveWallet) return 'Brave Wallet';
  if (provider.isMetaMask) return 'MetaMask';
  return 'Browser wallet';
}

/** Wallets too old to announce themselves still appear, through window.ethereum. */
function legacyWallets(): WalletOption[] {
  const eth = globalWindow()?.ethereum as (Eip1193Provider & { providers?: Eip1193Provider[] }) | undefined;
  if (!eth || typeof eth.request !== 'function') return [];
  const known = new Set([...found.values()].map((wallet) => wallet.provider));
  const list = Array.isArray(eth.providers) && eth.providers.length ? eth.providers : [eth];
  return list.filter((provider) => !known.has(provider)).map((provider, index) => ({
    id: `legacy-${index}`, name: guessName(provider as Eip1193Provider & Record<string, unknown>), icon: null, provider,
  }));
}

export function listWallets(): WalletOption[] {
  startDiscovery();
  return [...found.values(), ...legacyWallets()].sort((a, b) => a.name.localeCompare(b.name));
}

const currentChoiceId = () => choiceId ?? (choiceId = readStored());

/** The wallet chosen this session, if it is still installed. */
export function chosenWallet(): WalletOption | null {
  const id = currentChoiceId();
  return id ? listWallets().find((wallet) => wallet.id === id) ?? null : null;
}

export function forgetWallet() { choiceId = null; writeStored(null); changed(); }

function remember(wallet: WalletOption) { choiceId = wallet.id; writeStored(wallet.id); changed(); }

/** The wallet picker component registers here so any code can ask the person to choose. */
export function registerWalletPicker(open: (request: WalletRequest) => void): () => void {
  picker = open;
  return () => { if (picker === open) picker = null; };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Returns the wallet to use. The first time in a session it asks, even with one wallet installed, so a deposit never
 * jumps to a wallet the person did not pick. Pass `forcePrompt` to ask again.
 */
export async function chooseWallet(options: { forcePrompt?: boolean } = {}): Promise<WalletOption> {
  if (pending) return pending;
  startDiscovery();
  if (!announced) { announced = true; await wait(120); } // wallets answer the discovery request right away; give them a moment
  const wallets = listWallets();
  if (wallets.length === 0) {
    throw new Error('No wallet found. Install a wallet such as MetaMask, or open GG inside your wallet app\u2019s browser.');
  }
  if (!options.forcePrompt) {
    const kept = chosenWallet();
    if (kept) return kept;
  }
  if (!picker) return wallets[0];
  const open = picker;
  pending = new Promise<WalletOption>((resolve, reject) => {
    open({
      wallets,
      resolve: (wallet) => { remember(wallet); resolve(wallet); },
      reject,
    });
  }).finally(() => { pending = null; });
  return pending;
}

/** Asks which wallet to use, then asks that wallet for an account. */
export async function requestWalletAddress(): Promise<{ address: Address; wallet: WalletOption }> {
  const wallet = await chooseWallet();
  const accounts = await wallet.provider.request({ method: 'eth_requestAccounts' });
  const first = Array.isArray(accounts) ? accounts[0] : undefined;
  if (typeof first !== 'string' || !isAddress(first)) throw new Error('No wallet account was selected.');
  return { address: getAddress(first), wallet };
}

/** Name of the wallet chosen this session, for the "Change wallet" line. Null when none. */
export function useChosenWalletName(): string | null {
  useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => version, () => 0);
  return chosenWallet()?.name ?? null;
}

/** Test hook: forget discovery state. */
export function resetWalletStateForTests() {
  found.clear(); started = false; announced = false; choiceId = null; pending = null; picker = null; version = 0; listeners.clear();
}
