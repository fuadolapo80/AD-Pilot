import { useEffect, useState } from 'react';
import { AlertTriangle, Check, CreditCard, Info, Loader2, Shield } from 'lucide-react';
import { toast } from 'sonner';
import {
  DEFAULT_CREDIT_PACKS,
  DEFAULT_PLAN_DEFINITIONS,
  type BillingCadence,
  type PlanDefinition,
  type PlanId,
} from '../../shared/plans';
import { auth } from '../lib/firebase';
import { saveVerifiedPaymentReceipt } from '../lib/firestoreService';
import type {
  ClientRecord,
  ConnectedAdAccount,
  CreditPackageRecord,
  PaymentRecord,
  PlanConfigRecord,
  UsagePeriodRecord,
  UsageTransactionRecord,
  UserProfile,
} from '../types/adpilot';
import { Button, Surface } from './ui';

interface BillingViewProps {
  userId: string;
  userEmail: string;
  userProfile: UserProfile | null;
  planLimits: PlanDefinition;
  planConfigs: Record<string, PlanConfigRecord>;
  creditPackages: CreditPackageRecord[];
  usagePeriod: UsagePeriodRecord | null;
  usageTransactions: UsageTransactionRecord[];
  paymentRecords: PaymentRecord[];
  clients: ClientRecord[];
  metaAccounts: ConnectedAdAccount[];
  googleAccounts: ConnectedAdAccount[];
}

interface BillingProviderConfig {
  starterTierMode: boolean;
  automatedWebhookFulfillmentAvailable: boolean;
  providers: {
    paystack: { configured: boolean; currency: string; requiredEnvVars: string[]; webhookUrl: string };
    stripe: { configured: boolean; currency: string; requiredEnvVars: string[]; webhookUrl: string };
  };
}

function mergePlanDefinition(
  base: PlanDefinition,
  override?: PlanConfigRecord
): PlanDefinition {
  if (!override) return base;
  return {
    ...base,
    name: override.name || base.name,
    campaignsPerMonth: override.campaignsPerMonth ?? base.campaignsPerMonth,
    regenerationsPerMonth: override.regenerationsPerMonth ?? base.regenerationsPerMonth,
    maxClients: override.maxClients ?? base.maxClients,
    maxTeamMembers: override.maxTeamMembers ?? base.maxTeamMembers,
    maxMetaAccounts: override.maxMetaAccounts ?? base.maxMetaAccounts,
    maxGoogleAccounts: override.maxGoogleAccounts ?? base.maxGoogleAccounts,
    ngnMonthly: override.ngnMonthly ?? base.ngnMonthly,
    ngnAnnual: override.ngnAnnual ?? base.ngnAnnual,
    usdMonthly: override.usdMonthly ?? base.usdMonthly,
    usdAnnual: override.usdAnnual ?? base.usdAnnual,
  };
}

