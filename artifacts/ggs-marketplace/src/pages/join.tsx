import { useState, type FormEvent } from 'react';
import { Link, Redirect } from 'wouter';
import { usePrivy } from '@privy-io/react-auth';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Check, Clock, X as XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useGGAuth } from '@/components/auth';
import { apiCode, apiMessage, useCreateCreatorProfile, useMyProfiles, useSaveProjectProfile, type ProfileView } from '@/lib/profiles';

const base = import.meta.env.BASE_URL;
const card = 'join-card relative overflow-hidden rounded-[1.4rem] border border-border bg-card p-6 shadow-sm';

function StatusPill({ profile }: { profile: ProfileView }) {
  const { t } = useTranslation();
  const map = {
    active: [Check, t('profiles.statusActive', 'Active')],
    approved: [Check, t('profiles.statusApproved', 'Approved')],
    pending: [Clock, t('profiles.statusPending', 'Waiting for approval')],
    rejected: [XIcon, t('profiles.statusRejected', 'Not approved')],
  } as const;
  const [Icon, label] = map[profile.status];
  return <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary/40 px-3 py-1 text-xs font-medium"><Icon size={13} aria-hidden="true" />{label}</span>;
}

function CreatorCard() {
  const { t } = useTranslation();
  const { user } = useGGAuth();
  const privy = usePrivy();
  const profiles = useMyProfiles(user?.id);
  const create = useCreateCreatorProfile(user?.id);
  const [error, setError] = useState('');
  const creator = profiles.data?.creator;
  const linked = privy.user?.twitter?.username;
  const run = async (action: () => Promise<unknown>) => {
    setError('');
    try { await action(); } catch (e) { setError(apiMessage(e, t('profiles.tryAgain', 'Something went wrong. Try again.'))); }
  };
  return (
    <section className={card} data-testid="card-join-creator" aria-labelledby="join-creator">
      <img src={`${base}brand/mascot-point.webp`} alt="" width="120" height="120" className="join-mascot" />
      <p className="font-mono text-[11px] uppercase tracking-[.18em] text-primary">{t('profiles.creatorEyebrow', 'For creators')}</p>
      <h2 id="join-creator" className="mt-2 text-2xl font-semibold tracking-[-.03em]">{t('profiles.creatorTitle', 'I create posts')}</h2>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">{t('profiles.creatorBody', 'Link your X account so GG can match your posts to you. GG only checks that the account is yours. It does not post, message or follow for you.')}</p>
      <div className="mt-5 space-y-3">
        {creator ? (
          <>
            <StatusPill profile={creator} />
            <p className="text-sm">{t('profiles.creatorReady', 'Signed in as')} <strong>@{creator.xHandle}</strong>. {t('profiles.walletLater', 'You will add a payout wallet when you have XP to be paid.')}</p>
            <Button asChild><Link href="/projects">{t('profiles.browse', 'Browse campaigns')} <ArrowRight size={15} /></Link></Button>
          </>
        ) : !linked ? (
          <Button type="button" onClick={() => void run(async () => privy.linkTwitter())} disabled={!privy.ready} data-testid="button-link-x">{t('profiles.linkX', 'Link my X account')} <ArrowRight size={15} /></Button>
        ) : (
          <>
            <p className="text-sm">{t('profiles.linkedAs', 'X account linked:')} <strong>@{linked}</strong></p>
            <Button type="button" onClick={() => void run(() => create.mutateAsync())} disabled={create.isPending} data-testid="button-create-creator">{create.isPending ? t('profiles.saving', 'Saving…') : t('profiles.createCreator', 'Create my creator profile')} <ArrowRight size={15} /></Button>
          </>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
    </section>
  );
}

function ProjectCard() {
  const { t } = useTranslation();
  const { user } = useGGAuth();
  const profiles = useMyProfiles(user?.id);
  const save = useSaveProjectProfile(user?.id);
  const project = profiles.data?.project;
  const [form, setForm] = useState({ displayName: '', xHandle: '', website: '' });
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const values = editing || !project ? form : { displayName: project.displayName, xHandle: `@${project.xHandle ?? ''}`, website: project.website ?? '' };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    try { await save.mutateAsync(values); setEditing(false); }
    catch (e) { setError(apiMessage(e, t('profiles.tryAgain', 'Something went wrong. Try again.'))); }
  };
  const field = 'mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-sm';
  return (
    <section className={card} data-testid="card-join-project" aria-labelledby="join-project">
      <img src={`${base}brand/mascot-laptop.webp`} alt="" width="120" height="120" className="join-mascot" />
      <p className="font-mono text-[11px] uppercase tracking-[.18em] text-primary">{t('profiles.projectEyebrow', 'For projects')}</p>
      <h2 id="join-project" className="mt-2 text-2xl font-semibold tracking-[-.03em]">{t('profiles.projectTitle', 'I run campaigns')}</h2>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">{t('profiles.projectBody', 'Tell us who you are. We approve each project by hand during the pilot. Only the person who launches a campaign can approve the proof creators submit for it.')}</p>
      {project && !editing ? (
        <div className="mt-5 space-y-3">
          <StatusPill profile={project} />
          <p className="text-sm"><strong>{project.displayName}</strong> · @{project.xHandle} · {project.website}</p>
          {project.status === 'pending' && <p className="text-sm text-muted-foreground">{t('profiles.pendingNote', 'We are checking your details. You can launch a campaign as soon as you are approved.')}</p>}
          {project.status === 'rejected' && <p className="text-sm text-destructive">{project.reviewNote || t('profiles.rejectedNote', 'This profile was not approved. Update your details and save to ask again.')}</p>}
          {project.status === 'approved' && <Button asChild><Link href="/launch">{t('profiles.launch', 'Launch a campaign')} <ArrowRight size={15} /></Link></Button>}
          <button type="button" className="block text-xs underline" onClick={() => { setForm(values); setEditing(true); }}>{t('profiles.edit', 'Edit details')}</button>
          {project.status === 'approved' && <p className="text-xs text-muted-foreground">{t('profiles.editWarning', 'Changing your details sends the profile back for approval.')}</p>}
        </div>
      ) : (
        <form className="mt-5 space-y-3" onSubmit={(e) => void submit(e)} data-testid="form-project">
          <label className="block text-sm font-medium">{t('profiles.projectName', 'Project name')}
            <input className={field} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} maxLength={80} required autoComplete="organization" /></label>
          <label className="block text-sm font-medium">{t('profiles.projectX', "Project's X handle")}
            <input className={field} value={form.xHandle} onChange={(e) => setForm({ ...form, xHandle: e.target.value })} placeholder="@yourproject" required /></label>
          <label className="block text-sm font-medium">{t('profiles.projectSite', 'Website')}
            <input className={field} value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} placeholder="https://yourproject.xyz" inputMode="url" required /></label>
          <Button type="submit" disabled={save.isPending} data-testid="button-save-project">{save.isPending ? t('profiles.saving', 'Saving…') : t('profiles.sendForApproval', 'Send for approval')} <ArrowRight size={15} /></Button>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </form>
      )}
    </section>
  );
}

export default function JoinPage() {
  const { t } = useTranslation();
  const { isLoaded, isSignedIn } = useGGAuth();
  if (!isLoaded) return <p role="status">{t('auth.accountLoading')}</p>;
  if (!isSignedIn) return <Redirect to="/sign-in" />;
  return (
    <div className="mx-auto max-w-5xl py-5" data-testid="page-join">
      <p className="font-mono text-xs uppercase tracking-widest text-primary">{t('profiles.eyebrow', 'GG / Choose how you use GG')}</p>
      <h1 className="mt-4 text-4xl font-medium tracking-[-.05em] sm:text-5xl">{t('profiles.title', 'Who are you here as?')}</h1>
      <p className="mt-4 max-w-2xl text-sm leading-7 text-muted-foreground">{t('profiles.intro', 'One account, two profiles. Pick one now, or set up both if you create and run campaigns.')}</p>
      <div className="mt-8 grid gap-5 md:grid-cols-2">
        <CreatorCard />
        <ProjectCard />
      </div>
    </div>
  );
}
