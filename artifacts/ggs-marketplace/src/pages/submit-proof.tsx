import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'wouter';
import { useTranslation } from 'react-i18next';
import { ArrowRight, ImagePlus } from 'lucide-react';
import { useListCampaigns } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { useGGAuth } from '@/components/auth';
import { apiMessage, useMyProfiles } from '@/lib/profiles';
import { requestWalletAddress } from '@/lib/wallet-provider';
import { useDisputeSubmission } from '@/lib/reviews';
import { compressScreenshot, useMyProofSubmissions, useSubmitProof, useUploadProof, type PostMetrics } from '@/lib/proofs';

const field = 'mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm';
const METRIC_FIELDS: Array<{ key: keyof PostMetrics; label: string; fallback: string }> = [
  { key: 'impressions', label: 'proof.metricViews', fallback: 'Views' },
  { key: 'likes', label: 'proof.metricLikes', fallback: 'Likes' },
  { key: 'reposts', label: 'proof.metricReposts', fallback: 'Reposts' },
  { key: 'replies', label: 'proof.metricReplies', fallback: 'Replies' },
  { key: 'bookmarks', label: 'proof.metricBookmarks', fallback: 'Bookmarks' },
];
const emptyNumbers = { impressions: '', likes: '', reposts: '', replies: '', bookmarks: '' };
const toCount = (value: string) => (/^\d{1,10}$/.test(value.trim()) ? Number(value.trim()) : null);

function ScreenshotPicker({ label, hint, file, onChange, testId }: { label: string; hint: string; file: File | null; onChange: (file: File | null) => void; testId: string }) {
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!file) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <div>
      <p className="text-sm font-medium">{label}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      <label className="mt-2 flex min-h-28 cursor-pointer items-center justify-center gap-3 overflow-hidden rounded-xl border border-dashed border-border bg-background p-3 text-sm text-muted-foreground hover:border-primary" data-cursor="hover">
        {preview ? <img src={preview} alt="" className="max-h-40 rounded-lg object-contain" /> : <span className="flex items-center gap-2"><ImagePlus size={18} aria-hidden="true" />{label}</span>}
        <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" data-testid={testId} onChange={(e) => onChange(e.target.files?.[0] ?? null)} />
      </label>
    </div>
  );
}

