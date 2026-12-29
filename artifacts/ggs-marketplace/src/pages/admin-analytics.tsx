import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { useTranslation } from 'react-i18next';
import { Download, RefreshCw, ShieldAlert } from 'lucide-react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { getGetCurrentUserQueryKey, useGetCurrentUser } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { useGGAuth } from '@/components/auth';
import { apiMessage } from '@/lib/profiles';
import { analyticsCsv, useAdminAnalytics, type AdminAnalytics, type Labelled } from '@/lib/analytics';

const box = 'rounded-[1.2rem] border border-border bg-card';
const RANGES = [7, 30, 90];
const COLOR_A = 'hsl(var(--primary))';
const COLOR_B = 'hsl(var(--chart-2))';
const fmt = (n: number) => new Intl.NumberFormat().format(n);
const shortDay = (day: string) => day.slice(5);

function Stat({ label, value, hint, testId }: { label: string; value: string; hint?: string; testId: string }) {
  return (
    <div className={`${box} p-4`} data-testid={testId}>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-3xl font-semibold tracking-[-.04em]">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

type Series = { key: string; label: string; color: string };
function Trend({ title, data, series, kind, empty }: { title: string; data: Array<Record<string, number | string>>; series: Series[]; kind: 'area' | 'bar'; empty: string }) {
  const hasData = data.some((point) => series.some((s) => Number(point[s.key]) > 0));
  const common = { data, margin: { top: 8, right: 8, bottom: 0, left: -18 } };
  // Recharts only reads direct children, so these are a plain list and not wrapped in a fragment.
  const axes = [
    <CartesianGrid key="grid" strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />,
    <XAxis key="x" dataKey="day" tickFormatter={shortDay} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" interval="preserveStartEnd" minTickGap={24} />,
    <YAxis key="y" allowDecimals={false} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" width={44} />,
    <Tooltip key="tip" contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 12, fontSize: 12 }} />,
    ...(series.length > 1 ? [<Legend key="legend" wrapperStyle={{ fontSize: 12 }} />] : []),
  ];
  return (
    <section className={`${box} p-4`} aria-label={title}>
      <h2 className="text-sm font-semibold">{title}</h2>
      <div className="mt-3 h-56">
        {!hasData ? (
          <p className="flex h-full items-center justify-center text-center text-xs text-muted-foreground">{empty}</p>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            {kind === 'area' ? (
              <AreaChart {...common}>{axes}{series.map((s) => <Area key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} fill={s.color} fillOpacity={0.18} strokeWidth={2} />)}</AreaChart>
            ) : (
              <BarChart {...common}>{axes}{series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} />)}</BarChart>
            )}
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}

function Funnel({ title, steps }: { title: string; steps: Array<{ step: string; count: number }> }) {
  const top = Math.max(1, steps[0]?.count ?? 1);
  return (
    <section className={`${box} p-4`} aria-label={title}>
      <h2 className="text-sm font-semibold">{title}</h2>
      <ol className="mt-3 space-y-3">
        {steps.map((s, i) => (
          <li key={s.step}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span>{s.step}</span>
              <span className="font-mono text-xs text-muted-foreground">{fmt(s.count)}{i > 0 && steps[i - 1].count > 0 ? ` · ${Math.round((s.count / steps[i - 1].count) * 100)}% of the step before` : ''}</span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-primary" style={{ width: `${Math.min(100, (s.count / top) * 100)}%` }} /></div>
          </li>
        ))}
      </ol>
    </section>
  );
}

const METHOD_NAMES: Record<string, string> = { twitter: 'X (Twitter)', email: 'Email', google: 'Google', wallet: 'Wallet', unknown: 'Not recorded' };
function languageName(code: string): string {
  if (code === 'unknown') return 'Not recorded';
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code.toUpperCase(); } catch { return code.toUpperCase(); }
}
const STAGE_NAMES: Record<string, string> = { draft: 'Draft', funded: 'Funded', claiming: 'Paying out', closed: 'Paid out and closed', submitted: 'Waiting', checked: 'Waiting', approved: 'Approved', rejected: 'Rejected', disputed: 'Disputed' };

