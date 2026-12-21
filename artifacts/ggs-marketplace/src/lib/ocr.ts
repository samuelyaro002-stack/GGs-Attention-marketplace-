import { customFetch } from '@workspace/api-client-react';
import { parseAnalyticsText, type ReadMetrics } from '@/lib/ocr-parse';

export type ReaderState = { status: 'loading' | 'reading'; percent: number };
export type ReadResult = { metrics: ReadMetrics; text: string };

/**
 * Reads the numbers on a proof screenshot inside the reviewer's browser. The reader files are served by GG
 * (public/ocr), the image is never sent anywhere, and nothing is stored. The first use downloads about 7 MB,
 * which the browser then keeps.
 */
export async function readProofNumbers(proofId: number, onState?: (state: ReaderState) => void): Promise<ReadResult> {
  onState?.({ status: 'loading', percent: 0 });
  const blob = await customFetch<Blob>(`/api/proofs/${proofId}`, { responseType: 'blob' });
  const { createWorker } = await import('tesseract.js');
  const root = new URL(`${import.meta.env.BASE_URL}ocr/`, window.location.origin).href;
  const worker = await createWorker('eng', 1, {
    workerPath: `${root}worker.min.js`,
    corePath: `${root}core`,
    langPath: `${root}lang`,
    gzip: true,
    logger: (message: { status: string; progress: number }) => {
      const percent = Math.round((message.progress ?? 0) * 100);
      onState?.({ status: message.status === 'recognizing text' ? 'reading' : 'loading', percent });
    },
  });
  try {
    const { data } = await worker.recognize(blob);
    return { metrics: parseAnalyticsText(data.text), text: data.text };
  } finally {
    await worker.terminate();
  }
}