export default function SubmitProof() {
  const { t } = useTranslation();
  const { user, isLoaded, isSignedIn } = useGGAuth();
  const profiles = useMyProfiles(user?.id);
  const campaigns = useListCampaigns();
  const mine = useMyProofSubmissions(user?.id);
  const upload = useUploadProof();
  const submit = useSubmitProof(user?.id);
  const dispute = useDisputeSubmission(user?.id);
  const [disputing, setDisputing] = useState<number | null>(null);
  const [disputeText, setDisputeText] = useState('');
  const [disputeError, setDisputeError] = useState('');
  const open = useMemo(() => (campaigns.data ?? []).filter((c) => c.rewardStatus === 'draft' || c.rewardStatus === 'funded'), [campaigns.data]);
  const campaignName = useMemo(() => new Map((campaigns.data ?? []).map((c) => [c.id, c.name])), [campaigns.data]);
  const [campaignId, setCampaignId] = useState(0);
  const [link, setLink] = useState('');
  const [post, setPost] = useState<File | null>(null);
  const [analytics, setAnalytics] = useState<File | null>(null);
  const [numbers, setNumbers] = useState(emptyNumbers);
  const [wallet, setWallet] = useState('');
  const [walletTouched, setWalletTouched] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [step, setStep] = useState<'idle' | 'working' | 'done'>('idle');
  const [error, setError] = useState('');
  useEffect(() => { if (!campaignId && open[0]) setCampaignId(open[0].id); }, [open, campaignId]);
  // Reuse the wallet from the creator's most recent submission, unless they have typed their own.
  useEffect(() => {
    if (walletTouched || wallet) return;
    const last = mine.data?.find((row) => row.walletAddress);
    if (last?.walletAddress) setWallet(last.walletAddress);
  }, [mine.data, wallet, walletTouched]);
  const walletValid = /^0x[a-fA-F0-9]{40}$/.test(wallet.trim());
  const useConnectedWallet = async () => {
    setError(''); setConnecting(true);
    try { const { address } = await requestWalletAddress(); setWallet(address); setWalletTouched(true); }
    catch (e) { setError(e instanceof Error ? e.message : t('creatorDetail.couldNotConnect')); }
    finally { setConnecting(false); }
  };

  if (!isLoaded) return <p role="status">{t('auth.accountLoading')}</p>;
  if (!isSignedIn) {
    return <div className="rounded-[1.2rem] border border-border bg-card p-6"><p className="text-sm">{t('proof.signIn', 'Sign in to submit proof of your post.')}</p><Button asChild className="mt-4"><Link href="/sign-in">{t('proof.signInButton', 'Sign in')} <ArrowRight size={15} /></Link></Button></div>;
  }
  if (profiles.data && !profiles.data.creator) {
    return <div className="rounded-[1.2rem] border border-border bg-card p-6" data-testid="notice-creator-required"><p className="text-sm">{t('proof.needProfile', 'Create a creator profile and link your X account first, so GG can match your post to you.')}</p><Button asChild className="mt-4"><Link href="/join">{t('proof.openProfile', 'Create my creator profile')} <ArrowRight size={15} /></Link></Button></div>;
  }

  const run = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (!campaignId) { setError(t('proof.pickCampaign', 'Choose a campaign.')); return; }
    if (!post) { setError(t('proof.needPost', 'Add a screenshot of your post.')); return; }
    if (!walletValid) { setError(t('proof.needWallet', 'Add the wallet address where you want to be paid. It starts with 0x and has 42 characters.')); return; }
    const counts = METRIC_FIELDS.map((f) => toCount(numbers[f.key]));
    if (counts.some((n) => n === null)) { setError(t('proof.needNumbers', 'Fill in all five numbers from your post. Use 0 where there are none.')); return; }
    const metrics = Object.fromEntries(METRIC_FIELDS.map((f, i) => [f.key, counts[i] as number])) as PostMetrics;
    if (metrics.likes + metrics.reposts + metrics.replies + metrics.bookmarks > metrics.impressions) {
      setError(t('proof.numbersAdd', 'Likes, reposts, replies and bookmarks add up to more than the views. Check them against your screenshot.')); return;
    }
    setStep('working');
    try {
      const postImage = await compressScreenshot(post);
      const postProof = await upload.mutateAsync({ campaignId, kind: 'post', image: postImage });
      const analyticsProof = analytics ? await upload.mutateAsync({ campaignId, kind: 'analytics', image: await compressScreenshot(analytics) }) : null;
      await submit.mutateAsync({ campaignId, link: link.trim(), walletAddress: wallet.trim(), postProofId: postProof.id, analyticsProofId: analyticsProof?.id, metrics });
      setStep('done'); setPost(null); setAnalytics(null); setLink(''); setNumbers(emptyNumbers);
    } catch (e) {
      setStep('idle');
      setError(apiMessage(e, e instanceof Error ? e.message : t('profiles.tryAgain', 'Something went wrong. Try again.')));
    }
  };
  const statusText: Record<string, string> = {
    submitted: t('proof.statusSubmitted', 'Waiting for the campaign owner'),
    checked: t('proof.statusChecked', 'Checked, waiting for the owner'),
    approved: t('proof.statusApproved', 'Approved'),
    rejected: t('proof.statusRejected', 'Not approved'),
    disputed: t('proof.statusDisputed', 'In dispute, an admin will decide'),
  };
  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_360px]" data-testid="panel-submit-proof">
      <section className="rounded-[1.4rem] border border-border bg-card p-6 sm:p-8">
        <p className="font-mono text-[11px] uppercase tracking-[.18em] text-primary">{t('proof.eyebrow', 'Upload proof')}</p>
        <h2 className="mt-2 text-2xl font-semibold tracking-[-.03em]">{t('proof.title', 'Show us your post')}</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{t('proof.intro', "Paste your post's link and upload a screenshot. The campaign owner reviews it, and your XP is added once it is approved.")}</p>
        {step === 'done' && <p role="status" className="mt-5 rounded-xl bg-secondary/40 p-4 text-sm" data-testid="notice-proof-sent">{t('proof.sent', 'Sent. The campaign owner will review your proof.')}</p>}
        {open.length === 0 && !campaigns.isLoading ? <p className="mt-6 text-sm text-muted-foreground">{t('proof.noCampaigns', 'No campaign is open for submissions right now.')}</p> : (
          <form className="mt-6 space-y-5" onSubmit={(e) => void run(e)} data-testid="form-proof">
            <label className="block text-sm font-medium">{t('creator.campaign')}
              <select className={field} value={campaignId} onChange={(e) => setCampaignId(Number(e.target.value))}>
                {open.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select></label>
            <label className="block text-sm font-medium">{t('proof.link', 'Link to your post on X')}
              <input className={field} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://x.com/yourname/status/123456789" inputMode="url" required /></label>
            <div>
              <label className="block text-sm font-medium" htmlFor="proof-wallet">{t('proof.wallet', 'Your payout wallet')}</label>
              <p className="mt-0.5 text-xs text-muted-foreground">{t('proof.walletHint', 'Rewards are paid in CELO to this address on the Celo network. Double-check it, because a payment to a wrong address cannot be undone.')}</p>
              <div className="mt-1 flex gap-2">
                <input id="proof-wallet" className={`${field} mt-0 font-mono`} value={wallet} onChange={(e) => { setWallet(e.target.value); setWalletTouched(true); }} placeholder="0x…" spellCheck={false} autoComplete="off" required data-testid="input-proof-wallet" />
                <Button type="button" variant="outline" size="sm" className="shrink-0 self-stretch" disabled={connecting} onClick={() => void useConnectedWallet()} data-testid="button-proof-connect-wallet">{connecting ? t('proof.connecting', 'Connecting…') : t('proof.useWallet', 'Use my wallet')}</Button>
              </div>
              {wallet && !walletValid && <p className="mt-1 text-xs text-destructive">{t('proof.walletInvalid', 'That does not look like a wallet address yet.')}</p>}
            </div>
            <fieldset>
              <legend className="text-sm font-medium">{t('proof.numbersTitle', 'Numbers from your post')}</legend>
              <p className="mt-0.5 text-xs text-muted-foreground">{t('proof.numbersHint', 'Copy them from the post and its analytics. The campaign owner checks them against your screenshot, and can correct them.')}</p>
              <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-5">
                {METRIC_FIELDS.map((f) => (
                  <label key={f.key} className="text-xs font-medium">{t(f.label, f.fallback)}
                    <input className={`${field} font-mono`} inputMode="numeric" pattern="[0-9]*" value={numbers[f.key]} onChange={(e) => setNumbers({ ...numbers, [f.key]: e.target.value.replace(/[^0-9]/g, '') })} placeholder="0" required data-testid={`input-metric-${f.key}`} />
                  </label>
                ))}
              </div>
            </fieldset>
            <ScreenshotPicker label={t('proof.postShot', 'Screenshot of your post')} hint={t('proof.postHint', 'Show the whole post with its views and likes.')} file={post} onChange={setPost} testId="input-proof-post" />
            <ScreenshotPicker label={t('proof.analyticsShot', 'Screenshot of post analytics (optional)')} hint={t('proof.analyticsHint', 'Open the post, tap View post analytics, and capture the numbers.')} file={analytics} onChange={setAnalytics} testId="input-proof-analytics" />
            <Button type="submit" disabled={step === 'working'} data-testid="button-submit-proof">{step === 'working' ? t('proof.sending', 'Uploading…') : t('proof.send', 'Send proof')} <ArrowRight size={15} /></Button>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          </form>
        )}
      </section>
      <aside className="space-y-6" aria-label={t('proof.sideTitle', 'Your submissions and how XP works')}>
      <section className="rounded-[1.4rem] border border-border bg-card p-6" aria-labelledby="my-proofs">
        <h3 id="my-proofs" className="font-semibold">{t('proof.mine', 'Your submissions')}</h3>
        {mine.data?.length === 0 && <p className="mt-3 text-sm text-muted-foreground">{t('proof.none', 'Nothing sent yet.')}</p>}
        <ul className="mt-3 space-y-3">
          {mine.data?.map((row) => (
            <li key={row.id} className="text-sm">
              <span className="block truncate text-xs font-medium">{campaignName.get(row.campaignId) ?? `#${row.campaignId}`}</span>
              <a className="block truncate underline" href={row.link} target="_blank" rel="noreferrer noopener">{row.link.replace('https://x.com/', '')}</a>
              <span className="text-xs text-muted-foreground">{statusText[row.reviewStatus] ?? row.reviewStatus}{row.reviewStatus === 'approved' ? ` · ${row.xp} XP` : ''}</span>
              {row.reviewStatus === 'rejected' && row.reviewNote && <span className="mt-1 block text-xs">{t('proof.ownerSaid', 'Owner said:')} {row.reviewNote}</span>}
              {row.canDispute && disputing !== row.id && <button type="button" className="mt-1 block text-xs text-primary underline" onClick={() => { setDisputing(row.id); setDisputeText(''); setDisputeError(''); }} data-testid={`button-dispute-${row.id}`}>{t('proof.dispute', 'Dispute this')}</button>}
              {disputing === row.id && (
                <span className="mt-2 block space-y-2">
                  <textarea className={`${field} text-xs`} rows={3} maxLength={500} value={disputeText} onChange={(e) => setDisputeText(e.target.value)} placeholder={t('proof.disputePlaceholder', 'Why should this be approved?')} data-testid={`input-dispute-${row.id}`} />
                  <span className="flex gap-2">
                    <Button type="button" size="sm" disabled={dispute.isPending} onClick={async () => { setDisputeError(''); try { await dispute.mutateAsync({ submissionId: row.id, note: disputeText }); setDisputing(null); } catch (e) { setDisputeError(apiMessage(e, t('profiles.tryAgain', 'Something went wrong. Try again.'))); } }}>{t('proof.sendDispute', 'Send to admin')}</Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setDisputing(null)}>{t('proof.cancel', 'Cancel')}</Button>
                  </span>
                  {disputeError && <span role="alert" className="block text-xs text-destructive">{disputeError}</span>}
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>
      <details className="rounded-[1.4rem] border border-border bg-card p-6 text-sm" data-testid="xp-explainer">
        <summary className="cursor-pointer font-semibold" data-cursor="hover">{t('proof.xpTitle', 'How your XP is scored')}</summary>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-muted-foreground">
          <li>{t('proof.xpReach', 'Reach: more views earn more points, with diminishing returns.')}</li>
          <li>{t('proof.xpEngage', 'Engagement: reposts and replies count three times a like, bookmarks twice.')}</li>
          <li>{t('proof.xpGrowth', 'Growth: beating your own recent average raises your score by up to 50%. Falling short lowers it by at most 10%.')}</li>
          <li>{t('proof.xpQuality', 'Quality: the campaign owner rates how well the post matched their brief, from 1 to 5.')}</li>
          <li>{t('proof.xpCap', 'One post can earn at most 1,800 XP, so a single viral post cannot take the whole pool.')}</li>
          <li>{t('proof.xpShare', 'Your payout is your share of all approved XP in the campaign.')}</li>
          <li>{t('proof.xpHold', 'Payouts open after a short hold of a few days, counted from the latest approval in the campaign. It gives time to catch a mistake or a fake before CELO moves.')}</li>
        </ul>
      </details>
      </aside>
    </div>
  );
}
