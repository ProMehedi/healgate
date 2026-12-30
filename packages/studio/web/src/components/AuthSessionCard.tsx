import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cancelAuthCaptureApi,
  clearAuthSessionApi,
  fetchAuthStatus,
  saveAuthCaptureApi,
  startAuthCaptureApi,
} from '../api';
import type { AuthCaptureState, AuthSessionStatus } from '../types';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Input } from './ui/input';

const PLAYWRIGHT_CONFIG_SNIPPET =
  '...(process.env.HEALGATE_STORAGE_STATE ? { storageState: process.env.HEALGATE_STORAGE_STATE } : {}),';

interface AuthSessionCardProps {
  baseURL: string;
  initialSession: AuthSessionStatus | null;
  isRunning: boolean;
  onAuthChanged: () => Promise<void> | void;
  onNotify: (msg: string) => void;
}

function formatShortTimestamp(iso: string | null): string {
  if (!iso) return 'Unknown';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function resolvePreviewUrl(baseURL: string, rawPath: string): string {
  if (!baseURL) return rawPath || '/';
  try {
    return new URL(rawPath.trim() || '/', baseURL).toString();
  } catch {
    return `${baseURL.replace(/\/+$/, '')}/${rawPath.replace(/^\/+/, '')}`;
  }
}

export function AuthSessionCard({
  baseURL,
  initialSession,
  isRunning,
  onAuthChanged,
  onNotify,
}: AuthSessionCardProps) {
  const [session, setSession] = useState<AuthSessionStatus | null>(initialSession);
  const [capture, setCapture] = useState<AuthCaptureState>({ active: false });
  const [loginPath, setLoginPath] = useState('/login');
  const [busy, setBusy] = useState<'starting' | 'saving' | 'cancelling' | 'clearing' | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [copyAnnouncement, setCopyAnnouncement] = useState('');
  const copyTimerRef = useRef<number | null>(null);
  const lastCopyMsgRef = useRef('');

  const syncStatus = useCallback(async () => {
    try {
      const data = await fetchAuthStatus();
      setSession(data.session);
      setCapture(data.capture);
    } catch {
      // Keep last known state if transient poll fails
    }
  }, []);

  useEffect(() => {
    setSession(initialSession);
  }, [initialSession]);

  useEffect(() => {
    void syncStatus();
  }, [syncStatus]);

  // Poll while Chromium capture window is open so manual window close updates UI immediately.
  useEffect(() => {
    if (!capture.active) return;
    const timer = window.setInterval(() => {
      void fetchAuthStatus()
        .then((data) => {
          setSession(data.session);
          setCapture(data.capture);
          if (!data.capture.active) {
            void onAuthChanged();
          }
        })
        .catch(() => {});
    }, 2000);
    return () => window.clearInterval(timer);
  }, [capture.active, onAuthChanged]);

  useEffect(() => {
    if (!confirmClear) return;
    const timer = window.setTimeout(() => setConfirmClear(false), 5000);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleStartCapture = async () => {
    if (busy || isRunning) return;
    setBusy('starting');
    setError(null);
    try {
      const data = await startAuthCaptureApi({
        startPath: loginPath.trim() || '/',
      });
      setSession(data.session);
      setCapture(data.capture);
      await onAuthChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not open login browser.');
    } finally {
      setBusy(null);
    }
  };

  const handleSaveCapture = async () => {
    if (busy) return;
    setBusy('saving');
    setError(null);
    try {
      const data = await saveAuthCaptureApi();
      setSession(data.session);
      setCapture(data.capture);
      await onAuthChanged();
      onNotify(
        `Saved login session (${data.session?.cookieCount ?? 0} cookies, ${data.session?.originCount ?? 0} storage origins).`,
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save login session.');
      await syncStatus();
    } finally {
      setBusy(null);
    }
  };

  const handleCancelCapture = async () => {
    if (busy) return;
    setBusy('cancelling');
    setError(null);
    try {
      const data = await cancelAuthCaptureApi();
      setSession(data.session);
      setCapture(data.capture);
      await onAuthChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to cancel login capture.');
    } finally {
      setBusy(null);
    }
  };

  const handleClear = async () => {
    if (busy || capture.active) return;
    setConfirmClear(false);
    setBusy('clearing');
    setError(null);
    try {
      const data = await clearAuthSessionApi();
      setSession(data.session);
      setCapture(data.capture);
      await onAuthChanged();
      onNotify('Cleared saved login session.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to clear saved session.');
    } finally {
      setBusy(null);
    }
  };

  const handleCopySnippet = async () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    let ok = false;
    try {
      await navigator.clipboard.writeText(PLAYWRIGHT_CONFIG_SNIPPET);
      ok = true;
    } catch {
      ok = false;
    }

    setCopyState(ok ? 'copied' : 'failed');
    let msg = ok ? 'Copied' : 'Copy failed';
    if (msg === lastCopyMsgRef.current) {
      msg = `${msg}\u00A0`;
    }
    lastCopyMsgRef.current = msg;
    setCopyAnnouncement(msg);

    copyTimerRef.current = window.setTimeout(() => {
      setCopyState('idle');
      setCopyAnnouncement('');
      copyTimerRef.current = null;
    }, 2000);
  };

  const isConfigured = Boolean(session?.configured);
  const isExpired = Boolean(session?.configured && session.expired);
  const previewUrl = resolvePreviewUrl(baseURL, loginPath);

  return (
    <div className="hg-card overflow-hidden">
      {/* Status Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-secondary px-5 py-3.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          {capture.active ? (
            <Badge variant="accent">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 animate-pulse rounded-full bg-current"
              />
              Browser open
            </Badge>
          ) : isExpired ? (
            <Badge variant="warning">
              <AlertTriangle aria-hidden="true" />
              Session expired
            </Badge>
          ) : isConfigured ? (
            <Badge variant="success">
              <ShieldCheck aria-hidden="true" />
              Session saved
            </Badge>
          ) : (
            <Badge variant="secondary">Not configured</Badge>
          )}

          {isConfigured && session ? (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[0.75rem] text-foreground-2">
              <span className="font-mono tabular-nums">
                {session.cookieCount} {session.cookieCount === 1 ? 'cookie' : 'cookies'}
              </span>
              {session.originCount > 0 ? (
                <>
                  <span aria-hidden="true" className="text-border-strong">
                    ·
                  </span>
                  <span className="font-mono tabular-nums">
                    {session.originCount} {session.originCount === 1 ? 'origin' : 'origins'}
                  </span>
                </>
              ) : null}
              {session.savedAt ? (
                <>
                  <span aria-hidden="true" className="text-border-strong">
                    ·
                  </span>
                  <span>Saved {formatShortTimestamp(session.savedAt)}</span>
                </>
              ) : null}
              {session.expiresAt ? (
                <>
                  <span aria-hidden="true" className="text-border-strong">
                    ·
                  </span>
                  <span className={isExpired ? 'font-medium text-warning' : undefined}>
                    {isExpired ? 'Expired ' : 'Expires '}
                    {formatShortTimestamp(session.expiresAt)}
                  </span>
                </>
              ) : null}
            </div>
          ) : (
            <span className="text-[0.75rem] text-foreground-2">
              Sign in once in Chromium to test authenticated routes at $0/run.
            </span>
          )}
        </div>

        {isConfigured && !capture.active ? (
          confirmClear ? (
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={busy !== null}
                onClick={() => void handleClear()}
              >
                Confirm clear
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy !== null}
                onClick={() => setConfirmClear(false)}
              >
                Cancel
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              variant="destructiveGhost"
              size="sm"
              disabled={busy !== null}
              onClick={() => setConfirmClear(true)}
              aria-label="Clear saved login session"
            >
              <Trash2 aria-hidden="true" />
              Clear
            </Button>
          )
        ) : null}
      </div>

      {/* Main Card Body */}
      <div className="divide-y divide-border px-5">
        {capture.active ? (
          <div className="space-y-4 py-4">
            <div className="rounded-xl border border-border bg-secondary/70 p-4" aria-live="polite">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 text-[0.875rem] font-semibold text-foreground">
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-primary"
                    />
                    <span>Sign in inside the open Chromium window</span>
                  </div>
                  <p className="text-[0.75rem] leading-relaxed text-foreground-2">
                    Complete email/password, OAuth, 2FA, or passkey login in the browser window,
                    then click <strong>Save session</strong> once you reach the signed-in screen.
                  </p>
                  {capture.currentUrl || capture.targetUrl ? (
                    <div className="pt-1 font-mono text-[0.72rem] text-muted-foreground">
                      Active tab: {capture.currentUrl ?? capture.targetUrl}
                    </div>
                  ) : null}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void handleCancelCapture()}
                  >
                    <X aria-hidden="true" />
                    {busy === 'cancelling' ? 'Closing...' : 'Cancel'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void handleSaveCapture()}
                  >
                    {busy === 'saving' ? (
                      <Loader2 aria-hidden="true" className="animate-spin" />
                    ) : (
                      <Check aria-hidden="true" />
                    )}
                    {busy === 'saving' ? 'Saving...' : 'Save session'}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
            <div className="min-w-0 sm:max-w-sm">
              <label
                htmlFor="auth-login-path"
                className="block text-[0.8125rem] font-medium text-foreground"
              >
                Login starting route
              </label>
              <p
                id="auth-login-path-hint"
                className="mt-0.5 text-[0.72rem] leading-snug text-foreground-2"
              >
                Opens <code className="break-all font-mono">{previewUrl}</code> in headed Chromium
                so you can sign in manually (OAuth, 2FA, passkeys supported).
              </p>
            </div>

            <div className="flex w-full shrink-0 flex-col gap-2 sm:w-auto sm:min-w-[19rem] sm:flex-row sm:items-center">
              <Input
                id="auth-login-path"
                type="text"
                value={loginPath}
                disabled={busy !== null || isRunning}
                onChange={(e) => setLoginPath(e.target.value)}
                aria-describedby="auth-login-path-hint"
                placeholder="/login"
                className="h-9 flex-1 font-mono text-[0.78rem]"
              />
              <Button
                type="button"
                size="sm"
                disabled={busy !== null || isRunning}
                onClick={() => void handleStartCapture()}
                className="h-9 shrink-0 px-3.5"
              >
                {busy === 'starting' ? (
                  <Loader2 aria-hidden="true" className="animate-spin" />
                ) : isConfigured ? (
                  <RefreshCw aria-hidden="true" />
                ) : (
                  <ExternalLink aria-hidden="true" />
                )}
                {busy === 'starting' ? 'Opening...' : isConfigured ? 'Re-capture' : 'Capture login'}
              </Button>
            </div>
          </div>
        )}

        {isConfigured && session && !session.playwrightConfigWired ? (
          <div className="space-y-2.5 py-4">
            <div className="flex items-start gap-2">
              <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <div className="min-w-0 space-y-1">
                <div className="text-[0.8125rem] font-medium text-foreground">
                  Wire your custom Playwright config for $0 runs
                </div>
                <p className="text-[0.72rem] leading-relaxed text-foreground-2">
                  Flow Builder already loads your saved session automatically. To reuse it during
                  plain Playwright runs too, paste this line inside{' '}
                  <code className="font-mono">use: {'{ ... }'}</code> in your{' '}
                  <code className="font-mono">playwright.config.ts</code>:
                </p>
              </div>
            </div>

            <div className="flex items-start gap-2 rounded-lg border border-border bg-secondary px-3 py-2.5">
              <pre className="min-w-0 flex-1 overflow-x-auto font-mono text-[0.72rem] leading-relaxed text-foreground">
                <code id="healgate-auth-config-snippet">{PLAYWRIGHT_CONFIG_SNIPPET}</code>
              </pre>
              <div className="flex shrink-0 items-center gap-2">
                <span
                  role="status"
                  className={
                    copyState === 'idle'
                      ? 'pointer-events-none text-[0.72rem] font-medium opacity-0 transition-opacity'
                      : copyState === 'copied'
                        ? 'text-[0.72rem] font-medium text-success opacity-100 transition-opacity'
                        : 'text-[0.72rem] font-medium text-destructive opacity-100 transition-opacity'
                  }
                >
                  {copyAnnouncement}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleCopySnippet()}
                  className="min-h-7.5 min-w-7.5 px-2.5"
                >
                  {copyState === 'copied' ? (
                    <Check aria-hidden="true" className="text-success" />
                  ) : (
                    <Copy aria-hidden="true" />
                  )}
                  <span>
                    Copy<span className="visually-hidden"> Playwright storageState snippet</span>
                  </span>
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="py-3.5">
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border px-3 py-2.5 text-[0.75rem] leading-relaxed"
              style={{
                background: 'var(--hg-fail-soft)',
                borderColor: 'var(--hg-fail-border)',
                color: 'var(--hg-fail)',
              }}
            >
              <AlertCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="break-words">{error}</span>
            </div>
          </div>
        ) : null}
      </div>

      {/* Security Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-secondary px-5 py-3">
        <span className="inline-flex items-center gap-1.5 text-[0.72rem] text-foreground-2">
          <Lock aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-success" />
          <span>
            Stored locally in <code>{session?.relPath ?? '.healgate/auth/default.json'}</code> (
            <code>0600</code>, git-ignored) · credentials never sent to AI.
          </span>
        </span>
      </div>
    </div>
  );
}
