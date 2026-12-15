import { useState } from 'react';
import { Link } from 'wouter';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useGGAuth } from '@/components/auth';
import { apiMessage, useAdminProjects, useMyProfiles, useProjectDecision } from '@/lib/profiles';

const tabs = ['pending', 'approved', 'rejected'] as const;

export default function AdminProjectsPage() {
  const { t } = useTranslation();
  const { user, isLoaded, isSignedIn } = useGGAuth();
  const me = useMyProfiles(user?.id);
  const [status, setStatus] = useState<(typeof tabs)[number]>('pending');
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [error, setError] = useState('');
  const isAdmin = Boolean(me.data?.isAdmin);
  const list = useAdminProjects(status, isAdmin);
  const decide = useProjectDecision();
  if (!isLoaded || me.isLoading) return <p role="status">{t('auth.accountLoading')}</p>;
  if (!isSignedIn || !isAdmin) {
    return (
      <div className="mx-auto max-w-2xl py-8" role="alert">
        <h1 className="text-3xl font-semibold tracking-[-.04em]">{t('admin.forbidden')}</h1>
        <p className="mt-3 text-sm text-muted-foreground">{t('admin.gateBody')}</p>
      </div>
    );
  }
  const act = async (id: number, decision: 'approve' | 'reject') => {
    setError('');
    try { await decide.mutateAsync({ id, decision, note: notes[id] }); }
    catch (e) { setError(apiMessage(e, t('profiles.tryAgain', 'Something went wrong. Try again.'))); }
  };
  return (
    <div className="mx-auto max-w-5xl py-5" data-testid="page-admin-projects">
      <p className="font-mono text-xs uppercase tracking-widest text-primary">{t('profiles.adminEyebrow', 'Admin / Projects')}</p>
      <h1 className="mt-4 text-4xl font-medium tracking-[-.05em]">{t('profiles.adminTitle', 'Project approvals')}</h1>
      <p className="mt-3 text-sm text-muted-foreground">{t('profiles.adminIntro', "Check that the X account and website belong to the project before you approve. Approved projects can launch campaigns.")} <Link href="/admin/payouts" className="underline">{t('profiles.adminPayouts', 'Payouts')}</Link></p>
      <div className="mt-6 flex gap-2" role="tablist">
        {tabs.map((tab) => (
          <Button key={tab} type="button" role="tab" aria-selected={status === tab} variant={status === tab ? 'default' : 'outline'} size="sm" onClick={() => setStatus(tab)}>
            {t(`profiles.tab_${tab}`, tab[0].toUpperCase() + tab.slice(1))}
          </Button>
        ))}
      </div>
      {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
      {list.isLoading && <p className="mt-6 text-sm" role="status">{t('admin.loading')}</p>}
      {list.isError && <p className="mt-6 text-sm text-destructive" role="alert">{t('admin.listError')}</p>}
      {list.data?.length === 0 && <p className="mt-6 text-sm text-muted-foreground">{t('profiles.adminEmpty', 'Nothing here.')}</p>}
      <ul className="mt-6 space-y-4">
        {list.data?.map((project) => (
          <li key={project.id} className="rounded-[1.2rem] border border-border bg-card p-5" data-testid={`project-${project.id}`}>
            <p className="text-lg font-semibold">{project.displayName}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              <a className="underline" href={`https://x.com/${project.xHandle}`} target="_blank" rel="noreferrer noopener">@{project.xHandle}</a>
              {' · '}
              <a className="underline" href={project.website ?? '#'} target="_blank" rel="noreferrer noopener">{project.website}</a>
            </p>
            {project.status === 'pending' && (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <input aria-label={t('profiles.note', 'Note to the project (optional)')} placeholder={t('profiles.note', 'Note to the project (optional)')} className="min-w-[14rem] flex-1 rounded-xl border border-border bg-background px-3 py-2 text-sm" maxLength={500} value={notes[project.id] ?? ''} onChange={(e) => setNotes({ ...notes, [project.id]: e.target.value })} />
                <Button size="sm" onClick={() => void act(project.id, 'approve')} disabled={decide.isPending}>{t('profiles.approve', 'Approve')}</Button>
                <Button size="sm" variant="outline" onClick={() => void act(project.id, 'reject')} disabled={decide.isPending}>{t('profiles.reject', 'Reject')}</Button>
              </div>
            )}
            {project.reviewNote && <p className="mt-3 text-xs text-muted-foreground">{project.reviewNote}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