function Breakdown({ title, rows, none, names }: { title: string; rows: Labelled[]; none: string; names?: (label: string) => string }) {
  const total = rows.reduce((a, r) => a + r.count, 0);
  return (
    <section className={`${box} p-4`} aria-label={title}>
      <h2 className="text-sm font-semibold">{title}</h2>
      {rows.length === 0 ? <p className="mt-3 text-xs text-muted-foreground">{none}</p> : (
        <ul className="mt-3 space-y-2">
          {rows.map((r) => (
            <li key={r.label} className="flex items-center justify-between gap-3 text-sm">
              <span>{names ? names(r.label) : r.label}</span>
              <span className="font-mono text-xs text-muted-foreground">{fmt(r.count)} · {total ? Math.round((r.count / total) * 100) : 0}%</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Gate({ title, body, signIn }: { title: string; body: string; signIn?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className={`${box} mx-auto max-w-lg p-8 text-center`} data-testid="status-gate">
      <ShieldAlert className="mx-auto text-primary" aria-hidden="true" />
      <h1 className="mt-4 text-2xl font-semibold tracking-[-.04em]">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{body}</p>
      {signIn && <Button asChild className="mr-3 mt-5"><Link href="/sign-in">{t('auth.signInFirst')}</Link></Button>}
      <Button asChild className="mt-5" variant="outline"><Link href="/">{t('adminDetail.back', 'Back')}</Link></Button>
    </div>
  );
}

export function AnalyticsDashboard({ data, onRefresh, refreshing }: { data: AdminAnalytics; onRefresh: () => void; refreshing: boolean }) {
  const { t } = useTranslation();
  const since = data.users.trackingStartedAt ? new Date(data.users.trackingStartedAt).toLocaleDateString() : null;
  const download = () => {
    const url = URL.createObjectURL(new Blob([analyticsCsv(data)], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url; link.download = `gg-analytics-${data.generatedAt.slice(0, 10)}.csv`; link.click();
    URL.revokeObjectURL(url);
  };
  const testNote = data.network === 'sepolia' ? t('analytics.testCelo', 'test CELO on Celo Sepolia, not real money') : t('analytics.realCelo', 'CELO on Celo mainnet');
  const usersSeries = useMemo(() => data.users.series as unknown as Array<Record<string, number | string>>, [data]);
  return (
    <div className="space-y-6">
      <div className={`${box} p-4 text-sm text-muted-foreground`} data-testid="note-tracking">
        {since
          ? t('analytics.trackingNote', 'Sign-ins are counted from {{date}}, when tracking began. An account that signed in earlier appears once it signs in again, or if it has a profile, campaign or proof. Privy\'s dashboard holds the full list of accounts.', { date: since })
          : t('analytics.trackingNone', 'No sign-ins have been recorded yet. Counts below come from profiles, campaigns and proofs, and sign-ins are recorded from now on.')}
      </div>

      <section aria-label={t('analytics.usersTitle', 'Users')}>
        <h2 className="mb-3 text-lg font-semibold tracking-[-.02em]">{t('analytics.usersTitle', 'Users')}</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat testId="stat-known" label={t('analytics.known', 'Known users')} value={fmt(data.users.known)} hint={t('analytics.knownHint', 'Signed in or took part')} />
          <Stat testId="stat-dau" label={t('analytics.dau', 'Active today')} value={fmt(data.users.dailyActive)} />
          <Stat testId="stat-wau" label={t('analytics.wau', 'Active in 7 days')} value={fmt(data.users.weeklyActive)} />
          <Stat testId="stat-mau" label={t('analytics.mau', 'Active in 30 days')} value={fmt(data.users.monthlyActive)} />
          <Stat testId="stat-new" label={t('analytics.newUsers', 'New in {{days}} days', { days: data.days })} value={fmt(data.users.newInRange)} />
        </div>
        <div className="mt-3 grid gap-3 lg:grid-cols-[2fr_1fr_1fr]">
          <Trend title={t('analytics.usersTrend', 'New and active users per day')} data={usersSeries} kind="area" empty={t('analytics.noUsers', 'No sign-ins in this period yet.')}
            series={[{ key: 'activeUsers', label: t('analytics.active', 'Active'), color: COLOR_A }, { key: 'newUsers', label: t('analytics.newLabel', 'New'), color: COLOR_B }]} />
          <Breakdown title={t('analytics.byMethod', 'How people sign in')} rows={data.users.byMethod} names={(l) => METHOD_NAMES[l] ?? l} none={t('analytics.none', 'Nothing yet.')} />
          <Breakdown title={t('analytics.byLanguage', 'Language')} rows={data.users.byLanguage} names={languageName} none={t('analytics.none', 'Nothing yet.')} />
        </div>
      </section>

      <section aria-label={t('analytics.dailyTitle', 'Daily G$')}>
        <h2 className="mb-3 text-lg font-semibold tracking-[-.02em]">{t('analytics.dailyTitle', 'Daily G$ claims through GG')}</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat testId="stat-claims-total" label={t('analytics.claimsTotal', 'Claims in total')} value={fmt(data.dailyG.total)} hint={`${data.dailyG.totalAmount} G$`} />
          <Stat testId="stat-claims-24h" label={t('analytics.claims24', 'Last 24 hours')} value={fmt(data.dailyG.last24h)} />
          <Stat testId="stat-claims-7d" label={t('analytics.claims7', 'Last 7 days')} value={fmt(data.dailyG.last7d)} />
          <Stat testId="stat-claim-wallets" label={t('analytics.claimWallets', 'Different wallets')} value={fmt(data.dailyG.uniqueWallets)} />
          <Stat testId="stat-claim-repeat" label={t('analytics.claimRepeat', 'Came back to claim')} value={fmt(data.dailyG.repeatWallets)} hint={t('analytics.claimRepeatHint', 'Wallets that claimed on 2 or more days')} />
        </div>
        <div className="mt-3">
          <Trend title={t('analytics.claimsTrend', 'Claims per day')} data={data.dailyG.series as unknown as Array<Record<string, number | string>>} kind="bar" empty={t('analytics.noClaims', 'No claims through GG in this period yet.')}
            series={[{ key: 'claims', label: t('analytics.claimsLabel', 'Claims'), color: COLOR_A }, { key: 'wallets', label: t('analytics.walletsLabel', 'Wallets'), color: COLOR_B }]} />
          <p className="mt-2 text-xs text-muted-foreground">{t('analytics.claimsNote', 'Only claims made on GG\'s Daily G$ page are counted. Each one is checked on Celo mainnet before it is saved. GoodDollar\'s total across every app is shown on the Daily G$ page.')}</p>
        </div>
      </section>

      <section aria-label={t('analytics.marketTitle', 'Marketplace')}>
        <h2 className="mb-3 text-lg font-semibold tracking-[-.02em]">{t('analytics.marketTitle', 'Marketplace')}</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat testId="stat-creators" label={t('analytics.creators', 'Creator profiles')} value={fmt(data.profiles.creators)} />
          <Stat testId="stat-projects" label={t('analytics.projects', 'Project profiles')} value={fmt(data.profiles.projects)} hint={data.profiles.projectsPending > 0 ? t('analytics.pendingHint', '{{count}} waiting for your approval', { count: data.profiles.projectsPending }) : t('analytics.approvedHint', '{{count}} approved', { count: data.profiles.projectsApproved })} />
          <Stat testId="stat-campaigns" label={t('analytics.campaigns', 'Campaigns launched')} value={fmt(data.campaigns.launched)} hint={t('analytics.fundedHint', '{{count}} funded', { count: data.campaigns.funded })} />
          <Stat testId="stat-proofs" label={t('analytics.proofs', 'Proofs sent')} value={fmt(data.proofs.total)} hint={t('analytics.proofCreators', 'from {{count}} creators', { count: data.proofs.creators })} />
          <Stat testId="stat-deposited" label={t('analytics.deposited', 'Total deposited')} value={`${data.campaigns.totalDeposited} CELO`} hint={testNote} />
        </div>
        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <Trend title={t('analytics.proofTrend', 'Proofs sent per day')} data={data.proofs.series as unknown as Array<Record<string, number | string>>} kind="bar" empty={t('analytics.noProofs', 'No proofs in this period yet.')} series={[{ key: 'submissions', label: t('analytics.proofsLabel', 'Proofs'), color: COLOR_A }]} />
          <Trend title={t('analytics.campaignTrend', 'Campaigns launched per day')} data={data.campaigns.series as unknown as Array<Record<string, number | string>>} kind="bar" empty={t('analytics.noCampaigns', 'No campaigns in this period yet.')} series={[{ key: 'launched', label: t('analytics.launchedLabel', 'Launched'), color: COLOR_B }]} />
        </div>
        <div className="mt-3 grid gap-3 lg:grid-cols-4">
          <Stat testId="stat-approved-xp" label={t('analytics.approvedXp', 'XP approved')} value={fmt(data.proofs.approvedXp)} hint={t('analytics.approvedCreators', '{{count}} creators earned XP', { count: data.proofs.approvedCreators })} />
          <Stat testId="stat-review-time" label={t('analytics.reviewTime', 'Average time to review')} value={data.proofs.avgHoursToReview === null ? 'None yet' : `${data.proofs.avgHoursToReview} h`} />
          <Breakdown title={t('analytics.proofStatus', 'Proofs by decision')} rows={data.proofs.byStatus} names={(l) => STAGE_NAMES[l] ?? l} none={t('analytics.none', 'Nothing yet.')} />
          <Breakdown title={t('analytics.campaignStatus', 'Campaigns by stage')} rows={data.campaigns.byStatus} names={(l) => STAGE_NAMES[l] ?? l} none={t('analytics.none', 'Nothing yet.')} />
        </div>
      </section>

      <section aria-label={t('analytics.funnelTitle', 'Where people drop off')}>
        <h2 className="mb-3 text-lg font-semibold tracking-[-.02em]">{t('analytics.funnelTitle', 'Where people drop off')}</h2>
        <div className="grid gap-3 lg:grid-cols-2">
          <Funnel title={t('analytics.funnelCreators', 'Creators')} steps={data.funnel.creators} />
          <Funnel title={t('analytics.funnelProjects', 'Projects')} steps={data.funnel.projects} />
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={download} data-testid="button-export"><Download size={14} aria-hidden="true" /> {t('analytics.export', 'Download daily numbers (CSV)')}</Button>
        <Button type="button" variant="outline" size="sm" onClick={onRefresh} disabled={refreshing} data-testid="button-refresh"><RefreshCw size={14} aria-hidden="true" /> {t('analytics.refresh', 'Refresh')}</Button>
        <span className="text-xs text-muted-foreground">{t('analytics.updated', 'Updated {{time}}', { time: new Date(data.generatedAt).toLocaleTimeString() })}</span>
      </div>
    </div>
  );
}

export default function AdminAnalyticsPage() {
  const { t } = useTranslation();
  const { user, isLoaded, isSignedIn } = useGGAuth();
  const [days, setDays] = useState(30);
  const account = useGetCurrentUser({ query: { enabled: Boolean(isSignedIn), queryKey: getGetCurrentUserQueryKey() } });
  const isAdmin = Boolean(isSignedIn && account.data?.id === user?.id && account.data?.isAdmin === true);
  const stats = useAdminAnalytics(days, isAdmin);

  if (!isLoaded || (isSignedIn && account.isLoading)) return <p role="status">{t('auth.accountLoading')}</p>;
  if (!isSignedIn) return <Gate signIn title={t('analytics.signIn', 'Sign in as the admin')} body={t('analytics.signInBody', 'The analytics page is only for the GG admin.')} />;
  if (!isAdmin) return <Gate title={t('admin.forbidden')} body={t('admin.gateBody')} />;
  return (
    <div>
      <p className="font-mono text-[11px] uppercase tracking-[.18em] text-primary">{t('analytics.eyebrow', 'Admin')}</p>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-3xl font-semibold tracking-[-.04em]">{t('analytics.title', 'Analytics')}</h1>
        <div className="flex gap-2" role="group" aria-label={t('analytics.range', 'Period')}>
          {RANGES.map((range) => (
            <Button key={range} type="button" size="sm" variant={range === days ? 'default' : 'outline'} onClick={() => setDays(range)} aria-pressed={range === days} data-testid={`button-range-${range}`}>{t('analytics.rangeDays', '{{count}} days', { count: range })}</Button>
          ))}
        </div>
      </div>
      <div className="mt-6">
        {stats.isLoading && <p role="status" className="text-sm text-muted-foreground">{t('analytics.loading', 'Loading the numbers…')}</p>}
        {stats.isError && <p role="alert" className="text-sm text-destructive">{apiMessage(stats.error, t('analytics.failed', 'Could not load the numbers. Try again.'))}</p>}
        {stats.data && <AnalyticsDashboard data={stats.data} onRefresh={() => void stats.refetch()} refreshing={stats.isFetching} />}
      </div>
    </div>
  );
}
