'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { ClerkProvider, useAuth } from '@clerk/nextjs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApiClient, type ApiClient } from '@paysplit/api-client';
import { DEV_AUTH_ENABLED } from '@/lib/dev-auth';
import { ToastProvider } from './toast';

export const DEV_TOKEN_KEY = 'paysplit_dev_token';
export const AUTH_CHANGE_EVENT = 'paysplit-auth-change';

interface AuthStateValue {
  clerkEnabled: boolean;
  isLoaded: boolean;
  isSignedIn: boolean;
  getToken: () => Promise<string | null>;
  signOut: () => Promise<void>;
}

const AuthStateContext = createContext<AuthStateValue | null>(null);
const ApiContext = createContext<ApiClient | null>(null);

export function setDevToken(token: string | null): void {
  if (!DEV_AUTH_ENABLED || typeof window === 'undefined') return;
  if (token) window.localStorage.setItem(DEV_TOKEN_KEY, token);
  else window.localStorage.removeItem(DEV_TOKEN_KEY);
  window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
}

function ApiBridge({ auth, children }: { auth: AuthStateValue; children: ReactNode }) {
  const client = useMemo(
    () =>
      createApiClient({
        baseUrl: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001',
        getToken: auth.getToken,
      }),
    [auth.getToken],
  );
  return (
    <AuthStateContext.Provider value={auth}>
      <ApiContext.Provider value={client}>{children}</ApiContext.Provider>
    </AuthStateContext.Provider>
  );
}

function ClerkBridge({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, getToken, signOut } = useAuth();
  const tokenGetter = useCallback(async () => (await getToken()) ?? null, [getToken]);
  const signOutFn = useCallback(async () => {
    await signOut({ redirectUrl: '/' });
  }, [signOut]);

  const value = useMemo<AuthStateValue>(
    () => ({
      clerkEnabled: true,
      isLoaded,
      isSignedIn: Boolean(isSignedIn),
      getToken: tokenGetter,
      signOut: signOutFn,
    }),
    [isLoaded, isSignedIn, tokenGetter, signOutFn],
  );

  return <ApiBridge auth={value}>{children}</ApiBridge>;
}

function LocalBridge({ children }: { children: ReactNode }) {
  if (!DEV_AUTH_ENABLED) {
    return <AuthDisabledBridge>{children}</AuthDisabledBridge>;
  }
  return <LocalTokenBridge>{children}</LocalTokenBridge>;
}

/** Used in production builds when Clerk is not configured: never exposes a token form. */
function AuthDisabledBridge({ children }: { children: ReactNode }) {
  const value = useMemo<AuthStateValue>(
    () => ({
      clerkEnabled: false,
      isLoaded: true,
      isSignedIn: false,
      getToken: async () => null,
      signOut: async () => undefined,
    }),
    [],
  );
  return <ApiBridge auth={value}>{children}</ApiBridge>;
}

function LocalTokenBridge({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!DEV_AUTH_ENABLED) return;
    const read = () => {
      const stored = window.localStorage.getItem(DEV_TOKEN_KEY);
      setToken(stored || process.env.NEXT_PUBLIC_DEV_TOKEN || null);
      setReady(true);
    };
    read();
    window.addEventListener(AUTH_CHANGE_EVENT, read);
    window.addEventListener('storage', read);
    return () => {
      window.removeEventListener(AUTH_CHANGE_EVENT, read);
      window.removeEventListener('storage', read);
    };
  }, []);

  const getToken = useCallback(async () => token, [token]);
  const signOut = useCallback(async () => {
    setDevToken(null);
  }, []);

  const value = useMemo<AuthStateValue>(
    () => ({
      clerkEnabled: false,
      isLoaded: ready,
      isSignedIn: Boolean(token),
      getToken,
      signOut,
    }),
    [ready, token, getToken, signOut],
  );

  return <ApiBridge auth={value}>{children}</ApiBridge>;
}

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  );
  const publishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;

  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        {publishableKey ? (
          <ClerkProvider
            publishableKey={publishableKey}
            afterSignOutUrl="/"
            signInUrl="/sign-in"
            signUpUrl="/sign-up"
            appearance={{
              variables: {
                colorPrimary: '#2F9BEF',
                borderRadius: '0.75rem',
                fontFamily: 'ui-sans-serif, system-ui, sans-serif',
              },
            }}
          >
            <ClerkBridge>{children}</ClerkBridge>
          </ClerkProvider>
        ) : (
          <LocalBridge>{children}</LocalBridge>
        )}
      </ToastProvider>
    </QueryClientProvider>
  );
}

export function useApi(): ApiClient {
  const ctx = useContext(ApiContext);
  if (!ctx) throw new Error('useApi must be used inside Providers');
  return ctx;
}

export function useAuthState(): AuthStateValue {
  const ctx = useContext(AuthStateContext);
  if (!ctx) throw new Error('useAuthState must be used inside Providers');
  return ctx;
}
