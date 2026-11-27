import { useEffect, useState } from 'react';
import { Check, Copy, Link2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { auth } from '../lib/firebase';
import { disconnectAdAccount, saveConnectedAdAccount } from '../lib/firestoreService';
import type { ConnectedAdAccount } from '../types/adpilot';
import { Button, Surface } from './ui';

interface AdAccountsViewProps {
  userId: string;
  metaAccounts: ConnectedAdAccount[];
  googleAccounts: ConnectedAdAccount[];
}

interface SetupGuide {
  provider: 'meta' | 'google';
  callbackUrl: string;
  requiredEnvVars: string[];
}

export function AdAccountsView({
  userId,
  metaAccounts,
  googleAccounts,
}: AdAccountsViewProps) {
  const [connecting, setConnecting] = useState<'meta' | 'google' | null>(null);
  const [setupGuide, setSetupGuide] = useState<SetupGuide | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      const origin = event.origin;
      if (!origin.endsWith('.run.app') && !origin.includes('localhost')) {
        return;
      }

      if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        setConnecting(null);
        toast.error(event.data.error || 'OAuth authorization failed.');
        return;
      }

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        setConnecting(null);
        const provider = event.data.provider as 'meta' | 'google';
        const accounts = (event.data.accounts || []) as Array<{
          accountId: string;
          accountName: string;
          currency: string;
          encryptedToken: string;
        }>;

        if (accounts.length === 0) {
          toast.info(`Authorized ${provider === 'meta' ? 'Meta' : 'Google Ads'}, no ad accounts found.`);
          return;
        }

        try {
          for (const acc of accounts) {
            await saveConnectedAdAccount(provider, {
              userId,
              accountId: acc.accountId,
              accountName: acc.accountName,
              currency: acc.currency,
              encryptedToken: acc.encryptedToken,
            });
          }
          toast.success(
            `Connected ${accounts.length} ${provider === 'meta' ? 'Meta' : 'Google Ads'} account(s).`
          );
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Failed to store connected account.');
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [userId]);

  const initiateOAuth = async (provider: 'meta' | 'google') => {
    setConnecting(provider);
    setSetupGuide(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const res = await fetch(`/api/oauth/${provider}/url`, {
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to prepare OAuth URL.');
      }

      if (!data.configured) {
        setSetupGuide({
          provider,
          callbackUrl: data.callbackUrl,
          requiredEnvVars: data.requiredEnvVars,
        });
        setConnecting(null);
        return;
      }

      const popup = window.open(data.url, `${provider}_oauth_popup`, 'width=620,height=720');
      if (!popup) {
        setConnecting(null);
        toast.error('Popup was blocked by browser settings. Please allow popups for this site.');
      }
    } catch (err) {
      setConnecting(null);
      toast.error(err instanceof Error ? err.message : 'Failed to start OAuth flow.');
    }
  };

  const handleCopyUrl = async (url: string) => {
    await navigator.clipboard.writeText(url);
    setCopiedUrl(true);
    toast.success('Callback URL copied.');
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          Ad Accounts &amp; Integrations
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Connect Meta Business Manager and Google Ads accounts via OAuth. Tokens are encrypted
          with AES-256-GCM before persistence.
        </p>
      </div>

      {setupGuide && (
        <Surface className="p-6 space-y-4 border-amber-300 dark:border-amber-800/70">
          <div className="space-y-1">
            <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {setupGuide.provider === 'meta' ? 'Meta Ads' : 'Google Ads'} OAuth App Configuration
              Required
            </h2>
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              Add the redirect URI below to your{' '}
              {setupGuide.provider === 'meta' ? 'Meta Developer App' : 'Google Cloud OAuth Client'}
              , then configure the environment variables in AI Studio Settings &gt; Secrets.
            </p>
          </div>

          <div className="flex items-center justify-between gap-3 p-3 rounded-md bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
            <code className="text-xs font-mono text-zinc-800 dark:text-zinc-200 truncate">
              {setupGuide.callbackUrl}
            </code>
            <Button
              size="sm"
              variant="outline"
              onClick={() => handleCopyUrl(setupGuide.callbackUrl)}
            >
              {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              Copy URI
            </Button>
          </div>

          <div className="text-xs text-zinc-600 dark:text-zinc-400">
            Required Secrets:{' '}
            <span className="font-mono text-zinc-900 dark:text-zinc-100">
              {setupGuide.requiredEnvVars.join(', ')}
            </span>
          </div>
        </Surface>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Meta Ads Accounts */}
        <Surface className="p-6 space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Meta Ads Manager
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Marketing API v21.0 · Campaigns, Ad Sets &amp; Ads
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => initiateOAuth('meta')}
              disabled={connecting === 'meta'}
            >
              <Link2 className="h-3.5 w-3.5" />
              {connecting === 'meta' ? 'Connecting...' : 'Connect Meta'}
            </Button>
          </div>

          {metaAccounts.length === 0 ? (
            <div className="py-8 text-center border-t border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 dark:text-zinc-400">
              No Meta Ad Accounts connected yet.
            </div>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border-t border-zinc-200 dark:border-zinc-800">
              {metaAccounts.map((acc) => (
                <div key={acc.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      {acc.accountName}
                    </div>
                    <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                      {acc.accountId} · {acc.currency}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => disconnectAdAccount('meta', acc.id)}
                    className="p-1.5 text-zinc-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                    aria-label={`Disconnect ${acc.accountName}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </Surface>

        {/* Google Ads Accounts */}
        <Surface className="p-6 space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Google Ads
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Google Ads API v18 · Search Campaigns, Keywords &amp; RSAs
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => initiateOAuth('google')}
              disabled={connecting === 'google'}
            >
              <Link2 className="h-3.5 w-3.5" />
              {connecting === 'google' ? 'Connecting...' : 'Connect Google Ads'}
            </Button>
          </div>

          {googleAccounts.length === 0 ? (
            <div className="py-8 text-center border-t border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 dark:text-zinc-400">
              No Google Ads Customer Accounts connected yet.
            </div>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border-t border-zinc-200 dark:border-zinc-800">
              {googleAccounts.map((acc) => (
                <div key={acc.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      {acc.accountName}
                    </div>
                    <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                      {acc.accountId} · {acc.currency}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => disconnectAdAccount('google', acc.id)}
                    className="p-1.5 text-zinc-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                    aria-label={`Disconnect ${acc.accountName}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </Surface>
      </div>
    </div>
  );
}