export function BillingView({
  userId,
  userEmail,
  userProfile,
  planLimits,
  planConfigs,
  creditPackages,
  usagePeriod,
  usageTransactions,
  paymentRecords,
  clients,
  metaAccounts,
  googleAccounts,
}: BillingViewProps) {
  const [cadence, setCadence] = useState<BillingCadence>('monthly');
  const [provider, setProvider] = useState<'paystack' | 'stripe'>('paystack');
  const [billingConfig, setBillingConfig] = useState<BillingProviderConfig | null>(null);
  const [checkingOutKey, setCheckingOutKey] = useState<string | null>(null);
  const [verifyingReturn, setVerifyingReturn] = useState(false);
  const [setupHint, setSetupHint] = useState<{
    provider: 'paystack' | 'stripe';
    requiredEnvVars: string[];
    webhookUrl: string;
  } | null>(null);

  useEffect(() => {
    const loadConfig = async () => {
      try {
        const idToken = await auth.currentUser?.getIdToken();
        if (!idToken) return;
        const res = await fetch('/api/billing/config', {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        if (res.ok) {
          setBillingConfig(await res.json());
        }
      } catch {
        // Non-fatal
      }
    };
    void loadConfig();
  }, []);

  // Verify real payment callback from Paystack / Stripe query parameters (never auto-activates on frontend)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shouldVerify = params.get('billing_verify') === '1';
    const providerParam = params.get('provider');
    const reference =
      params.get('reference') || params.get('trxref') || params.get('session_id') || '';

    if (!shouldVerify || !providerParam || !reference) return;

    const verifyPayment = async () => {
      setVerifyingReturn(true);
      try {
        const idToken = await auth.currentUser?.getIdToken();
        if (!idToken) return;
        const res = await fetch(
          `/api/billing/verify?provider=${encodeURIComponent(providerParam)}&reference=${encodeURIComponent(
            reference
          )}`,
          {
            headers: { Authorization: `Bearer ${idToken}` },
          }
        );
        const json = await res.json();
        if (!res.ok || !json.verified || !json.receipt) {
          throw new Error(json.error || 'Payment verification failed.');
        }

        await saveVerifiedPaymentReceipt({
          userId,
          userEmail,
          provider: json.receipt.provider,
          reference: json.receipt.reference,
          receiptToken: json.receiptToken,
          kind: json.receipt.kind,
          planId: json.receipt.planId,
          cadence: json.receipt.cadence,
          creditPackId: json.receipt.creditPackId,
          credits: json.receipt.credits,
          amount: json.receipt.amount,
          currency: json.receipt.currency,
        });

        toast.success(
          'Payment verified with provider and logged for activation. Check Payment History below.'
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Payment verification failed.');
      } finally {
        setVerifyingReturn(false);
        const cleanUrl = window.location.pathname;
        window.history.replaceState({}, '', cleanUrl);
      }
    };

    void verifyPayment();
  }, [userId, userEmail]);

  const startCheckout = async (payload: {
    kind: 'subscription' | 'credit_pack';
    planId?: 'pro' | 'agency';
    creditPackId?: string;
    key: string;
  }) => {
    setCheckingOutKey(payload.key);
    setSetupHint(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Authentication expired.');
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          provider,
          kind: payload.kind,
          planId: payload.planId,
          cadence,
          creditPackId: payload.creditPackId,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Checkout initialization failed.');
      }
      if (!json.configured) {
        setSetupHint({
          provider: json.provider,
          requiredEnvVars: json.requiredEnvVars || [],
          webhookUrl: json.webhookUrl || '',
        });
        toast.info(`Configure ${json.provider} secret keys in environment secrets to enable live checkout.`);
        return;
      }
      if (json.checkoutUrl) {
        window.location.assign(json.checkoutUrl);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to start checkout.');
    } finally {
      setCheckingOutKey(null);
    }
  };

  const currentPlanId: PlanId = userProfile?.plan || 'starter';
  const totalCampaignAllowance = usagePeriod
    ? usagePeriod.campaignLimit + usagePeriod.bonusCredits
    : planLimits.campaignsPerMonth;
  const campaignsConsumed = usagePeriod
    ? usagePeriod.campaignsUsed + usagePeriod.campaignsReserved
    : 0;
  const campaignPct =
    totalCampaignAllowance > 0
      ? Math.min(100, Math.round((campaignsConsumed / totalCampaignAllowance) * 100))
      : 100;

  const regenLimit = usagePeriod?.regenerationLimit ?? planLimits.regenerationsPerMonth;
  const regenUsed = usagePeriod?.regenerationsUsed ?? 0;
  const regenPct = regenLimit > 0 ? Math.min(100, Math.round((regenUsed / regenLimit) * 100)) : 100;

  const plansList = (['starter', 'pro', 'agency', 'enterprise'] as PlanId[]).map((pid) =>
    mergePlanDefinition(DEFAULT_PLAN_DEFINITIONS[pid], planConfigs[pid])
  );

  const packsList =
    creditPackages.length > 0
      ? creditPackages
      : DEFAULT_CREDIT_PACKS;

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            Subscription, Billing &amp; Monthly Usage
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Monitor monthly campaign quotas, manage your plan tier, and verify Paystack or Stripe
            transactions.
          </p>
        </div>
        {verifyingReturn && (
          <div className="inline-flex items-center gap-2 text-xs text-indigo-600 dark:text-indigo-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Verifying payment with provider...
          </div>
        )}
      </div>

      {/* Starter Tier Honest Billing Notice */}
      <Surface className="p-4 flex items-start gap-3 border-zinc-200 dark:border-zinc-800">
        <Info className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
        <div className="space-y-1 text-xs">
          <div className="font-medium text-zinc-900 dark:text-zinc-100">
            Starter Tier Billing &amp; Webhook Scope
          </div>
          <p className="text-zinc-600 dark:text-zinc-400">
            Paystack (NGN) and Stripe (USD) checkout sessions, HMAC webhook signature checks, and
            server-side payment verification run securely on the Express backend. Because this
            workspace uses Firebase Starter Tier (without Firebase Admin SDK Firestore writes),
            verified payments are recorded in <strong>Verified Pending Admin Activation</strong>{' '}
            status rather than self-activating from the browser; automated webhook provisioning
            requires upgrading the Firebase project.
          </p>
        </div>
      </Surface>

      {/* Current Subscription + Monthly Usage Bars */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Surface className="lg:col-span-5 p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Current Subscription
            </h2>
            <span className="text-xs font-mono uppercase text-indigo-700 dark:text-indigo-400">
              {userProfile?.billingStatus || 'active'}
            </span>
          </div>

          <div className="divide-y divide-zinc-200 dark:divide-zinc-800 text-sm">
            <div className="py-2.5 flex justify-between">
              <span className="text-zinc-500 dark:text-zinc-400">Plan Tier</span>
              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                {planLimits.name}
              </span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-zinc-500 dark:text-zinc-400">Billing Cadence</span>
              <span className="font-mono text-zinc-900 dark:text-zinc-100">
                {userProfile?.billingCadence || 'monthly'}
              </span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-zinc-500 dark:text-zinc-400">Payment Provider</span>
              <span className="font-mono text-zinc-900 dark:text-zinc-100">
                {userProfile?.paymentProvider || (currentPlanId === 'starter' ? 'Free Tier' : 'manual')}
              </span>
            </div>
            <div className="py-2.5 flex justify-between">
              <span className="text-zinc-500 dark:text-zinc-400">Current Period</span>
              <span className="font-mono text-xs text-zinc-900 dark:text-zinc-100">
                {usagePeriod?.periodKey || 'Current Month'}
              </span>
            </div>
            {userProfile?.nextBillingDate && (
              <div className="py-2.5 flex justify-between">
                <span className="text-zinc-500 dark:text-zinc-400">Next Renewal</span>
                <span className="font-mono text-xs text-zinc-900 dark:text-zinc-100">
                  {new Date(userProfile.nextBillingDate).toLocaleDateString()}
                </span>
              </div>
            )}
          </div>
        </Surface>

        <Surface className="lg:col-span-7 p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Monthly Usage &amp; Allowances
            </h2>
            {usagePeriod && usagePeriod.bonusCredits > 0 && (
              <span className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                +{usagePeriod.bonusCredits} Bonus Credits
              </span>
            )}
          </div>

          <div className="space-y-4">
            {/* Campaigns quota */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="font-medium text-zinc-700 dark:text-zinc-300">
                  AI Campaign Packages
                </span>
                <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                  {campaignsConsumed} / {totalCampaignAllowance} used (
                  {Math.max(0, totalCampaignAllowance - campaignsConsumed)} remaining)
                </span>
              </div>
              <div className="h-2 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    campaignPct >= 100
                      ? 'bg-red-600'
                      : campaignPct >= 85
                        ? 'bg-amber-500'
                        : 'bg-indigo-600'
                  }`}
                  style={{ width: `${campaignPct}%` }}
                />
              </div>
            </div>

            {/* Regenerations quota */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="font-medium text-zinc-700 dark:text-zinc-300">
                  Section Regenerations
                </span>
                <span className="font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                  {regenUsed} / {regenLimit} used
                </span>
              </div>
              <div className="h-2 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    regenPct >= 100 ? 'bg-red-600' : 'bg-zinc-700 dark:bg-zinc-300'
                  }`}
                  style={{ width: `${regenPct}%` }}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800 text-xs">
              <div>
                <div className="text-zinc-500 dark:text-zinc-400">Clients</div>
                <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                  {clients.length} / {planLimits.maxClients}
                </div>
              </div>
              <div>
                <div className="text-zinc-500 dark:text-zinc-400">Team Seats</div>
                <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                  1 / {planLimits.maxTeamMembers}
                </div>
              </div>
              <div>
                <div className="text-zinc-500 dark:text-zinc-400">Meta Accounts</div>
                <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                  {metaAccounts.length} / {planLimits.maxMetaAccounts}
                </div>
              </div>
              <div>
                <div className="text-zinc-500 dark:text-zinc-400">Google Accounts</div>
                <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                  {googleAccounts.length} / {planLimits.maxGoogleAccounts}
                </div>
              </div>
            </div>

            {campaignPct >= 70 && (
              <div className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400 pt-1">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {campaignPct >= 100
                    ? '100% quota reached — upgrade or add campaign credit packs below.'
                    : `${campaignPct}% of monthly campaign quota consumed.`}
                </span>
              </div>
            )}
          </div>
        </Surface>
      </div>

      {/* Provider Config Hint */}
      {setupHint && (
        <Surface className="p-5 space-y-2 border-amber-300 dark:border-amber-800/70 text-xs">
          <div className="font-semibold text-zinc-900 dark:text-zinc-100">
            {setupHint.provider === 'paystack' ? 'Paystack' : 'Stripe'} Server Credentials Required
          </div>
          <p className="text-zinc-600 dark:text-zinc-400">
            Add <span className="font-mono">{setupHint.requiredEnvVars.join(', ')}</span> in AI
            Studio Secrets to enable live checkout. Webhook endpoint:{' '}
            <code className="font-mono">{setupHint.webhookUrl}</code>
          </p>
        </Surface>
      )}

      {/* Pricing Plans */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h2 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-50">
              Subscription Plans
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Plan limits and prices are server-aligned and administrator-configurable.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-900 rounded-md">
              <button
                type="button"
                onClick={() => setProvider('paystack')}
                className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                  provider === 'paystack'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                Paystack (NGN)
              </button>
              <button
                type="button"
                onClick={() => setProvider('stripe')}
                className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                  provider === 'stripe'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                Stripe (USD)
              </button>
            </div>

            <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-900 rounded-md">
              <button
                type="button"
                onClick={() => setCadence('monthly')}
                className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                  cadence === 'monthly'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setCadence('annual')}
                className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                  cadence === 'annual'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                Annual (Save 20%)
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
          {plansList.map((plan) => {
            const isCurrent = plan.id === currentPlanId;
            const amount =
              provider === 'paystack'
                ? cadence === 'annual'
                  ? plan.ngnAnnual
                  : plan.ngnMonthly
                : cadence === 'annual'
                  ? plan.usdAnnual
                  : plan.usdMonthly;

            const priceDisplay =
              plan.id === 'enterprise' || amount === null
                ? 'Custom'
                : amount === 0
                  ? 'Free'
                  : provider === 'paystack'
                    ? `₦${amount.toLocaleString()}`
                    : `$${amount.toLocaleString()}`;

            return (
              <Surface
                key={plan.id}
                className={`p-5 flex flex-col justify-between space-y-5 ${
                  isCurrent ? 'border-indigo-500 dark:border-indigo-500' : ''
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                      {plan.name}
                    </h3>
                    {isCurrent && (
                      <span className="text-[11px] font-mono text-indigo-600 dark:text-indigo-400">
                        Current
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 min-h-[32px]">
                    {plan.tagline}
                  </p>
                  <div className="flex items-baseline gap-1">
                    <span className="font-mono text-2xl font-semibold text-zinc-900 dark:text-zinc-50">
                      {priceDisplay}
                    </span>
                    {amount !== null && amount > 0 && (
                      <span className="text-xs text-zinc-500">
                        /{cadence === 'annual' ? 'yr' : 'mo'}
                      </span>
                    )}
                  </div>

                  <ul className="space-y-2 pt-2 border-t border-zinc-200 dark:border-zinc-800 text-xs text-zinc-600 dark:text-zinc-400">
                    {plan.features.map((f, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {plan.id === 'starter' ? (
                  <Button variant="outline" size="sm" disabled className="w-full">
                    {isCurrent ? 'Active Default Tier' : 'Base Free Plan'}
                  </Button>
                ) : plan.id === 'enterprise' ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      toast.info(
                        'Enterprise allowances and invoicing are configured directly in Platform Admin Controls.'
                      )
                    }
                    className="w-full"
                  >
                    <Shield className="h-3.5 w-3.5" />
                    Admin Custom Provisioning
                  </Button>
                ) : (
                  <Button
                    variant={isCurrent ? 'outline' : 'accent'}
                    size="sm"
                    disabled={checkingOutKey !== null}
                    onClick={() =>
                      startCheckout({
                        kind: 'subscription',
                        planId: plan.id as 'pro' | 'agency',
                        key: `plan_${plan.id}`,
                      })
                    }
                    className="w-full"
                  >
                    <CreditCard className="h-3.5 w-3.5" />
                    {checkingOutKey === `plan_${plan.id}`
                      ? 'Opening Checkout...'
                      : isCurrent
                        ? `Renew via ${provider === 'paystack' ? 'Paystack' : 'Stripe'}`
                        : `Upgrade via ${provider === 'paystack' ? 'Paystack' : 'Stripe'}`}
                  </Button>
                )}
              </Surface>
            );
          })}
        </div>
      </div>

      {/* Additional Credit Packs */}
      <div className="space-y-4">
        <div className="space-y-0.5">
          <h2 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-50">
            Additional Campaign Credit Packs
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Supplement your monthly plan allowance when campaign launches spike.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {packsList.map((pack) => {
            const packPrice =
              provider === 'paystack'
                ? `₦${pack.ngnPrice.toLocaleString()}`
                : `$${pack.usdPrice.toLocaleString()}`;
            return (
              <Surface key={pack.id} className="p-5 flex flex-col justify-between space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between">
                    <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      {pack.name}
                    </h3>
                    <span className="font-mono text-base font-semibold text-zinc-900 dark:text-zinc-50">
                      {packPrice}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">{pack.description}</p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={checkingOutKey !== null}
                  onClick={() =>
                    startCheckout({
                      kind: 'credit_pack',
                      creditPackId: pack.id,
                      key: `pack_${pack.id}`,
                    })
                  }
                  className="w-full"
                >
                  {checkingOutKey === `pack_${pack.id}`
                    ? 'Starting Checkout...'
                    : `Buy via ${provider === 'paystack' ? 'Paystack' : 'Stripe'}`}
                </Button>
              </Surface>
            );
          })}
        </div>
      </div>

      {/* Payment & Usage History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Surface className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Verified Payment History
            </h3>
            {billingConfig && (
              <span className="text-[11px] font-mono text-zinc-500">
                Paystack: {billingConfig.providers.paystack.configured ? 'Configured' : 'Needs Key'} ·
                Stripe: {billingConfig.providers.stripe.configured ? 'Configured' : 'Needs Key'}
              </span>
            )}
          </div>
          {paymentRecords.length === 0 ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              No verified billing transactions recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 text-xs">
              {paymentRecords.map((rec) => (
                <div key={rec.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-zinc-900 dark:text-zinc-100">
                      {rec.kind === 'credit_pack'
                        ? `${rec.credits || 0} Campaign Credits`
                        : `${(rec.planId || 'pro').toUpperCase()} (${rec.cadence || 'monthly'})`}
                    </div>
                    <div className="font-mono text-[11px] text-zinc-500">
                      {rec.provider.toUpperCase()} · {rec.reference}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                      {rec.currency} {rec.amount.toLocaleString()}
                    </div>
                    <div className="text-[11px] text-amber-600 dark:text-amber-400">
                      {rec.status.replace(/_/g, ' ')}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Surface>

        <Surface className="p-6 space-y-4">
          <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Usage Transaction Ledger
          </h3>
          {usageTransactions.length === 0 ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              No campaign or regeneration transactions yet.
            </p>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 text-xs max-h-64 overflow-y-auto">
              {usageTransactions.slice(0, 20).map((tx) => (
                <div key={tx.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-zinc-900 dark:text-zinc-100">{tx.action}</div>
                    <div className="text-[11px] text-zinc-500">{tx.note || tx.periodKey}</div>
                  </div>
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    {tx.delta > 0 ? `+${tx.delta}` : tx.delta}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Surface>
      </div>
    </div>
  );
}
