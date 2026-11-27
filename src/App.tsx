import { useEffect, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  Briefcase,
  LayoutDashboard,
  Link2,
  LogOut,
  Menu,
  Moon,
  Plus,
  Rocket,
  Sun,
  X,
} from 'lucide-react';
import { Toaster } from 'sonner';
import { AdAccountsView } from './components/AdAccountsView';
import { AuthGate } from './components/AuthGate';
import { CampaignBuilderView } from './components/CampaignBuilderView';
import { CampaignReviewView } from './components/CampaignReviewView';
import { ClientsView } from './components/ClientsView';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Button } from './components/ui';
import { auth, testFirestoreConnection } from './lib/firebase';
import {
  ensureUserProfile,
  subscribeAdAccounts,
  subscribeCampaigns,
  subscribeClients,
} from './lib/firestoreService';
import type {
  CampaignRecord,
  ClientRecord,
  ConnectedAdAccount,
} from './types/adpilot';

type ActiveSection = 'dashboard' | 'clients' | 'builder' | 'review' | 'accounts';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [section, setSection] = useState<ActiveSection>('dashboard');
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [metaAccounts, setMetaAccounts] = useState<ConnectedAdAccount[]>([]);
  const [googleAccounts, setGoogleAccounts] = useState<ConnectedAdAccount[]>([]);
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
      setUser(nextUser);
      setAuthReady(true);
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
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user) {
      setClients([]);
      setCampaigns([]);
      setMetaAccounts([]);
      setGoogleAccounts([]);
      setDataLoading(false);
      return;
    }

    setDataLoading(true);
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

    return () => {
      unsubClients();
      unsubCampaigns();
      unsubMeta();
      unsubGoogle();
    };
  }, [user]);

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

  const navItems: Array<{
    id: ActiveSection;
    label: string;
    icon: typeof LayoutDashboard;
  }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'clients', label: 'Clients', icon: Briefcase },
    { id: 'builder', label: 'New Campaign', icon: Rocket },
    { id: 'accounts', label: 'Ad Accounts', icon: Link2 },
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
          <div className="h-14 px-5 flex items-center border-b border-zinc-200 dark:border-zinc-800/80">
            <span className="font-display text-base font-semibold tracking-tight text-zinc-900 dark:text-zinc-50 whitespace-nowrap">
              AdPilot AI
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
                onNewCampaign={() => {
                  setPreselectedClientId(null);
                  navigate('builder');
                }}
                onNewClient={() => navigate('clients')}
                onOpenCampaign={(id) => {
                  setActiveCampaignId(id);
                  navigate('review');
                }}
              />
            )}

            {section === 'clients' && (
              <ClientsView
                userId={user.uid}
                clients={clients}
                onStartCampaignForClient={(clientId) => {
                  setPreselectedClientId(clientId);
                  navigate('builder');
                }}
              />
            )}

            {section === 'builder' && (
              <CampaignBuilderView
                userId={user.uid}
                clients={clients}
                initialClientId={preselectedClientId}
                onCampaignReady={(campaignId) => {
                  setActiveCampaignId(campaignId);
                  navigate('review');
                }}
              />
            )}

            {section === 'review' && activeCampaign && (
              <CampaignReviewView
                userId={user.uid}
                campaign={activeCampaign}
                metaAccounts={metaAccounts}
                googleAccounts={googleAccounts}
                onBack={() => navigate('dashboard')}
                onNavigateAdAccounts={() => navigate('accounts')}
              />
            )}

            {section === 'review' && !activeCampaign && (
              <DashboardView
                clients={clients}
                campaigns={campaigns}
                loading={dataLoading}
                onNewCampaign={() => navigate('builder')}
                onNewClient={() => navigate('clients')}
                onOpenCampaign={(id) => {
                  setActiveCampaignId(id);
                  navigate('review');
                }}
              />
            )}

            {section === 'accounts' && (
              <AdAccountsView
                userId={user.uid}
                metaAccounts={metaAccounts}
                googleAccounts={googleAccounts}
              />
            )}
          </main>
        </div>
      </div>
    </ErrorBoundary>
  );
}
