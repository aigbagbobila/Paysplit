'use client';

import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Banknote,
  Bell,
  CheckCheck,
  CircleAlert,
  Settings2,
  ShieldCheck,
  Split,
  Send,
} from 'lucide-react';
import { useApi, useAuthState } from '@/components/providers';
import { useToast } from '@/components/toast';
import { PageHeader } from '@/components/page-header';
import { Badge, Button, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui';
import { relativeTime, titleCase } from '@/lib/format';

function iconForType(type: string): typeof Bell {
  if (type === 'PAY_IN_RECEIVED') return Banknote;
  if (type.startsWith('SPLIT_')) return Split;
  if (type === 'TRANSFER_FAILED') return Send;
  if (type.startsWith('KYC_')) return ShieldCheck;
  if (type === 'RULE_CHANGED') return Settings2;
  return type.endsWith('FAILED') ? CircleAlert : Bell;
}

export default function NotificationsPage() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { isSignedIn } = useAuthState();

  const feedQuery = useQuery({
    queryKey: ['notifications', 'page'],
    queryFn: () => api.listNotifications(50),
    enabled: isSignedIn,
    refetchInterval: 30_000,
  });

  const markRead = useMutation({
    mutationFn: (id: string) => api.markNotificationRead(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (error) => {
      toast({
        title: 'Could not mark as read',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'error',
      });
    },
  });

  const markAll = useMutation({
    mutationFn: () => api.markAllNotificationsRead(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      toast({ title: 'All notifications marked as read', variant: 'success' });
    },
    onError: (error) => {
      toast({
        title: 'Could not mark all as read',
        description: error instanceof Error ? error.message : 'Please try again.',
        variant: 'error',
      });
    },
  });

  if (!isSignedIn) return null;

  const feed = feedQuery.data;
  const unread = feed?.unread ?? 0;
  const items = feed?.items ?? [];

  return (
    <div>
      <PageHeader
        title="Notifications"
        crumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Notifications' }]}
        description="Salary credits, split results, payouts and verification updates."
        action={
          <>
            <Link
              href="/settings#notifications"
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2"
            >
              <Settings2 aria-hidden="true" className="h-4 w-4" /> Preferences
            </Link>
            <Button
              variant="outline"
              loading={markAll.isPending}
              disabled={unread === 0 || feedQuery.isLoading}
              onClick={() => markAll.mutate()}
            >
              <CheckCheck aria-hidden="true" className="h-4 w-4" /> Mark all as read
            </Button>
          </>
        }
      />

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Recent notifications</h2>
          <p aria-live="polite" className="text-xs text-slate-600">
            {unread > 0 ? `${String(unread)} unread` : 'All caught up'}
          </p>
        </div>

        {feedQuery.isLoading ? (
          <ul className="divide-y divide-slate-100">
            {Array.from({ length: 5 }).map((_, index) => (
              <li key={index} className="flex gap-3 px-5 py-4">
                <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-3 w-3/4" />
                </div>
              </li>
            ))}
          </ul>
        ) : feedQuery.isError ? (
          <div className="p-5">
            <ErrorState
              title="Could not load notifications"
              error={feedQuery.error}
              onRetry={() => void feedQuery.refetch()}
            />
          </div>
        ) : items.length === 0 ? (
          <div className="p-5">
            <EmptyState
              icon={<Bell aria-hidden="true" className="h-5 w-5" />}
              title="No notifications yet"
              description="When salary arrives or a split runs, updates will appear here."
            />
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {items.map((item) => {
              const Icon = iconForType(item.type);
              const isUnread = !item.readAt;
              return (
                <li
                  key={item.id}
                  className={`flex items-start gap-3 px-5 py-4 ${isUnread ? 'bg-sky-50/30' : ''}`}
                >
                  <span
                    className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
                      isUnread ? 'bg-sky-50 text-[#1C77BE]' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    <Icon aria-hidden="true" className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className={`text-sm ${isUnread ? 'font-semibold text-slate-900' : 'font-medium text-slate-700'}`}>
                        {item.title}
                      </p>
                      {isUnread ? <Badge tone="info">New</Badge> : null}
                    </div>
                    <p className="mt-0.5 break-words text-xs leading-relaxed text-slate-600">{item.body}</p>
                    <p className="mt-1.5 text-[11px] text-slate-600">
                      <span title={titleCase(item.type)}>{titleCase(item.type)}</span> ·{' '}
                      {relativeTime(item.createdAt)}
                    </p>
                  </div>
                  {isUnread ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="shrink-0"
                      loading={markRead.isPending && markRead.variables === item.id}
                      onClick={() => markRead.mutate(item.id)}
                    >
                      Mark read
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
