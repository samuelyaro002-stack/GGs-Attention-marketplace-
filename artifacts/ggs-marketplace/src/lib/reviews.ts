import { customFetch } from '@workspace/api-client-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

export type ReviewQueue = {
  isAdmin: boolean;
  campaigns: Array<{ id: number; name: string; rewardStatus: string; waiting: number; approved: number; rejected: number; disputed: number }>;
  disputes: Array<{ id: number; name: string; disputed: number }>;
};

export type ReviewItem = {
  id: number;
  handle: string;
  link: string;
  walletAddress: string | null;
  reviewStatus: 'submitted' | 'checked' | 'approved' | 'rejected' | 'disputed';
  xp: number;
  reviewNote: string | null;
  disputeNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
  lockedByAdmin: boolean;
  proofs: Array<{ id: number; kind: 'post' | 'analytics' }>;
  flags: string[];
};

export type CampaignReview = {
  campaign: { id: number; name: string; rewardStatus: string };
  role: 'owner' | 'admin-dispute';
  canDecide: boolean;
  maxXp: number;
  submissions: ReviewItem[];
};

const queueKey = (userId?: string) => ['gg', 'review-queue', userId ?? 'anon'];
const reviewKey = (campaignId: number) => ['gg', 'campaign-review', campaignId];

export function useReviewQueue(userId: string | undefined) {
  return useQuery({
    queryKey: queueKey(userId),
    queryFn: () => customFetch<ReviewQueue>('/api/me/review-queue'),
    enabled: Boolean(userId),
    retry: false,
  });
}

export function useCampaignReview(campaignId: number) {
  return useQuery({
    queryKey: reviewKey(campaignId),
    queryFn: () => customFetch<CampaignReview>(`/api/campaigns/${campaignId}/review`),
    enabled: campaignId > 0,
    retry: false,
  });
}

function useRefresh(userId?: string) {
  const client = useQueryClient();
  return () => Promise.all([
    client.invalidateQueries({ queryKey: ['gg', 'campaign-review'] }),
    client.invalidateQueries({ queryKey: queueKey(userId) }),
    client.invalidateQueries({ queryKey: ['gg', 'proof-submissions'] }),
  ]);
}

export function useReviewDecision(userId?: string) {
  const refresh = useRefresh(userId);
  return useMutation({
    mutationFn: (input: { submissionId: number; decision: 'approve' | 'reject'; xp?: number; note?: string }) =>
      customFetch(`/api/submissions/${input.submissionId}/review`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision: input.decision, xp: input.xp, note: input.note }),
      }),
    onSuccess: refresh,
  });
}

export function useDisputeSubmission(userId?: string) {
  const refresh = useRefresh(userId);
  return useMutation({
    mutationFn: (input: { submissionId: number; note: string }) =>
      customFetch(`/api/submissions/${input.submissionId}/dispute`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ note: input.note }),
      }),
    onSuccess: refresh,
  });
}

/** Screenshots sit behind sign-in, so they are fetched with the token and shown from a temporary local URL. */
export function useProofImage(proofId: number) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let revoked = false;
    let objectUrl: string | null = null;
    setUrl(null); setFailed(false);
    customFetch<Blob>(`/api/proofs/${proofId}`, { responseType: 'blob' })
      .then((blob) => { if (revoked) return; objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); })
      .catch(() => { if (!revoked) setFailed(true); });
    return () => { revoked = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [proofId]);
  return { url, failed };
}
