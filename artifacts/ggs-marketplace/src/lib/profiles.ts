import { customFetch } from '@workspace/api-client-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export type ProfileView = {
  id: number;
  kind: 'creator' | 'project';
  displayName: string;
  xHandle: string | null;
  website: string | null;
  status: 'active' | 'pending' | 'approved' | 'rejected';
  reviewNote: string | null;
  createdAt: string;
};
export type MyProfiles = { creator: ProfileView | null; project: ProfileView | null; isAdmin: boolean; demoScoring?: boolean };
export type ProjectForm = { displayName: string; xHandle: string; website: string };

const key = (userId?: string) => ['gg', 'profiles', userId ?? 'anon'] as const;

/** The error message the API sent, or a fallback. */
export function apiMessage(error: unknown, fallback: string): string {
  const data = (error as { data?: { error?: unknown; detail?: unknown } } | null)?.data;
  if (typeof data?.error !== 'string') return fallback;
  return typeof data.detail === 'string' ? `${data.error} (${data.detail})` : data.error;
}
export function apiCode(error: unknown): string | undefined {
  const data = (error as { data?: { code?: unknown } } | null)?.data;
  return typeof data?.code === 'string' ? data.code : undefined;
}

export function useMyProfiles(userId: string | undefined) {
  return useQuery({
    queryKey: key(userId),
    queryFn: () => customFetch<MyProfiles>('/api/me/profiles'),
    enabled: Boolean(userId),
    retry: false,
  });
}

export function useCreateCreatorProfile(userId: string | undefined) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => customFetch<ProfileView>('/api/me/profiles/creator', { method: 'POST' }),
    onSuccess: () => client.invalidateQueries({ queryKey: key(userId) }),
  });
}

export function useSaveProjectProfile(userId: string | undefined) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (form: ProjectForm) => customFetch<ProfileView>('/api/me/profiles/project', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(form),
    }),
    onSuccess: () => client.invalidateQueries({ queryKey: key(userId) }),
  });
}

export function useAdminProjects(status: 'pending' | 'approved' | 'rejected', enabled: boolean) {
  return useQuery({
    queryKey: ['gg', 'admin-projects', status],
    queryFn: () => customFetch<ProfileView[]>(`/api/admin/projects?status=${status}`),
    enabled,
    retry: false,
  });
}

export function useProjectDecision() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: number; decision: 'approve' | 'reject'; note?: string }) =>
      customFetch<ProfileView>(`/api/admin/projects/${input.id}/decision`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision: input.decision, note: input.note }),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['gg', 'admin-projects'] }),
  });
}

/** True when this person may launch campaigns. Unknown (still loading) counts as allowed; the server decides. */
export function canLaunch(profiles: MyProfiles | undefined): boolean {
  if (!profiles) return true;
  return profiles.isAdmin || profiles.project?.status === 'approved';
}
