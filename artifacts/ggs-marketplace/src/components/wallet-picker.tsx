import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Wallet } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { registerWalletPicker, type WalletOption, type WalletRequest } from '@/lib/wallet-provider';

/** Asks which wallet to use. Mounted once; deposits and withdrawals open it through chooseWallet(). */
export function WalletPicker() {
  const { t } = useTranslation();
  const [request, setRequest] = useState<WalletRequest | null>(null);
  const settled = useRef(false);

  useEffect(() => registerWalletPicker((next) => { settled.current = false; setRequest(next); }), []);

  const pick = (wallet: WalletOption) => {
    if (!request || settled.current) return;
    settled.current = true;
    request.resolve(wallet);
    setRequest(null);
  };
  const cancel = () => {
    if (!request || settled.current) return;
    settled.current = true;
    request.reject(new Error(t('wallet.cancelled', 'Wallet choice cancelled. Choose a wallet to continue.')));
    setRequest(null);
  };

  return (
    <Dialog open={request !== null} onOpenChange={(open) => { if (!open) cancel(); }}>
      <DialogContent className="max-w-sm" data-testid="dialog-wallet-picker" onOpenAutoFocus={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{t('wallet.title', 'Choose a wallet')}</DialogTitle>
          <DialogDescription>{t('wallet.help', 'Pick the wallet that holds the CELO for this deposit. GG never sees your keys.')}</DialogDescription>
        </DialogHeader>
        <ul className="mt-2 space-y-2">
          {request?.wallets.map((wallet) => (
            <li key={wallet.id}>
              <button type="button" onClick={() => pick(wallet)} data-cursor="hover" data-testid={`button-wallet-${wallet.id}`}
                className="flex w-full items-center gap-3 rounded-xl border border-border bg-background px-3 py-3 text-left text-sm font-medium transition-colors hover:border-primary hover:bg-secondary/50">
                {wallet.icon ? <img src={wallet.icon} alt="" width={28} height={28} className="h-7 w-7 rounded-md" /> : <span className="grid h-7 w-7 place-items-center rounded-md bg-secondary"><Wallet size={16} aria-hidden="true" /></span>}
                <span>{wallet.name}</span>
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
