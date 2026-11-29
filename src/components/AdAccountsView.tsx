import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, Copy, Link2, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { PlanDefinition } from '../../shared/plans';
import { auth } from '../lib/firebase';
import { disconnectAdAccount, saveConnectedAdAccount } from '../lib/firestoreService';
import type { ConnectedAdAccount, MetaPageInfo } from '../types/adpilot';
import { Button, Surface } from './ui';

interface AdAccountsViewProps {
  userId: string;
  planLimits: PlanDefinition;
  metaAccounts: ConnectedAdAccount[];
  googleAccounts: ConnectedAdAccount[];
  onNavigateBilling: () => void;
}

interface SetupGuide {
  provider: 'meta' | 'google';
  callbackUrl: string;
  requiredEnvVars: string[];
}

interface DiscoveredSelection {
  provider: 'meta' | 'google';
  selectionSessionId: string;
  tokenExpiresAt?: number;
  missingDeveloperToken?: boolean;
  pages?: MetaPageInfo[];
  accounts: Array<{
    accountId: string;
    accountName: string;
    currency: string;
    accountStatus?: string;
    businessName?: string;
    isManager?: boolean;
    loginCustomerId?: string;
  }>;
}

interface VaultStatusMap {
  meta: Record<string, { active: boolean; tokenExpiresAt?: number; expired: boolean }>;
  google: Record<string, { active: boolean; tokenExpiresAt?: number; expired: boolean }>;
}

