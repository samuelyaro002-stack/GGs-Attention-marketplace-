import { useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, ExternalLink, ScanText, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useGGAuth } from '@/components/auth';
import { apiMessage } from '@/lib/profiles';
import { useCampaignReview, useProofImage, useReviewDecision, useReviewQueue, useScorePreview, type ReviewItem } from '@/lib/reviews';
import type { PostMetrics } from '@/lib/proofs';
import { readProofNumbers, type ReadResult } from '@/lib/ocr';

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

const METRICS: Array<{ key: keyof PostMetrics; label: string; fallback: string }> = [
  { key: 'impressions', label: 'review.metricViews', fallback: 'Views' },
  { key: 'likes', label: 'review.metricLikes', fallback: 'Likes' },
  { key: 'reposts', label: 'review.metricReposts', fallback: 'Reposts' },
  { key: 'replies', label: 'review.metricReplies', fallback: 'Replies' },
  { key: 'bookmarks', label: 'review.metricBookmarks', fallback: 'Bookmarks' },
];
const QUALITY = [
  { value: 1, label: 'review.q1', fallback: 'Off brief' },
  { value: 2, label: 'review.q2', fallback: 'Weak fit' },
  { value: 3, label: 'review.q3', fallback: 'Good' },
  { value: 4, label: 'review.q4', fallback: 'Strong' },
  { value: 5, label: 'review.q5', fallback: 'Excellent' },
];
const asCount = (value: string) => (/^\d{1,10}$/.test(value.trim()) ? Number(value.trim()) : null);

function useDebounced<T>(value: T, ms = 350): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => { const id = window.setTimeout(() => setSettled(value), ms); return () => window.clearTimeout(id); }, [value, ms]);
  return settled;
}

