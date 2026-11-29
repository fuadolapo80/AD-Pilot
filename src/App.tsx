import { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  Briefcase,
  CreditCard,
  LayoutDashboard,
  Link2,
  LogOut,
  Menu,
  Moon,
  Plus,
  Rocket,
  Shield,
  Sun,
  X,
} from 'lucide-react';
import { Toaster } from 'sonner';
import { DEFAULT_PLAN_DEFINITIONS, type PlanDefinition, type PlanId } from '../shared/plans';
import { AdAccountsView } from './components/AdAccountsView';
import { AdminView } from './components/AdminView';
import { AuthGate } from './components/AuthGate';
import { BillingView } from './components/BillingView';
import { CampaignBuilderView } from './components/CampaignBuilderView';
import { CampaignReviewView } from './components/CampaignReviewView';
import { ClientsView } from './components/ClientsView';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Button } from './components/ui';
import { auth, testFirestoreConnection } from './lib/firebase';
import {
  ensureCurrentUsagePeriod,
  ensureUserProfile,
  subscribeAdAccounts,
  subscribeCampaigns,
  subscribeClients,
  subscribeCreditPackages,
  subscribeCurrentUsagePeriod,
  subscribePaymentRecords,
  subscribePlanConfigs,
  subscribeUsageTransactions,
  subscribeUserProfile,
} from './lib/firestoreService';
import type {
  CampaignRecord,
  ClientRecord,
  ConnectedAdAccount,
  CreditPackageRecord,
  PaymentRecord,
  PlanConfigRecord,
  UsagePeriodRecord,
  UsageTransactionRecord,
  UserProfile,
} from './types/adpilot';

