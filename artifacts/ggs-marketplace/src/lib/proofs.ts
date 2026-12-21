import { customFetch } from '@workspace/api-client-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export type UploadedProof = { id: number; kind: 'post' | 'analytics'; width: number; height: number; bytes: number };
export type ProofSubmissionRow = {
  id: number;
  campaignId: number;
  link: string;
  walletAddress: string | null;
  reviewStatus: 'submitted' | 'checked' | 'approved' | 'rejected' | 'disputed' | 'legacy';
  xp: number;
  createdAt: string;
  reviewNote?: string | null;
  disputeNote?: string | null;
  canDispute?: boolean;
  impressions?: number | null;
  likes?: number;
  reposts?: number;
  replies?: number;
  bookmarks?: number | null;
};

export type PostMetrics = { impressions: number; likes: number; reposts: number; replies: number; bookmarks: number };

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_SIDE = 1600;

/**
 * Shrinks a phone screenshot to a WebP of at most 1600 px before upload. Re-drawing it also
 * drops hidden photo metadata such as location. Falls back to the original when it is already small.
 */
export async function compressScreenshot(file: File): Promise<Blob> {
  const accepted = ['image/png', 'image/jpeg', 'image/webp'];
  if (!accepted.includes(file.type)) throw new Error('Choose a PNG, JPEG or WebP screenshot.');
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('no canvas');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.86));
    if (blob && blob.size <= MAX_BYTES) return blob;
  } catch {
    // Fall through to the original file when the browser cannot re-draw it.
  }
  if (file.size <= MAX_BYTES) return file;
  throw new Error('That screenshot is too large. Try a smaller one.');
}

export function useUploadProof() {
  return useMutation({
    mutationFn: (input: { campaignId: number; kind: 'post' | 'analytics'; image: Blob }) =>
      customFetch<UploadedProof>(`/api/campaigns/${input.campaignId}/proofs?kind=${input.kind}`, {
        method: 'POST',
        headers: { 'content-type': input.image.type || 'image/webp' },
        body: input.image,
      }),
  });
}

export function useSubmitProof(userId: string | undefined) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { campaignId: number; link: string; walletAddress: string; postProofId: number; analyticsProofId?: number; metrics: PostMetrics }) =>
      customFetch<ProofSubmissionRow>(`/api/campaigns/${input.campaignId}/proof-submissions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ link: input.link, walletAddress: input.walletAddress, postProofId: input.postProofId, analyticsProofId: input.analyticsProofId, metrics: input.metrics }),
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['gg', 'proof-submissions', userId ?? 'anon'] }),
  });
}

export function useMyProofSubmissions(userId: string | undefined) {
  return useQuery({
    queryKey: ['gg', 'proof-submissions', userId ?? 'anon'],
    queryFn: () => customFetch<ProofSubmissionRow[]>('/api/me/proof-submissions'),
    enabled: Boolean(userId),
    retry: false,
  });
}
