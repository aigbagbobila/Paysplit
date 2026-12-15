'use client';

import { useCallback } from 'react';
import { useAuthState } from '@/components/providers';

export function useDownload() {
  const { getToken } = useAuthState();
  const baseUrl = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001').replace(/\/+$/, '');

  return useCallback(
    async (path: string, filename: string) => {
      const token = await getToken();
      const response = await fetch(`${baseUrl}${path}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!response.ok) {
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
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    },
    [baseUrl, getToken],
  );
}