type ActiveSection =
  | 'dashboard'
  | 'clients'
  | 'builder'
  | 'review'
  | 'accounts'
  | 'billing'
  | 'admin';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [section, setSection] = useState<ActiveSection>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('billing_verify') === '1' || params.get('billing_canceled') === '1') {
        return 'billing';
      }
    }
    return 'dashboard';
  });

  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [metaAccounts, setMetaAccounts] = useState<ConnectedAdAccount[]>([]);
  const [googleAccounts, setGoogleAccounts] = useState<ConnectedAdAccount[]>([]);
  const [usagePeriod, setUsagePeriod] = useState<UsagePeriodRecord | null>(null);
  const [usageTransactions, setUsageTransactions] = useState<UsageTransactionRecord[]>([]);
  const [paymentRecords, setPaymentRecords] = useState<PaymentRecord[]>([]);
  const [planConfigs, setPlanConfigs] = useState<Record<string, PlanConfigRecord>>({});
  const [creditPackages, setCreditPackages] = useState<CreditPackageRecord[]>([]);
  const [dataLoading, setDataLoading] = useState(true);

  const [preselectedClientId, setPreselectedClientId] = useState<string | null>(null);
  const [activeCampaignId, setActiveCampaignId] = useState<string | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    void testFirestoreConnection();
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (nextUser && nextUser.email) {
        try {
          await ensureUserProfile({
            uid: nextUser.uid,
            email: nextUser.email,
            name: nextUser.displayName || nextUser.email.split('@')[0],
          });
        } catch (err) {
          console.error('Failed to sync user profile:', err);
        }
      }
      setUser(nextUser);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user) {
      setUserProfile(null);
      setIsAdmin(false);
      setClients([]);
      setCampaigns([]);
      setMetaAccounts([]);
      setGoogleAccounts([]);
      setUsagePeriod(null);
      setUsageTransactions([]);
      setPaymentRecords([]);
      setPlanConfigs({});
      setCreditPackages([]);
      setDataLoading(false);
      return;
    }

    setDataLoading(true);
    let active = true;

    const unsubProfile = subscribeUserProfile(user.uid, (profile) => {
      setUserProfile(profile);
      if (!profile) return;
      const effectivePlan: PlanId = profile.plan || 'starter';
      void ensureCurrentUsagePeriod(user.uid, effectivePlan).catch((err) => {
        console.warn('Could not initialize current usage period:', err);
      });
    });

    const unsubClients = subscribeClients(user.uid, (list) => {
      setClients(list);
      setDataLoading(false);
    });
    const unsubCampaigns = subscribeCampaigns(user.uid, (list) => {
      setCampaigns(list);
      setDataLoading(false);
    });
    const unsubMeta = subscribeAdAccounts('meta', user.uid, setMetaAccounts);
    const unsubGoogle = subscribeAdAccounts('google', user.uid, setGoogleAccounts);
    const unsubUsage = subscribeCurrentUsagePeriod(user.uid, setUsagePeriod);
    const unsubTx = subscribeUsageTransactions(user.uid, setUsageTransactions);
    const unsubPayments = subscribePaymentRecords(user.uid, setPaymentRecords);
    const unsubPlans = subscribePlanConfigs(setPlanConfigs);
    const unsubPacks = subscribeCreditPackages(setCreditPackages);

    void (async () => {
      try {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/admin/me', {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        if (res.ok && active) {
          const json = (await res.json()) as { isAdmin?: boolean };
          setIsAdmin(Boolean(json.isAdmin));
        }
      } catch {
        if (active) setIsAdmin(false);
      }
    })();

    return () => {
      active = false;
      unsubProfile();
      unsubClients();
      unsubCampaigns();
      unsubMeta();
      unsubGoogle();
      unsubUsage();
      unsubTx();
      unsubPayments();
      unsubPlans();
      unsubPacks();
    };
  }, [user]);

  const effectivePlanId: PlanId = userProfile?.plan || 'starter';

  const effectivePlanLimits: PlanDefinition = useMemo(() => {
    const base = DEFAULT_PLAN_DEFINITIONS[effectivePlanId] || DEFAULT_PLAN_DEFINITIONS.starter;
    const override = planConfigs[effectivePlanId];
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
      ngnMonthly: override.ngnMonthly !== undefined ? override.ngnMonthly : base.ngnMonthly,
      ngnAnnual: override.ngnAnnual !== undefined ? override.ngnAnnual : base.ngnAnnual,
      usdMonthly: override.usdMonthly !== undefined ? override.usdMonthly : base.usdMonthly,
      usdAnnual: override.usdAnnual !== undefined ? override.usdAnnual : base.usdAnnual,
    };
  }, [effectivePlanId, planConfigs]);

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-50 dark:bg-[#0B0D11]">
        <div className="text-sm text-zinc-500 dark:text-zinc-400">Loading AdPilot AI...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <ErrorBoundary>
        <Toaster position="bottom-right" richColors />
        <AuthGate />
      </ErrorBoundary>
    );
  }

  const activeCampaign = campaigns.find((c) => c.id === activeCampaignId) || null;
  const activeClient = activeCampaign
    ? clients.find((cl) => cl.id === activeCampaign.clientId)
    : undefined;

  const navItems: Array<{
    id: ActiveSection;
    label: string;
    icon: typeof LayoutDashboard;
  }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'clients', label: 'Clients', icon: Briefcase },
    { id: 'builder', label: 'New Campaign', icon: Rocket },
    { id: 'accounts', label: 'Ad Accounts', icon: Link2 },
    { id: 'billing', label: 'Billing & Usage', icon: CreditCard },
    ...(isAdmin ? [{ id: 'admin' as const, label: 'Admin Controls', icon: Shield }] : []),
  ];

  const breadcrumbLabel =
    section === 'dashboard'
      ? 'Workspace / Dashboard'
      : section === 'clients'
        ? 'Workspace / Clients'
        : section === 'builder'
          ? 'Workspace / Campaign Builder'
          : section === 'accounts'
            ? 'Workspace / Ad Accounts'
            : section === 'billing'
              ? 'Workspace / Billing & Usage'
              : section === 'admin'
                ? 'Workspace / Admin Controls'
                : `Campaigns / ${activeCampaign?.clientName || 'Review'}`;

  const navigate = (next: ActiveSection) => {
    setSection(next);
    setMobileNavOpen(false);
  };

  return (
    <ErrorBoundary>
      <Toaster position="bottom-right" richColors theme={darkMode ? 'dark' : 'light'} />
      <div className="min-h-screen flex bg-zinc-50 dark:bg-[#0B0D11] text-zinc-900 dark:text-zinc-100">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#0F1218]">
          <div className="h-14 px-5 flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800/80">
            <span className="font-display text-base font-semibold tracking-tight text-zinc-900 dark:text-zinc-50 whitespace-nowrap">
              AdPilot AI
            </span>
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              {effectivePlanLimits.name}
            </span>
          </div>

          <nav className="flex-1 p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive =
                section === item.id || (section === 'review' && item.id === 'dashboard');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'bg-zinc-100 dark:bg-zinc-800/80 text-zinc-900 dark:text-zinc-50'
                      : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-900 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="p-3 border-t border-zinc-200 dark:border-zinc-800/80 space-y-2">
            <div className="flex items-center gap-2.5 px-2 py-1.5">
              {!avatarFailed ? (
                <img
                  src={user.photoURL || '/src/assets/images/strategist_avatar_1795794135430.jpg'}
                  alt={user.displayName || 'Workspace user'}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="h-8 w-8 rounded-full object-cover border border-zinc-200 dark:border-zinc-800 shrink-0"
                />
              ) : (
                <div className="h-8 w-8 rounded-full bg-zinc-200 dark:bg-zinc-800 flex items-center justify-center text-xs font-semibold shrink-0">
                  {(user.displayName || user.email || 'A').slice(0, 1).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium truncate text-zinc-900 dark:text-zinc-100">
                  {user.displayName || 'Strategist'}
                </div>
                <div className="text-[11px] truncate text-zinc-500 dark:text-zinc-400">
                  {user.email}
                </div>
              </div>
              <button
                type="button"
                onClick={() => signOut(auth)}
                aria-label="Sign out"
                className="p-1.5 text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div
              className="fixed inset-0 bg-black/40"
              onClick={() => setMobileNavOpen(false)}
            />
            <div className="relative w-64 max-w-[80vw] bg-white dark:bg-[#0F1218] h-full border-r border-zinc-200 dark:border-zinc-800 flex flex-col">
              <div className="h-14 px-4 flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800">
                <span className="font-display text-base font-semibold">AdPilot AI</span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  className="p-1.5 text-zinc-500"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <nav className="flex-1 p-3 space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate(item.id)}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Icon className="h-4 w-4" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
              <div className="p-3 border-t border-zinc-200 dark:border-zinc-800">
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => signOut(auth)}
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Main Viewport */}
        <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
          <header className="h-14 px-4 sm:px-8 border-b border-zinc-200 dark:border-zinc-800/80 bg-white/80 dark:bg-[#0F1218]/80 backdrop-blur-xs sticky top-0 z-30 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="lg:hidden p-1.5 text-zinc-600 dark:text-zinc-300"
                aria-label="Open menu"
              >
                <Menu className="h-5 w-5" />
              </button>
              <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">
                {breadcrumbLabel}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setDarkMode((prev) => !prev)}
                aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
                className="h-8 w-8 rounded-md border border-zinc-200 dark:border-zinc-800 flex items-center justify-center text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
              >
                {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
              <Button
                variant="accent"
                size="sm"
                onClick={() => {
                  setPreselectedClientId(null);
                  navigate('builder');
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                New Campaign
              </Button>
            </div>
          </header>

          <main className="flex-1 p-4 sm:p-8 max-w-[1240px] w-full mx-auto">
            {section === 'dashboard' && (
              <DashboardView
                clients={clients}
                campaigns={campaigns}
                loading={dataLoading}
                planLimits={effectivePlanLimits}
                usagePeriod={usagePeriod}
                onNewCampaign={() => {
                  setPreselectedClientId(null);
                  navigate('builder');
                }}
                onNewClient={() => navigate('clients')}
                onOpenCampaign={(id) => {
                  setActiveCampaignId(id);
                  navigate('review');
                }}
                onNavigateBilling={() => navigate('billing')}
              />
            )}

            {section === 'clients' && (
              <ClientsView
                userId={user.uid}
                planLimits={effectivePlanLimits}
                clients={clients}
                onStartCampaignForClient={(clientId) => {
                  setPreselectedClientId(clientId);
                  navigate('builder');
                }}
                onNavigateBilling={() => navigate('billing')}
              />
            )}

            {section === 'builder' && (
              <CampaignBuilderView
                userId={user.uid}
                userProfile={userProfile}
                planLimits={effectivePlanLimits}
                usagePeriod={usagePeriod}
                clients={clients}
                metaAccounts={metaAccounts}
                googleAccounts={googleAccounts}
                initialClientId={preselectedClientId}
                onCampaignReady={(campaignId) => {
                  setActiveCampaignId(campaignId);
                  navigate('review');
                }}
                onNavigateBilling={() => navigate('billing')}
              />
            )}

            {section === 'review' && activeCampaign && (
              <CampaignReviewView
                userId={user.uid}
                userProfile={userProfile}
                planLimits={effectivePlanLimits}
                usagePeriod={usagePeriod}
                campaign={activeCampaign}
                clientRecord={activeClient}
                metaAccounts={metaAccounts}
                googleAccounts={googleAccounts}
                onBack={() => navigate('dashboard')}
                onNavigateAdAccounts={() => navigate('accounts')}
                onNavigateBilling={() => navigate('billing')}
              />
            )}

            {section === 'review' && !activeCampaign && (
              <DashboardView
                clients={clients}
                campaigns={campaigns}
                loading={dataLoading}
                planLimits={effectivePlanLimits}
                usagePeriod={usagePeriod}
                onNewCampaign={() => navigate('builder')}
                onNewClient={() => navigate('clients')}
                onOpenCampaign={(id) => {
                  setActiveCampaignId(id);
                  navigate('review');
                }}
                onNavigateBilling={() => navigate('billing')}
              />
            )}

            {section === 'accounts' && (
              <AdAccountsView
                userId={user.uid}
                planLimits={effectivePlanLimits}
                metaAccounts={metaAccounts}
                googleAccounts={googleAccounts}
                onNavigateBilling={() => navigate('billing')}
              />
            )}

            {section === 'billing' && (
              <BillingView
                userId={user.uid}
                userEmail={user.email || ''}
                userProfile={userProfile}
                planLimits={effectivePlanLimits}
                planConfigs={planConfigs}
                creditPackages={creditPackages}
                usagePeriod={usagePeriod}
                usageTransactions={usageTransactions}
                paymentRecords={paymentRecords}
                clients={clients}
                metaAccounts={metaAccounts}
                googleAccounts={googleAccounts}
              />
            )}

            {section === 'admin' && isAdmin && (
              <AdminView planConfigs={planConfigs} creditPackages={creditPackages} />
            )}
          </main>
        </div>
      </div>
    </ErrorBoundary>
  );
}
