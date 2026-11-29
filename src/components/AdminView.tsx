import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, Save, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import {
  DEFAULT_CREDIT_PACKS,
  DEFAULT_PLAN_DEFINITIONS,
  type BillingStatus,
  type PlanId,
} from '../../shared/plans';
import {
  adminFetchWorkspaceOverview,
  adminProvisionPaymentRecord,
  adminSaveCreditPackage,
  adminSavePlanConfig,
  adminUpdateUserSubscription,
} from '../lib/firestoreService';
import type {
  CreditPackageRecord,
  PaymentRecord,
  PlanConfigRecord,
  UsagePeriodRecord,
  UserProfile,
} from '../types/adpilot';
import { Button, Input, Select, Surface } from './ui';

interface AdminViewProps {
  planConfigs: Record<string, PlanConfigRecord>;
  creditPackages: CreditPackageRecord[];
}

export function AdminView({ planConfigs, creditPackages }: AdminViewProps) {
  const [loading, setLoading] = useState(true);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [usagePeriods, setUsagePeriods] = useState<UsagePeriodRecord[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Editable Plan Configs
  const [planEdits, setPlanEdits] = useState<Record<PlanId, Omit<PlanConfigRecord, 'updatedAt'>>>(() => {
    const map = {} as Record<PlanId, Omit<PlanConfigRecord, 'updatedAt'>>;
    for (const id of ['starter', 'pro', 'agency', 'enterprise'] as PlanId[]) {
      const base = DEFAULT_PLAN_DEFINITIONS[id];
      const existing = planConfigs[id];
      map[id] = {
        id,
        name: existing?.name || base.name,
        campaignsPerMonth: existing?.campaignsPerMonth ?? base.campaignsPerMonth,
        regenerationsPerMonth: existing?.regenerationsPerMonth ?? base.regenerationsPerMonth,
        maxClients: existing?.maxClients ?? base.maxClients,
        maxTeamMembers: existing?.maxTeamMembers ?? base.maxTeamMembers,
        maxMetaAccounts: existing?.maxMetaAccounts ?? base.maxMetaAccounts,
        maxGoogleAccounts: existing?.maxGoogleAccounts ?? base.maxGoogleAccounts,
        ngnMonthly: existing?.ngnMonthly ?? base.ngnMonthly ?? 0,
        ngnAnnual: existing?.ngnAnnual ?? base.ngnAnnual ?? 0,
        usdMonthly: existing?.usdMonthly ?? base.usdMonthly ?? 0,
        usdAnnual: existing?.usdAnnual ?? base.usdAnnual ?? 0,
      };
    }
    return map;
  });

  const [packEdits, setPackEdits] = useState<Array<Omit<CreditPackageRecord, 'updatedAt'>>>(() =>
    (creditPackages.length ? creditPackages : DEFAULT_CREDIT_PACKS).map((p) => ({
      id: p.id,
      name: p.name,
      credits: p.credits,
      ngnPrice: p.ngnPrice,
      usdPrice: p.usdPrice,
      description: p.description || '',
    }))
  );

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await adminFetchWorkspaceOverview();
      setUsers(data.users);
      setPayments(data.payments);
      setUsagePeriods(data.usagePeriods);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load admin workspace data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handlePlanChange = async (
    uid: string,
    plan: PlanId,
    billingStatus: BillingStatus
  ) => {
    setBusyId(uid);
    try {
      await adminUpdateUserSubscription({ uid, plan, billingStatus });
      toast.success('Updated subscriber tier and billing status.');
      await loadOverview();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update subscriber.');
    } finally {
      setBusyId(null);
    }
  };

  const handleProvisionPayment = async (payment: PaymentRecord) => {
    setBusyId(payment.id);
    try {
      await adminProvisionPaymentRecord(payment);
      toast.success(`Provisioned ${payment.provider} payment ${payment.reference}.`);
      await loadOverview();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Provisioning failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSavePlanConfig = async (planId: PlanId) => {
    setBusyId(`cfg_${planId}`);
    try {
      await adminSavePlanConfig(planEdits[planId]);
      toast.success(`Saved ${planEdits[planId].name} plan configuration.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save plan config.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveCreditPack = async (pack: Omit<CreditPackageRecord, 'updatedAt'>) => {
    setBusyId(`pack_${pack.id}`);
    try {
      await adminSaveCreditPackage(pack);
      toast.success(`Saved credit pack ${pack.name}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save credit pack.');
    } finally {
      setBusyId(null);
    }
  };

  const tierCounts = {
    starter: users.filter((u) => u.plan === 'starter').length,
    pro: users.filter((u) => u.plan === 'pro').length,
    agency: users.filter((u) => u.plan === 'agency').length,
    enterprise: users.filter((u) => u.plan === 'enterprise').length,
  };

  const pendingPayments = payments.filter((p) => p.status === 'verified_pending_admin_activation');

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            Platform Administrator Controls
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Manage subscribers, activate verified Paystack/Stripe payments, inspect monthly usage,
            and configure plan allowances and credit packs.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={loadOverview} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Admin Data
        </Button>
      </div>

      {/* KPI Summary */}
      <Surface className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800">
        <div className="p-4 space-y-1">
          <p className="text-xs text-zinc-500">Total Users</p>
          <p className="font-mono text-xl font-semibold">{users.length}</p>
        </div>
        <div className="p-4 space-y-1">
          <p className="text-xs text-zinc-500">Starter / Pro</p>
          <p className="font-mono text-xl font-semibold">
            {tierCounts.starter} / {tierCounts.pro}
          </p>
        </div>
        <div className="p-4 space-y-1">
          <p className="text-xs text-zinc-500">Agency / Enterprise</p>
          <p className="font-mono text-xl font-semibold">
            {tierCounts.agency} / {tierCounts.enterprise}
          </p>
        </div>
        <div className="p-4 space-y-1">
          <p className="text-xs text-zinc-500">Pending Activations</p>
          <p className="font-mono text-xl font-semibold text-amber-600 dark:text-amber-400">
            {pendingPayments.length}
          </p>
        </div>
        <div className="p-4 space-y-1">
          <p className="text-xs text-zinc-500">Active Usage Periods</p>
          <p className="font-mono text-xl font-semibold">{usagePeriods.length}</p>
        </div>
      </Surface>

      {/* Verified Payment Receipts & Provisioning */}
      <Surface className="p-6 space-y-4">
        <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
          Verified Payments &amp; Credit Pack Activations
        </h2>
        {payments.length === 0 ? (
          <p className="text-xs text-zinc-500">No verified payment receipts logged yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                  <th className="py-2 pr-3">User</th>
                  <th className="py-2 px-3">Provider / Ref</th>
                  <th className="py-2 px-3">Target</th>
                  <th className="py-2 px-3">Amount</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 pl-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-3">{p.userEmail}</td>
                    <td className="py-2.5 px-3 font-mono">
                      {p.provider.toUpperCase()} · {p.reference}
                    </td>
                    <td className="py-2.5 px-3">
                      {p.kind === 'credit_pack'
                        ? `+${p.credits || 0} Credits`
                        : `${p.planId || ''} (${p.cadence || 'monthly'})`}
                    </td>
                    <td className="py-2.5 px-3 font-mono">
                      {p.currency} {p.amount.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3">{p.status}</td>
                    <td className="py-2.5 pl-3 text-right">
                      {p.status === 'verified_pending_admin_activation' ? (
                        <Button
                          size="sm"
                          variant="accent"
                          disabled={busyId === p.id}
                          onClick={() => handleProvisionPayment(p)}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {busyId === p.id ? 'Activating...' : 'Activate'}
                        </Button>
                      ) : (
                        <span className="font-mono text-emerald-700 dark:text-emerald-400">
                          Done
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Surface>

      {/* Subscribers & Usage Overview */}
      <Surface className="p-6 space-y-4">
        <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
          Users, Subscriptions &amp; Usage
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                <th className="py-2 pr-3">User</th>
                <th className="py-2 px-3">Current Usage</th>
                <th className="py-2 px-3">Plan Tier</th>
                <th className="py-2 px-3">Billing Status</th>
                <th className="py-2 pl-3 text-right">Apply</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {users.map((u) => {
                const uPeriod = usagePeriods.find((up) => up.userId === u.uid);
                return (
                  <AdminUserRow
                    key={u.uid}
                    user={u}
                    usage={uPeriod}
                    busy={busyId === u.uid}
                    onApply={handlePlanChange}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      </Surface>

      {/* Configurable Plans */}
      <Surface className="p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
            Configure Plan Prices &amp; Allowances
          </h2>
          <span className="inline-flex items-center gap-1 text-xs text-zinc-500">
            <ShieldAlert className="h-3.5 w-3.5" />
            Protected by Firestore isAdmin() rules
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(['starter', 'pro', 'agency', 'enterprise'] as PlanId[]).map((pid) => {
            const cfg = planEdits[pid];
            return (
              <div
                key={pid}
                className="p-4 rounded-md border border-zinc-200 dark:border-zinc-800 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="font-display text-sm font-semibold">{cfg.name}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyId === `cfg_${pid}`}
                    onClick={() => handleSavePlanConfig(pid)}
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save {cfg.name}
                  </Button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                  <label className="space-y-1">
                    <span className="text-zinc-500">Campaigns/mo</span>
                    <Input
                      type="number"
                      className="h-8 text-xs font-mono"
                      value={cfg.campaignsPerMonth}
                      onChange={(e) =>
                        setPlanEdits({
                          ...planEdits,
                          [pid]: { ...cfg, campaignsPerMonth: Number(e.target.value) || 0 },
                        })
                      }
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-zinc-500">Regens/mo</span>
                    <Input
                      type="number"
                      className="h-8 text-xs font-mono"
                      value={cfg.regenerationsPerMonth}
                      onChange={(e) =>
                        setPlanEdits({
                          ...planEdits,
                          [pid]: { ...cfg, regenerationsPerMonth: Number(e.target.value) || 0 },
                        })
                      }
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-zinc-500">Max Clients</span>
                    <Input
                      type="number"
                      className="h-8 text-xs font-mono"
                      value={cfg.maxClients}
                      onChange={(e) =>
                        setPlanEdits({
                          ...planEdits,
                          [pid]: { ...cfg, maxClients: Number(e.target.value) || 1 },
                        })
                      }
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-zinc-500">NGN Monthly</span>
                    <Input
                      type="number"
                      className="h-8 text-xs font-mono"
                      value={cfg.ngnMonthly ?? 0}
                      onChange={(e) =>
                        setPlanEdits({
                          ...planEdits,
                          [pid]: { ...cfg, ngnMonthly: Number(e.target.value) || 0 },
                        })
                      }
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-zinc-500">USD Monthly</span>
                    <Input
                      type="number"
                      className="h-8 text-xs font-mono"
                      value={cfg.usdMonthly ?? 0}
                      onChange={(e) =>
                        setPlanEdits({
                          ...planEdits,
                          [pid]: { ...cfg, usdMonthly: Number(e.target.value) || 0 },
                        })
                      }
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-zinc-500">Meta/Google Max</span>
                    <Input
                      type="number"
                      className="h-8 text-xs font-mono"
                      value={cfg.maxMetaAccounts}
                      onChange={(e) => {
                        const val = Number(e.target.value) || 1;
                        setPlanEdits({
                          ...planEdits,
                          [pid]: { ...cfg, maxMetaAccounts: val, maxGoogleAccounts: val },
                        });
                      }}
                    />
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      </Surface>

      {/* Credit Packs Config */}
      <Surface className="p-6 space-y-4">
        <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
          Configure Campaign Credit Packs
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {packEdits.map((pack, idx) => (
            <div
              key={pack.id}
              className="p-4 rounded-md border border-zinc-200 dark:border-zinc-800 space-y-2.5 text-xs"
            >
              <Input
                value={pack.name}
                onChange={(e) => {
                  const next = [...packEdits];
                  next[idx] = { ...pack, name: e.target.value };
                  setPackEdits(next);
                }}
                className="h-8 font-medium"
              />
              <div className="grid grid-cols-3 gap-2">
                <Input
                  type="number"
                  value={pack.credits}
                  onChange={(e) => {
                    const next = [...packEdits];
                    next[idx] = { ...pack, credits: Number(e.target.value) || 1 };
                    setPackEdits(next);
                  }}
                  className="h-8 font-mono"
                  placeholder="Credits"
                />
                <Input
                  type="number"
                  value={pack.ngnPrice}
                  onChange={(e) => {
                    const next = [...packEdits];
                    next[idx] = { ...pack, ngnPrice: Number(e.target.value) || 0 };
                    setPackEdits(next);
                  }}
                  className="h-8 font-mono"
                  placeholder="NGN"
                />
                <Input
                  type="number"
                  value={pack.usdPrice}
                  onChange={(e) => {
                    const next = [...packEdits];
                    next[idx] = { ...pack, usdPrice: Number(e.target.value) || 0 };
                    setPackEdits(next);
                  }}
                  className="h-8 font-mono"
                  placeholder="USD"
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                className="w-full"
                disabled={busyId === `pack_${pack.id}`}
                onClick={() => handleSaveCreditPack(pack)}
              >
                <Save className="h-3.5 w-3.5" />
                Save Pack
              </Button>
            </div>
          ))}
        </div>
      </Surface>
    </div>
  );
}

function AdminUserRow({
  user,
  usage,
  busy,
  onApply,
}: {
  user: UserProfile;
  usage?: UsagePeriodRecord;
  busy: boolean;
  onApply: (uid: string, plan: PlanId, status: BillingStatus) => Promise<void>;
}) {
  const [plan, setPlan] = useState<PlanId>(user.plan);
  const [status, setStatus] = useState<BillingStatus>(user.billingStatus || 'active');

  return (
    <tr>
      <td className="py-2.5 pr-3">
        <div className="font-medium text-zinc-900 dark:text-zinc-100">{user.name}</div>
        <div className="text-[11px] text-zinc-500">{user.email}</div>
      </td>
      <td className="py-2.5 px-3 font-mono">
        {usage
          ? `${usage.campaignsUsed}/${usage.campaignLimit + usage.bonusCredits} camp · ${usage.regenerationsUsed} regen`
          : 'No usage yet'}
      </td>
      <td className="py-2.5 px-3">
        <Select
          value={plan}
          onChange={(e) => setPlan(e.target.value as PlanId)}
          className="h-8 text-xs"
        >
          <option value="starter">Starter</option>
          <option value="pro">Professional</option>
          <option value="agency">Agency</option>
          <option value="enterprise">Enterprise</option>
        </Select>
      </td>
      <td className="py-2.5 px-3">
        <Select
          value={status}
          onChange={(e) => setStatus(e.target.value as BillingStatus)}
          className="h-8 text-xs"
        >
          <option value="active">Active</option>
          <option value="trialing">Trialing</option>
          <option value="grace_period">Grace Period</option>
          <option value="past_due">Past Due</option>
          <option value="restricted">Restricted</option>
          <option value="canceled">Canceled</option>
        </Select>
      </td>
      <td className="py-2.5 pl-3 text-right">
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => onApply(user.uid, plan, status)}
        >
          {busy ? 'Saving...' : 'Update'}
        </Button>
      </td>
    </tr>
  );
}