export function AdAccountsView({
  userId,
  planLimits,
  metaAccounts,
  googleAccounts,
  onNavigateBilling,
}: AdAccountsViewProps) {
  const [connecting, setConnecting] = useState<'meta' | 'google' | null>(null);
  const [setupGuide, setSetupGuide] = useState<SetupGuide | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [pendingSelection, setPendingSelection] = useState<DiscoveredSelection | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmingSelection, setConfirmingSelection] = useState(false);
  const [vaultStatus, setVaultStatus] = useState<VaultStatusMap>({ meta: {}, google: {} });

  const refreshVaultStatus = useCallback(async () => {
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) return;
      const res = await fetch('/api/oauth/vault-status', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (res.ok) {
        const json = await res.json();
        if (json.vault) setVaultStatus(json.vault);
      }
    } catch {
      // Non-fatal check
    }
  }, []);

  useEffect(() => {
    void refreshVaultStatus();
  }, [refreshVaultStatus, metaAccounts.length, googleAccounts.length]);

  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      const origin = event.origin;
      if (
        origin !== window.location.origin &&
        !origin.endsWith('.run.app') &&
        !origin.includes('localhost')
      ) {
        return;
      }

      if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        setConnecting(null);
        toast.error(event.data.error || 'OAuth authorization failed.');
        return;
      }

      if (event.data?.type === 'OAUTH_AUTH_DISCOVERED') {
        setConnecting(null);
        const provider = event.data.provider as 'meta' | 'google';
        const accounts = (event.data.accounts || []) as DiscoveredSelection['accounts'];
        if (event.data.missingDeveloperToken) {
          toast.error('GOOGLE_ADS_DEVELOPER_TOKEN is required to discover Google Ads customer accounts.');
          return;
        }
        if (accounts.length === 0) {
          toast.info(`Authorized ${provider === 'meta' ? 'Meta' : 'Google Ads'}, no accessible ad accounts found.`);
          return;
        }

        const existingIds = new Set(
          (provider === 'meta' ? metaAccounts : googleAccounts).map((a) => a.accountId)
        );
        const maxAllowed =
          provider === 'meta' ? planLimits.maxMetaAccounts : planLimits.maxGoogleAccounts;
        const preselected = accounts
          .filter((a) => !a.isManager)
          .slice(0, Math.max(1, maxAllowed))
          .map((a) => a.accountId);

        setPendingSelection({
          provider,
          selectionSessionId: event.data.selectionSessionId,
          tokenExpiresAt: event.data.tokenExpiresAt,
          pages: event.data.pages || [],
          accounts,
        });
        setSelectedIds(
          preselected.length > 0
            ? preselected
            : accounts.filter((a) => existingIds.has(a.accountId)).map((a) => a.accountId)
        );
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [metaAccounts, googleAccounts, planLimits.maxMetaAccounts, planLimits.maxGoogleAccounts]);

  const initiateOAuth = async (provider: 'meta' | 'google') => {
    setConnecting(provider);
    setSetupGuide(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const res = await fetch(`/api/oauth/${provider}/url`, {
        headers: { Authorization: `Bearer ${idToken}` },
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

      const popup = window.open(data.url, `${provider}_oauth_popup`, 'width=640,height=740');
      if (!popup) {
        setConnecting(null);
        toast.error('Popup was blocked by browser settings. Please allow popups for this site.');
      }
    } catch (err) {
      setConnecting(null);
      toast.error(err instanceof Error ? err.message : 'Failed to start OAuth flow.');
    }
  };

  const handleConfirmSelection = async () => {
    if (!pendingSelection || selectedIds.length === 0) {
      toast.error('Select at least one ad account to connect.');
      return;
    }

    const existingList =
      pendingSelection.provider === 'meta' ? metaAccounts : googleAccounts;
    const maxAllowed =
      pendingSelection.provider === 'meta'
        ? planLimits.maxMetaAccounts
        : planLimits.maxGoogleAccounts;

    const existingIdSet = new Set(existingList.map((a) => a.accountId));
    const netNewCount = selectedIds.filter((id) => !existingIdSet.has(id)).length;
    if (existingList.length + netNewCount > maxAllowed) {
      toast.error(
        `Your ${planLimits.name} plan allows up to ${maxAllowed} ${
          pendingSelection.provider === 'meta' ? 'Meta' : 'Google Ads'
        } account(s). Upgrade your plan or disconnect an existing account.`
      );
      return;
    }

    setConfirmingSelection(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const res = await fetch(`/api/oauth/${pendingSelection.provider}/connect`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          selectionSessionId: pendingSelection.selectionSessionId,
          accountIds: selectedIds,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Failed to finalize account connection.');
      }

      for (const acc of json.connectedAccounts || []) {
        await saveConnectedAdAccount(pendingSelection.provider, {
          userId,
          accountId: acc.accountId,
          accountName: acc.accountName,
          currency: acc.currency,
          accountStatus: acc.accountStatus || 'ACTIVE',
          tokenExpiresAt: acc.tokenExpiresAt,
          loginCustomerId: acc.loginCustomerId,
          pages: acc.pages,
        });
      }

      toast.success(
        `Connected ${(json.connectedAccounts || []).length} ${
          pendingSelection.provider === 'meta' ? 'Meta' : 'Google Ads'
        } account(s) securely to backend token vault.`
      );
      setPendingSelection(null);
      setSelectedIds([]);
      await refreshVaultStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to connect selected accounts.');
    } finally {
      setConfirmingSelection(false);
    }
  };

  const handleDisconnect = async (platform: 'meta' | 'google', acc: ConnectedAdAccount) => {
    try {
      const idToken = await auth.currentUser?.getIdToken();
      await fetch(`/api/oauth/${platform}/disconnect`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ accountId: acc.accountId }),
      });
      await disconnectAdAccount(platform, acc.id);
      await refreshVaultStatus();
      toast.success(`Disconnected ${acc.accountName}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to disconnect account.');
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
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            Ad Accounts &amp; Integrations
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Connect Meta Marketing API v27.0 and Google Ads API v26.2 via OAuth. Tokens remain
            strictly backend-only and are never stored in browser-accessible Firestore documents.
          </p>
        </div>
        <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400 shrink-0">
          Limits ({planLimits.name}): {metaAccounts.length}/{planLimits.maxMetaAccounts} Meta ·{' '}
          {googleAccounts.length}/{planLimits.maxGoogleAccounts} Google
        </div>
      </div>

      {/* Starter Tier Backend Token Vault Notice */}
      <Surface className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-zinc-200 dark:border-zinc-800">
        <div className="flex items-start gap-3">
          <ShieldCheck className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5 text-xs">
            <div className="font-medium text-zinc-900 dark:text-zinc-100">
              Backend-Only Token Vault (Starter Tier Mode)
            </div>
            <p className="text-zinc-600 dark:text-zinc-400">
              OAuth access and refresh tokens are encrypted with AES-256-GCM in server memory only
              and excluded from Firestore. After a server restart, click <strong>Reconnect</strong>{' '}
              on any account showing an inactive backend session (persistent server-side DB token
              storage requires a Firebase Admin SDK project upgrade).
            </p>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={onNavigateBilling} className="shrink-0">
          View Plan Limits
        </Button>
      </Surface>

      {/* Account Selection Step after OAuth Discovery */}
      {pendingSelection && (
        <Surface className="p-6 space-y-4 border-indigo-300 dark:border-indigo-800/70">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Select {pendingSelection.provider === 'meta' ? 'Meta Ads' : 'Google Ads'} Account(s)
              </h2>
              <p className="text-xs text-zinc-600 dark:text-zinc-400">
                Choose the accounts to store in your workspace (plan limit:{' '}
                {pendingSelection.provider === 'meta'
                  ? planLimits.maxMetaAccounts
                  : planLimits.maxGoogleAccounts}{' '}
                account(s)).
              </p>
            </div>
            {pendingSelection.provider === 'meta' && (pendingSelection.pages?.length || 0) > 0 && (
              <span className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                {pendingSelection.pages?.length} Facebook Page(s) discovered
              </span>
            )}
          </div>

          <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-md max-h-72 overflow-y-auto">
            {pendingSelection.accounts.map((acc) => {
              const checked = selectedIds.includes(acc.accountId);
              return (
                <label
                  key={acc.accountId}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-900/50 cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={Boolean(acc.isManager)}
                      onChange={(e) => {
                        setSelectedIds((prev) =>
                          e.target.checked
                            ? [...prev, acc.accountId]
                            : prev.filter((id) => id !== acc.accountId)
                        );
                      }}
                      className="rounded border-zinc-300 dark:border-zinc-700"
                    />
                    <div className="min-w-0">
                      <div className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {acc.accountName}{' '}
                        {acc.isManager && (
                          <span className="text-xs font-normal text-amber-600 dark:text-amber-400">
                            (MCC Manager — select client sub-accounts below)
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                        {acc.accountId} · {acc.currency}
                        {acc.businessName ? ` · ${acc.businessName}` : ''}
                        {acc.loginCustomerId ? ` · MCC ${acc.loginCustomerId}` : ''}
                      </div>
                    </div>
                  </div>
                </label>
              );
            })}
          </div>

          <div className="flex items-center justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setPendingSelection(null);
                setSelectedIds([]);
              }}
            >
              Cancel
            </Button>
            <Button
              variant="accent"
              size="sm"
              onClick={handleConfirmSelection}
              disabled={confirmingSelection || selectedIds.length === 0}
            >
              {confirmingSelection ? 'Connecting...' : `Connect ${selectedIds.length} Selected`}
            </Button>
          </div>
        </Surface>
      )}

      {setupGuide && (
        <Surface className="p-6 space-y-4 border-amber-300 dark:border-amber-800/70">
          <div className="space-y-1">
            <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {setupGuide.provider === 'meta' ? 'Meta Ads' : 'Google Ads'} OAuth App Configuration
              Required
            </h2>
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              Add the redirect URI below to your{' '}
              {setupGuide.provider === 'meta' ? 'Meta Developer App' : 'Google Cloud OAuth Client'},
              then configure the environment variables in AI Studio Settings &gt; Secrets.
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
                Marketing API v27.0 · Campaigns, Ad Sets, Media, Creatives &amp; Ads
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
              {metaAccounts.map((acc) => {
                const status = vaultStatus.meta[acc.accountId];
                const needsReconnect = !status || !status.active || status.expired;
                return (
                  <div key={acc.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {acc.accountName}
                      </div>
                      <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                        {acc.accountId} · {acc.currency}
                        {acc.pages?.length ? ` · ${acc.pages.length} Page(s)` : ''}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px]">
                        {needsReconnect ? (
                          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                            <AlertCircle className="h-3 w-3" />
                            Reconnect required (backend vault inactive or expired)
                          </span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400">
                            Backend vault active
                            {status.tokenExpiresAt
                              ? ` · expires ${new Date(status.tokenExpiresAt).toLocaleDateString()}`
                              : ''}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {needsReconnect && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => initiateOAuth('meta')}
                          disabled={connecting === 'meta'}
                        >
                          <RefreshCw className="h-3 w-3" />
                          Reconnect
                        </Button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDisconnect('meta', acc)}
                        className="p-1.5 text-zinc-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                        aria-label={`Disconnect ${acc.accountName}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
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
                Google Ads API v26.2 · Search Campaigns, MCC, Negative Keywords &amp; RSAs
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
              {googleAccounts.map((acc) => {
                const status = vaultStatus.google[acc.accountId];
                const needsReconnect = !status || !status.active;
                return (
                  <div key={acc.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {acc.accountName}
                      </div>
                      <div className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                        {acc.accountId} · {acc.currency}
                        {acc.loginCustomerId ? ` · MCC ${acc.loginCustomerId}` : ''}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px]">
                        {needsReconnect ? (
                          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                            <AlertCircle className="h-3 w-3" />
                            Reconnect required (backend vault inactive)
                          </span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400">
                            Backend vault active · auto-refresh enabled
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {needsReconnect && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => initiateOAuth('google')}
                          disabled={connecting === 'google'}
                        >
                          <RefreshCw className="h-3 w-3" />
                          Reconnect
                        </Button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDisconnect('google', acc)}
                        className="p-1.5 text-zinc-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                        aria-label={`Disconnect ${acc.accountName}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Surface>
      </div>
    </div>
  );
}
