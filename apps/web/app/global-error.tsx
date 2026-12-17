'use client';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body>
        <main
          id="main"
          style={{
            display: 'flex',
            minHeight: '100vh',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '64px 24px',
            textAlign: 'center',
            fontFamily: 'ui-sans-serif, system-ui, sans-serif',
            background: '#F4F7FB',
            color: '#0F172A',
          }}
        >
          <h1 style={{ fontSize: 24, fontWeight: 600 }}>Something went wrong</h1>
          <p role="alert" style={{ marginTop: 8, fontSize: 14, color: '#64748B' }}>
            PaySplit could not start. Reload the page to try again.
          </p>
          {error.digest ? (
            <p style={{ marginTop: 4, fontSize: 11, color: '#94A3B8' }}>Reference: {error.digest}</p>
          ) : null}
          <button
            type="button"
            onClick={reset}
            style={{
              marginTop: 24,
              height: 40,
              padding: '0 16px',
              borderRadius: 8,
              border: 0,
              background: '#2F9BEF',
              color: '#FFFFFF',
              fontSize: 14,
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
