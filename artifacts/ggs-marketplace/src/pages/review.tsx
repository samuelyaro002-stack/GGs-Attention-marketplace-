import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, ExternalLink, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useGGAuth } from '@/components/auth';
import { apiMessage } from '@/lib/profiles';
import { useCampaignReview, useProofImage, useReviewDecision, useReviewQueue, type ReviewItem } from '@/lib/reviews';

const box = 'rounded-[1.2rem] border border-border bg-card';
const input = 'w-full rounded-xl border border-border bg-background px-3 py-2 text-sm';

function Shot({ id, label }: { id: number; label: string }) {
  const { url, failed } = useProofImage(id);
  if (failed) return <p className="flex h-40 items-center justify-center rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">Screenshot could not be loaded.</p>;
  if (!url) return <div className="h-40 animate-pulse rounded-xl bg-muted" aria-label="Loading screenshot" />;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="block" title="Open full size">
      <img src={url} alt={label} className="max-h-72 w-full rounded-xl border border-border object-contain bg-background" />
    </a>
  );
}

function ReviewCard({ item, role, canDecide, maxXp, userId }: { item: ReviewItem; role: 'owner' | 'admin-dispute'; canDecide: boolean; maxXp: number; userId?: string }) {
  const { t } = useTranslation();
  const decide = useReviewDecision(userId);
  const [xp, setXp] = useState(String(item.xp > 0 ? item.xp : 100));
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const disputed = item.reviewStatus === 'disputed';
  const mayAct = canDecide && !item.lockedByAdmin && (role === 'owner' ? !disputed : disputed);
  const statusText = {
    submitted: t('review.waiting', 'Waiting for a decision'),
    checked: t('review.waiting', 'Waiting for a decision'),
    approved: `${t('review.approved', 'Approved')} · ${item.xp} XP`,
    rejected: t('review.rejected', 'Not approved'),
    disputed: t('review.disputed', 'Creator disputed this, an admin decides'),
  }[item.reviewStatus];
  const flagText: Record<string, string> = {
    image_used_elsewhere: t('review.flagReused', 'This screenshot was also used in another campaign. Look closely.'),
    no_analytics: t('review.flagNoAnalytics', 'No analytics screenshot, so the views are not shown.'),
  };
  const act = async (decision: 'approve' | 'reject') => {
    setError('');
    try {
      await decide.mutateAsync({ submissionId: item.id, decision, xp: decision === 'approve' ? Number(xp) : undefined, note: note.trim() || undefined });
      setNote('');
    } catch (e) { setError(apiMessage(e, t('profiles.tryAgain', 'Something went wrong. Try again.'))); }
  };
  const post = item.proofs.find((p) => p.kind === 'post');
  const analytics = item.proofs.find((p) => p.kind === 'analytics');
  return (
    <article className={`${box} p-5`} data-testid={`review-card-${item.id}`}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">@{item.handle}</p>
          <a href={item.link} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-xs text-primary underline">{item.link.replace('https://x.com/', '')} <ExternalLink size={12} aria-hidden="true" /></a>
          {item.walletAddress && <p className="mt-1 font-mono text-[11px] text-muted-foreground">{item.walletAddress.slice(0, 8)}…{item.walletAddress.slice(-6)}</p>}
        </div>
        <span className="rounded-full bg-secondary/50 px-3 py-1 text-xs font-medium">{statusText}</span>
      </header>
      {item.flags.length > 0 && <ul className="mt-3 space-y-1">{item.flags.map((flag) => <li key={flag} className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-300"><AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />{flagText[flag] ?? flag}</li>)}</ul>}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {post && <div><p className="mb-1 text-xs font-medium">{t('review.postShot', 'Post')}</p><Shot id={post.id} label="Post screenshot" /></div>}
        {analytics && <div><p className="mb-1 text-xs font-medium">{t('review.analyticsShot', 'Analytics')}</p><Shot id={analytics.id} label="Analytics screenshot" /></div>}
      </div>
      {item.disputeNote && <p className="mt-4 rounded-xl bg-secondary/40 p-3 text-sm"><span className="font-medium">{t('review.creatorSays', 'Creator says:')}</span> {item.disputeNote}</p>}
      {item.reviewNote && <p className="mt-3 text-sm text-muted-foreground"><span className="font-medium text-foreground">{t('review.note', 'Note:')}</span> {item.reviewNote}</p>}
      {item.lockedByAdmin && <p className="mt-3 text-xs text-muted-foreground">{t('review.locked', 'An admin settled this one, so it cannot be changed.')}</p>}
      {mayAct && (
        <div className="mt-4 grid gap-3 border-t border-border pt-4 sm:grid-cols-[140px_1fr]">
          <label className="text-xs font-medium">{t('review.xp', 'XP to give')}
            <input className={`${input} mt-1`} type="number" min={1} max={maxXp} step={1} value={xp} onChange={(e) => setXp(e.target.value)} data-testid={`input-xp-${item.id}`} />
          </label>
          <label className="text-xs font-medium">{t('review.reason', 'Note (needed to reject)')}
            <input className={`${input} mt-1`} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder={t('review.reasonPlaceholder', 'For example: the post is not about the campaign')} data-testid={`input-note-${item.id}`} />
          </label>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button type="button" size="sm" disabled={decide.isPending} onClick={() => void act('approve')} data-testid={`button-approve-${item.id}`}><Check size={14} aria-hidden="true" /> {t('review.approve', 'Approve')}</Button>
            <Button type="button" size="sm" variant="outline" disabled={decide.isPending} onClick={() => void act('reject')} data-testid={`button-reject-${item.id}`}><X size={14} aria-hidden="true" /> {t('review.reject', 'Reject')}</Button>
          </div>
          {error && <p role="alert" className="text-xs text-destructive sm:col-span-2">{error}</p>}
        </div>
      )}
    </article>
  );
}

function CampaignReviewPanel({ campaignId, userId }: { campaignId: number; userId?: string }) {
  const { t } = useTranslation();
  const review = useCampaignReview(campaignId);
  if (review.isLoading) return <p role="status" className="text-sm text-muted-foreground">{t('review.loading', 'Loading proofs…')}</p>;
  if (review.isError || !review.data) return <p role="alert" className="text-sm text-destructive">{apiMessage(review.error, t('review.loadFailed', 'Could not load this campaign.'))}</p>;
  const data = review.data;
  const waiting = data.submissions.filter((s) => s.reviewStatus === 'submitted' || s.reviewStatus === 'checked').length;
  return (
    <section aria-label={data.campaign.name} className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold tracking-[-.02em]">{data.campaign.name}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {data.role === 'owner' ? t('review.ownerIntro', 'You launched this campaign, so you decide which proofs earn XP. Each creator is paid their share of the pool by XP.') : t('review.adminIntro', 'These proofs were disputed by their creators. Your decision is final.')}
        </p>
        {data.role === 'owner' && <p className="mt-1 text-xs text-muted-foreground">{t('review.xpHelp', 'Give XP for how well the post did its job: reach, quality and fit with your brief (1 to {{max}}). An automatic score will replace this later.', { max: data.maxXp })}</p>}
        {!data.canDecide && <p className="mt-2 rounded-xl bg-secondary/40 p-3 text-sm">{t('review.closed', 'Reviews are closed for this campaign because payouts have started or it has ended.')}</p>}
        {data.role === 'owner' && waiting > 0 && <p className="mt-2 text-sm font-medium">{t('review.waitingCount', '{{count}} waiting for you', { count: waiting })}</p>}
      </div>
      {data.submissions.length === 0
        ? <p className={`${box} p-6 text-sm text-muted-foreground`}>{data.role === 'owner' ? t('review.none', 'No proofs yet. They appear here as creators send them.') : t('review.noneDisputed', 'Nothing is in dispute.')}</p>
        : data.submissions.map((item) => <ReviewCard key={item.id} item={item} role={data.role} canDecide={data.canDecide} maxXp={data.maxXp} userId={userId} />)}
    </section>
  );
}

export default function ReviewPage() {
  const { t } = useTranslation();
  const { user, isLoaded, isSignedIn } = useGGAuth();
  const queue = useReviewQueue(user?.id);
  const fromUrl = Number(new URLSearchParams(window.location.search).get('campaign')) || 0;
  const [selected, setSelected] = useState(fromUrl);
  const entries = useMemo(() => {
    const owned = (queue.data?.campaigns ?? []).map((c) => ({ id: c.id, name: c.name, hint: c.waiting ? t('review.waitingCount', '{{count}} waiting for you', { count: c.waiting }) : t('review.upToDate', 'Up to date'), mine: true }));
    const disputes = (queue.data?.disputes ?? []).filter((d) => !owned.some((o) => o.id === d.id)).map((d) => ({ id: d.id, name: d.name, hint: t('review.disputeCount', '{{count}} in dispute', { count: d.disputed }), mine: false }));
    return [...owned, ...disputes];
  }, [queue.data, t]);
  useEffect(() => { if (!selected && entries[0]) setSelected(entries[0].id); }, [entries, selected]);

  if (!isLoaded || queue.isLoading) return <p role="status">{t('auth.accountLoading')}</p>;
  if (!isSignedIn) return <div className={`${box} p-6`}><p className="text-sm">{t('review.signIn', 'Sign in to review proofs for your campaigns.')}</p></div>;
  return (
    <div>
      <p className="font-mono text-[11px] uppercase tracking-[.18em] text-primary">{t('review.eyebrow', 'Review proofs')}</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-[-.04em]">{t('review.title', 'Decide who earned XP')}</h1>
      {entries.length === 0 ? (
        <div className={`${box} mt-6 p-6`} data-testid="review-empty">
          <p className="text-sm">{t('review.noCampaigns', 'You have not launched a campaign yet, so there is nothing to review.')}</p>
          <Button asChild className="mt-4"><Link href="/launch">{t('review.launch', 'Launch a campaign')}</Link></Button>
        </div>
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-[280px_1fr]">
          <nav aria-label={t('review.campaigns', 'Campaigns')} className="space-y-2">
            {entries.map((entry) => (
              <button key={entry.id} type="button" onClick={() => setSelected(entry.id)} aria-current={selected === entry.id} className={`${box} w-full p-4 text-left transition-colors ${selected === entry.id ? 'border-primary' : 'hover:border-foreground/40'}`} data-testid={`review-campaign-${entry.id}`}>
                <span className="block truncate text-sm font-semibold">{entry.name}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{entry.hint}</span>
              </button>
            ))}
          </nav>
          {selected > 0 && <CampaignReviewPanel key={selected} campaignId={selected} userId={user?.id} />}
        </div>
      )}
    </div>
  );
}