function ReviewCard({ item, role, canDecide, userId }: { item: ReviewItem; role: 'owner' | 'admin-dispute'; canDecide: boolean; userId?: string }) {
  const { t } = useTranslation();
  const decide = useReviewDecision(userId);
  const [nums, setNums] = useState<Record<keyof PostMetrics, string>>(() => ({
    impressions: String(item.metrics.impressions), likes: String(item.metrics.likes), reposts: String(item.metrics.reposts),
    replies: String(item.metrics.replies), bookmarks: String(item.metrics.bookmarks),
  }));
  const [quality, setQuality] = useState(item.quality ?? 3);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const disputed = item.reviewStatus === 'disputed';
  const mayAct = canDecide && !item.lockedByAdmin && (role === 'owner' ? !disputed : disputed);
  const decided = item.reviewStatus === 'approved' || item.reviewStatus === 'rejected';
  /** Once a post is decided the form folds away and a result panel takes its place, until the reviewer asks to change it. */
  const showForm = mayAct && (!decided || editing);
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
  const counts = METRICS.map((m) => asCount(nums[m.key]));
  const metrics = counts.some((n) => n === null) ? null : (Object.fromEntries(METRICS.map((m, i) => [m.key, counts[i] as number])) as PostMetrics);
  const settledMetrics = useDebounced(metrics);
  const readable = item.proofs.find((p) => p.kind === 'analytics') ?? item.proofs.find((p) => p.kind === 'post');
  const [reader, setReader] = useState<{ state: 'idle' | 'working' | 'done' | 'error'; percent: number; loading: boolean; result?: ReadResult }>({ state: 'idle', percent: 0, loading: true });
  const runReader = async () => {
    if (!readable) return;
    setReader({ state: 'working', percent: 0, loading: true });
    try {
      const result = await readProofNumbers(readable.id, (st) => setReader((r) => (r.state === 'working' ? { ...r, percent: st.percent, loading: st.status === 'loading' } : r)));
      setReader({ state: 'done', percent: 100, loading: false, result });
    } catch { setReader({ state: 'error', percent: 0, loading: false }); }
  };
  const readValues = METRICS.flatMap((m) => { const v = reader.result?.metrics[m.key]; return v === undefined ? [] : [{ ...m, read: v, typed: item.metrics[m.key] }]; });
  const differs = (a: number, b: number) => Math.abs(a - b) > Math.max(2, Math.round(b * 0.05));
  const applyReadNumbers = () => setNums((current) => ({ ...current, ...Object.fromEntries(readValues.map((v) => [v.key, String(v.read)])) }));
  const preview = useScorePreview(item.id, settledMetrics, quality, showForm);
  const changed = METRICS.filter((m) => nums[m.key] !== String(item.metrics[m.key]));
  const act = async (decision: 'approve' | 'reject') => {
    setError('');
    if (decision === 'approve' && !metrics) { setError(t('review.needNumbers', 'Fill in all five numbers.')); return; }
    try {
      await decide.mutateAsync({ submissionId: item.id, decision, metrics: decision === 'approve' ? (metrics ?? undefined) : undefined, quality: decision === 'approve' ? quality : undefined, note: note.trim() || undefined });
      setNote('');
      setEditing(false);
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
        <span className={`rounded-full px-3 py-1 text-xs font-medium ${item.reviewStatus === 'approved' ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300' : item.reviewStatus === 'rejected' ? 'bg-destructive/10 text-destructive' : 'bg-secondary/50'}`}>{statusText}</span>
      </header>
      {item.flags.length > 0 && <ul className="mt-3 space-y-1">{item.flags.map((flag) => <li key={flag} className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-300"><AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />{flagText[flag] ?? flag}</li>)}</ul>}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {post && <div><p className="mb-1 text-xs font-medium">{t('review.postShot', 'Post')}</p><Shot id={post.id} label="Post screenshot" /></div>}
        {analytics && <div><p className="mb-1 text-xs font-medium">{t('review.analyticsShot', 'Analytics')}</p><Shot id={analytics.id} label="Analytics screenshot" /></div>}
      </div>
      {item.disputeNote && <p className="mt-4 rounded-xl bg-secondary/40 p-3 text-sm"><span className="font-medium">{t('review.creatorSays', 'Creator says:')}</span> {item.disputeNote}</p>}
      {item.reviewNote && <p className="mt-3 text-sm text-muted-foreground"><span className="font-medium text-foreground">{t('review.note', 'Note:')}</span> {item.reviewNote}</p>}
      {item.lockedByAdmin && <p className="mt-3 text-xs text-muted-foreground">{t('review.locked', 'An admin settled this one, so it cannot be changed.')}</p>}
      {mayAct && decided && !editing && (
        <div role="status" className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${item.reviewStatus === 'approved' ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-destructive/30 bg-destructive/5'}`} data-testid={`review-result-${item.id}`}>
          <div className="flex items-start gap-2 text-sm">
            {item.reviewStatus === 'approved' ? <Check size={18} className="mt-0.5 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden="true" /> : <X size={18} className="mt-0.5 shrink-0 text-destructive" aria-hidden="true" />}
            <div>
              <p className="font-semibold">{item.reviewStatus === 'approved' ? t('review.doneApproved', 'Approved. {{xp}} XP saved.', { xp: item.xp }) : t('review.doneRejected', 'Rejected. The creator can see your reason.')}</p>
              <p className="text-xs text-muted-foreground">{item.reviewStatus === 'approved' ? t('review.doneApprovedHint', 'This counts toward the payout. You can change it until payouts start.') : t('review.doneRejectedHint', 'They can dispute it once. You can change it until payouts start.')}</p>
            </div>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)} data-testid={`button-change-${item.id}`}>{t('review.change', 'Change decision')}</Button>
        </div>
      )}
      {showForm && (
        <div className="mt-4 grid gap-4 border-t border-border pt-4">
          <fieldset>
            <legend className="text-xs font-medium">{t('review.numbers', 'Numbers on the screenshot')}</legend>
            <p className="mt-0.5 text-xs text-muted-foreground">{t('review.numbersHint', 'The creator typed these. Check them against the screenshot and correct any that are wrong.')}</p>
            <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-5">
              {METRICS.map((m) => (
                <label key={m.key} className="text-xs font-medium">{t(m.label, m.fallback)}
                  <input className={`${input} mt-1 font-mono`} inputMode="numeric" value={nums[m.key]} onChange={(e) => setNums({ ...nums, [m.key]: e.target.value.replace(/[^0-9]/g, '') })} data-testid={`input-metric-${m.key}-${item.id}`} />
                </label>
              ))}
            </div>
            {readable && (
              <div className="mt-3 rounded-xl border border-dashed border-border p-3" data-testid={`ocr-panel-${item.id}`}>
                <div className="flex flex-wrap items-center gap-3">
                  <Button type="button" size="sm" variant="outline" disabled={reader.state === 'working'} onClick={() => void runReader()} data-testid={`button-read-${item.id}`}>
                    <ScanText size={14} aria-hidden="true" /> {reader.state === 'working' ? (reader.loading ? t('review.readerLoading', 'Loading the reader…') : t('review.readerReading', 'Reading… {{percent}}%', { percent: reader.percent })) : t('review.readButton', 'Read numbers from the screenshot')}
                  </Button>
                  <p className="text-xs text-muted-foreground">{t('review.readHint', 'Free, and it runs in your browser. The screenshot is not sent anywhere. The first use downloads about 7 MB.')}</p>
                </div>
                {reader.state === 'error' && <p role="alert" className="mt-2 text-xs text-destructive">{t('review.readFailed', 'Could not read this screenshot. Enter the numbers by hand.')}</p>}
                {reader.state === 'done' && readValues.length === 0 && <p className="mt-2 text-xs text-muted-foreground">{t('review.readNone', 'No labelled numbers found. This works best on the analytics screenshot. Enter the numbers by hand.')}</p>}
                {reader.state === 'done' && readValues.length > 0 && (
                  <div className="mt-3" aria-live="polite">
                    <table className="w-full text-xs">
                      <thead><tr className="text-left text-muted-foreground"><th className="py-1 font-medium">{t('review.readCol', 'Number')}</th><th className="py-1 font-medium">{t('review.readRead', 'Read')}</th><th className="py-1 font-medium">{t('review.readTyped', 'Creator typed')}</th><th /></tr></thead>
                      <tbody>
                        {readValues.map((v) => (
                          <tr key={v.key} className="border-t border-border">
                            <td className="py-1">{t(v.label, v.fallback)}</td>
                            <td className="py-1 font-mono">{v.read.toLocaleString()}</td>
                            <td className="py-1 font-mono">{v.typed.toLocaleString()}</td>
                            <td className="py-1 text-right">{differs(v.read, v.typed) ? <span className="text-amber-700 dark:text-amber-300">{t('review.readDiffers', 'Differs')}</span> : <span className="text-muted-foreground">{t('review.readMatches', 'Matches')}</span>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      <Button type="button" size="sm" variant="outline" onClick={applyReadNumbers} data-testid={`button-use-read-${item.id}`}>{t('review.useRead', 'Use the numbers it read')}</Button>
                      <p className="text-xs text-muted-foreground">{t('review.readWarn', 'Automatic reading can be wrong. Compare with the image before you approve.')}</p>
                    </div>
                  </div>
                )}
              </div>
            )}
            {changed.length > 0 && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{t('review.edited', 'You changed {{count}} of the creator numbers.', { count: changed.length })}</p>}
          </fieldset>
          <fieldset>
            <legend className="text-xs font-medium">{t('review.quality', 'How well did the post match your brief?')}</legend>
            <div className="mt-2 flex flex-wrap gap-2" role="radiogroup">
              {QUALITY.map((q) => (
                <button key={q.value} type="button" role="radio" aria-checked={quality === q.value} onClick={() => setQuality(q.value)} className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${quality === q.value ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background hover:border-foreground/40'}`} data-testid={`button-quality-${q.value}-${item.id}`}>{q.value} · {t(q.label, q.fallback)}</button>
              ))}
            </div>
          </fieldset>
          <div className="rounded-xl bg-secondary/40 p-3 text-sm" aria-live="polite" data-testid={`xp-preview-${item.id}`}>
            {!metrics ? <span className="text-muted-foreground">{t('review.previewWaiting', 'Fill in the numbers to see the score.')}</span>
              : preview.isError ? <span className="text-destructive">{apiMessage(preview.error, t('review.previewFailed', 'Could not work out the score.'))}</span>
              : !preview.data ? <span className="text-muted-foreground">{t('review.previewLoading', 'Working out the score…')}</span>
              : (
                <>
                  <p className="font-semibold">{t('review.previewXp', 'This post earns {{xp}} XP', { xp: preview.data.xp })}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t('review.previewLine', 'Reach {{reach}} + engagement {{eng}}, growth ×{{growth}}, quality ×{{quality}}.', { reach: preview.data.reachPoints, eng: preview.data.engagementPoints, growth: preview.data.growthMultiplier, quality: preview.data.qualityMultiplier })}
                    {' '}{preview.data.baseline === null ? t('review.noBaseline', 'No earlier approved posts from this creator, so growth is neutral.') : t('review.baseline', "Their recent average engagement score is {{b}}.", { b: Math.round(preview.data.baseline) })}
                  </p>
                  {preview.data.flags.includes('high_engagement_rate') && <p className="mt-1 flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-300"><AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />{t('review.flagRate', 'Unusually many likes and reposts for the views. Check the screenshot closely.')}</p>}
                </>
              )}
          </div>
          <label className="text-xs font-medium">{t('review.reason', 'Note (needed to reject)')}
            <input className={`${input} mt-1`} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder={t('review.reasonPlaceholder', 'For example: the post is not about the campaign')} data-testid={`input-note-${item.id}`} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={decide.isPending || !preview.data} onClick={() => void act('approve')} data-testid={`button-approve-${item.id}`}><Check size={14} aria-hidden="true" /> {t('review.approve', 'Approve')}</Button>
            <Button type="button" size="sm" variant="outline" disabled={decide.isPending} onClick={() => void act('reject')} data-testid={`button-reject-${item.id}`}><X size={14} aria-hidden="true" /> {t('review.reject', 'Reject')}</Button>
          </div>
          {editing && <Button type="button" size="sm" variant="ghost" disabled={decide.isPending} onClick={() => { setEditing(false); setError(''); }} data-testid={`button-cancel-change-${item.id}`}>{t('review.cancelChange', 'Keep the current decision')}</Button>}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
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
        {data.role === 'owner' && <p className="mt-1 text-xs text-muted-foreground">{t('review.holdHelp', 'Payouts unlock a few days after your latest approval. Approve everything you intend to before then, because paying out closes reviews.')}</p>}
        {data.role === 'owner' && <p className="mt-1 text-xs text-muted-foreground">{t('review.xpHelp', 'XP is worked out for you from the post numbers, the creator growth and your 1 to 5 rating. One post can earn at most {{max}} XP.', { max: data.maxXp })}</p>}
        {!data.canDecide && <p className="mt-2 rounded-xl bg-secondary/40 p-3 text-sm">{t('review.closed', 'Reviews are closed for this campaign because payouts have started or it has ended.')}</p>}
        {data.role === 'owner' && waiting > 0 && <p className="mt-2 text-sm font-medium">{t('review.waitingCount', '{{count}} waiting for you', { count: waiting })}</p>}
      </div>
      {data.submissions.length === 0
        ? <p className={`${box} p-6 text-sm text-muted-foreground`}>{data.role === 'owner' ? t('review.none', 'No proofs yet. They appear here as creators send them.') : t('review.noneDisputed', 'Nothing is in dispute.')}</p>
        : data.submissions.map((item) => <ReviewCard key={item.id} item={item} role={data.role} canDecide={data.canDecide} userId={userId} />)}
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
