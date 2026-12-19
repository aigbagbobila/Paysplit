'use client';

import { useCallback } from 'react';
import { useAuthState } from '@/components/providers';
import { getApiBaseUrl } from '@/lib/api';

export function useDownload() {
  const { getToken } = useAuthState();

  return useCallback(
    async (path: string, filename: string) => {
      const token = await getToken();
      const url = `${getApiBaseUrl()}${path}`;
      let response: Response;
      try {
        response = await fetch(url, {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
      } catch (error) {
        console.error('Download request failed', { url, error });
        throw new Error(
          `Network error: could not reach ${url} (${error instanceof Error ? error.message : 'Failed to fetch'})`,
        );
      }
      if (!response.ok) {
        console.error('Download request failed', { url, status: response.status });
        let message = `Download failed (${String(response.status)})`;
        try {
          const body = (await response.json()) as { message?: string; code?: string };
          if (body.message) message = body.message;
        } catch {
          // keep generic message for non-JSON errors
        }
        throw new Error(message);
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
    },
    [getToken],
  );
}
