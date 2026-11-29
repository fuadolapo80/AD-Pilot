import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Loader2, Play } from 'lucide-react';
import { toast } from 'sonner';
import {
  isValidCurrencyCode,
  resolveCountriesList,
  resolveCountry,
  resolveCountryIso2,
  SUPPORTED_CURRENCIES,
  type PlanDefinition,
} from '../../shared/plans';
import { auth } from '../lib/firebase';
import {
  commitCampaignCredit,
  createCampaignRecord,
  createClientRecord,
  releaseCampaignCredit,
  reserveCampaignCredit,
  saveGeneratedAsset,
  updateCampaignRecord,
} from '../lib/firestoreService';
import type {
  AdCopyBundle,
  BusinessAnalysis,
  CampaignObjective,
  ClientRecord,
  ConnectedAdAccount,
  CreativeConceptsBundle,
  PersonasAndStrategy,
  UsagePeriodRecord,
  UserProfile,
} from '../types/adpilot';
import { CountryMultiSelect, CountrySelect } from './CountrySelector';
import { Button, Input, Select, Surface } from './ui';

interface CampaignBuilderViewProps {
  userId: string;
  userProfile: UserProfile | null;
  planLimits: PlanDefinition;
  usagePeriod: UsagePeriodRecord | null;
  clients: ClientRecord[];
  metaAccounts?: ConnectedAdAccount[];
  googleAccounts?: ConnectedAdAccount[];
  initialClientId?: string | null;
  onCampaignReady: (campaignId: string) => void;
  onNavigateBilling: () => void;
}

type StageStatus = 'idle' | 'running' | 'done' | 'error';

export function CampaignBuilderView({
  userId,
  userProfile,
  planLimits,
  usagePeriod,
  clients,
  metaAccounts = [],
  googleAccounts = [],
  initialClientId,
  onCampaignReady,
  onNavigateBilling,
}: CampaignBuilderViewProps) {
  const [clientMode, setClientMode] = useState<'existing' | 'new'>(
    clients.length > 0 ? 'existing' : 'new'
  );
  const [selectedClientId, setSelectedClientId] = useState(
    initialClientId || clients[0]?.id || ''
  );

  // Inline new client fields (no default United States)
  const [businessName, setBusinessName] = useState('');
  const [website, setWebsite] = useState('');
  const [industry, setIndustry] = useState('');
  const [country, setCountry] = useState('');
  const [countryError, setCountryError] = useState<string | null>(null);

  // Campaign parameters & international targeting/currency
  const [objective, setObjective] = useState<CampaignObjective>('Leads');
  const [budget, setBudget] = useState('');
  const [currency, setCurrency] = useState('');
  const [targetCountries, setTargetCountries] = useState<string[]>([]);
  const [targetCountriesError, setTargetCountriesError] = useState<string | null>(null);

  // 3-Stage AI Pipeline Progress
  const [isGenerating, setIsGenerating] = useState(false);
  const [stage1, setStage1] = useState<StageStatus>('idle');
  const [stage2, setStage2] = useState<StageStatus>('idle');
  const [stage3, setStage3] = useState<StageStatus>('idle');
  const [pipelineError, setPipelineError] = useState<string | null>(null);

  // Collect connected ad account currencies for explicit selection without defaulting to USD
  const connectedAccountCurrencies = useMemo(() => {
    const seen = new Map<string, string>();
    for (const acc of [...metaAccounts, ...googleAccounts]) {
      if (isValidCurrencyCode(acc.currency)) {
        const code = acc.currency.trim().toUpperCase();
        if (!seen.has(code)) {
          seen.set(code, `${code} (${acc.accountName})`);
        }
      }
    }
    return seen;
  }, [metaAccounts, googleAccounts]);

  const currencyChoices = useMemo(() => {
    const out = SUPPORTED_CURRENCIES.map((c) => ({
      code: c.code,
      label: `${c.code} — ${c.name} (${c.symbol})`,
    }));
    for (const [code, label] of connectedAccountCurrencies.entries()) {
      if (!out.some((item) => item.code === code)) {
        out.unshift({ code, label });
      }
    }
    return out;
  }, [connectedAccountCurrencies]);

  // If connected ad accounts share a single explicit valid currency and user has not chosen one yet, initialize it
  useEffect(() => {
    if (!currency && connectedAccountCurrencies.size === 1) {
      const [onlyCode] = Array.from(connectedAccountCurrencies.keys());
      if (onlyCode) setCurrency(onlyCode);
    }
  }, [currency, connectedAccountCurrencies]);

  useEffect(() => {
    if (initialClientId) {
      setClientMode('existing');
      setSelectedClientId(initialClientId);
    } else if (clients.length > 0 && !selectedClientId) {
      setSelectedClientId(clients[0].id);
    }
  }, [initialClientId, clients, selectedClientId]);

  // Pre-seed targetCountries from the selected client's operating country (never defaulting to US)
  useEffect(() => {
    if (clientMode === 'existing' && selectedClientId) {
      const client = clients.find((c) => c.id === selectedClientId);
      const iso = resolveCountryIso2(client?.country);
      if (iso && targetCountries.length === 0) {
        setTargetCountries([iso]);
      }
    }
  }, [clientMode, selectedClientId, clients, targetCountries.length]);

  const totalAllowance = usagePeriod
    ? usagePeriod.campaignLimit + usagePeriod.bonusCredits
    : planLimits.campaignsPerMonth;
  const usedCount = usagePeriod ? usagePeriod.campaignsUsed + usagePeriod.campaignsReserved : 0;
  const remainingCredits = Math.max(0, totalAllowance - usedCount);
  const usagePercent =
    totalAllowance > 0 ? Math.min(100, Math.round((usedCount / totalAllowance) * 100)) : 100;
  const isRestrictedBilling = userProfile?.billingStatus === 'restricted';

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setPipelineError(null);

    if (isRestrictedBilling) {
      toast.error('Your account billing is currently restricted. Resolve billing before generating campaigns.');
      onNavigateBilling();
      return;
    }

    if (remainingCredits <= 0) {
      toast.error('Monthly campaign quota exhausted. Upgrade your plan or purchase credit packs.');
      onNavigateBilling();
      return;
    }

    if (!isValidCurrencyCode(currency)) {
      toast.error('Select a valid budget currency (e.g., NGN, USD, GBP, EUR) before generating.');
      return;
    }
    const cleanCurrency = currency.trim().toUpperCase();

    const parsedBudget = Number(budget);
    if (!Number.isFinite(parsedBudget) || parsedBudget < 1) {
      toast.error(`Monthly budget in ${cleanCurrency} must be at least 1.`);
      return;
    }

    const { validCodes, invalidEntries } = resolveCountriesList(targetCountries);
    if (invalidEntries.length > 0) {
      const msg = `Unrecognized target country entries: ${invalidEntries.join(', ')}`;
      setTargetCountriesError(msg);
      toast.error(msg);
      return;
    }
    if (validCodes.length === 0) {
      const msg = 'Select at least one target advertising country.';
      setTargetCountriesError(msg);
      toast.error(msg);
      return;
    }
    setTargetCountriesError(null);

    let targetClient: {
      id: string;
      businessName: string;
      website: string;
      industry: string;
      country: string;
    };

    // Validate new client country before touching credits or backend
    let resolvedNewClientCountry = '';
    if (clientMode === 'new' || clients.length === 0) {
      if (clients.length >= planLimits.maxClients) {
        toast.error(
          `Client limit reached (${clients.length}/${planLimits.maxClients} on ${planLimits.name}). Upgrade your plan or select an existing client.`
        );
        return;
      }
      if (!businessName.trim() || !website.trim() || !industry.trim()) {
        toast.error('Please complete business name, website URL, and industry.');
        return;
      }
      const resolvedCountry = resolveCountry(country);
      if (!resolvedCountry) {
        const msg = country.trim()
          ? `Could not resolve "${country}" to a valid ISO 3166-1 country.`
          : 'Select the client operating country.';
        setCountryError(msg);
        toast.error(msg);
        return;
      }
      setCountryError(null);
      resolvedNewClientCountry = resolvedCountry.name;
    } else {
      const found = clients.find((c) => c.id === selectedClientId);
      if (!found) {
        toast.error('Please select a valid client.');
        return;
      }
      if (!resolveCountry(found.country)) {
        toast.error(`Client "${found.businessName}" has an unrecognized country "${found.country}". Update it in Clients first.`);
        return;
      }
    }

    setIsGenerating(true);
    setStage1('running');
    setStage2('idle');
    setStage3('idle');

    let creditReserved = false;
    let createdCampaignId: string | undefined;

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Authentication session expired. Please sign in again.');
      }

      if (clientMode === 'new' || clients.length === 0) {
        const normalizedSite =
          website.startsWith('http://') || website.startsWith('https://')
            ? website.trim()
            : `https://${website.trim()}`;
        const newId = await createClientRecord({
          userId,
          businessName: businessName.trim(),
          website: normalizedSite,
          industry: industry.trim(),
          country: resolvedNewClientCountry,
        });
        targetClient = {
          id: newId,
          businessName: businessName.trim(),
          website: normalizedSite,
          industry: industry.trim(),
          country: resolvedNewClientCountry,
        };
      } else {
        const found = clients.find((c) => c.id === selectedClientId)!;
        targetClient = found;
      }

      // Reserve 1 campaign credit atomically BEFORE running AI stages
      const planId = userProfile?.plan || 'starter';
      await reserveCampaignCredit({ userId, plan: planId });
      creditReserved = true;

      // Issue server-side campaign run token grouping the 3 stages
      const runRes = await fetch('/api/ai/start-campaign-run', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      const runJson = await runRes.json();
      if (!runRes.ok || !runJson.runToken) {
        throw new Error(runJson.error || 'Could not start AI generation run.');
      }
      const runToken = runJson.runToken as string;

      // Create initial Draft campaign in Firestore with explicit currency & targetCountries
      const campaignId = await createCampaignRecord({
        userId,
        clientId: targetClient.id,
        clientName: targetClient.businessName,
        website: targetClient.website,
        objective,
        budget: parsedBudget,
        currency: cleanCurrency,
        targetCountries: validCodes,
        status: 'draft',
      });
      createdCampaignId = campaignId;

      // Stage 1: Business Analyzer
      const res1 = await fetch('/api/ai/analyze-business', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          website: targetClient.website,
          businessName: targetClient.businessName,
          industry: targetClient.industry,
          country: targetClient.country,
          runToken,
        }),
      });
      const json1 = await res1.json();
      if (!res1.ok || !json1.analysis) {
        throw new Error(json1.error || 'Business analysis failed.');
      }
      const analysis = json1.analysis as BusinessAnalysis;
      await saveGeneratedAsset({
        userId,
        campaignId,
        assetType: 'business_analysis',
        content: analysis,
      });
      setStage1('done');
      setStage2('running');

      // Stage 2: Campaign Strategist
      const res2 = await fetch('/api/ai/generate-strategy', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          businessAnalysis: analysis,
          website: targetClient.website,
          clientName: targetClient.businessName,
          objective,
          budget: parsedBudget,
          currency: cleanCurrency,
          country: targetClient.country,
          targetCountries: validCodes,
          runToken,
        }),
      });
      const json2 = await res2.json();
      if (!res2.ok || !json2.strategy) {
        throw new Error(json2.error || 'Campaign strategy generation failed.');
      }
      const strategy = json2.strategy as PersonasAndStrategy;
      await saveGeneratedAsset({
        userId,
        campaignId,
        assetType: 'personas_strategy',
        content: strategy,
      });
      setStage2('done');
      setStage3('running');

      // Stage 3: Copy & Creative Generator
      const res3 = await fetch('/api/ai/generate-copy', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          businessAnalysis: analysis,
          strategy,
          clientName: targetClient.businessName,
          objective,
          runToken,
        }),
      });
      const json3 = await res3.json();
      if (!res3.ok || !json3.adCopy || !json3.creativeConcepts) {
        throw new Error(json3.error || 'Ad copy and creative concept generation failed.');
      }
      await Promise.all([
        saveGeneratedAsset({
          userId,
          campaignId,
          assetType: 'ad_copy',
          content: json3.adCopy as AdCopyBundle,
        }),
        saveGeneratedAsset({
          userId,
          campaignId,
          assetType: 'creative_concepts',
          content: json3.creativeConcepts as CreativeConceptsBundle,
        }),
        updateCampaignRecord(campaignId, { status: 'ready' }),
      ]);

      // Commit reserved campaign credit only on full completion
      await commitCampaignCredit({ userId, campaignId });
      creditReserved = false;

      setStage3('done');
      toast.success('Campaign blueprint, copy library, and creatives generated (1 campaign credit used).');
      onCampaignReady(campaignId);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Generation failed.';
      if (creditReserved) {
        try {
          await releaseCampaignCredit({
            userId,
            campaignId: createdCampaignId,
            reason: message,
          });
        } catch {
          // Best-effort release
        }
      }
      setPipelineError(message);
      setStage1((prev) => (prev === 'running' ? 'error' : prev));
      setStage2((prev) => (prev === 'running' ? 'error' : prev));
      setStage3((prev) => (prev === 'running' ? 'error' : prev));
      toast.error(message);
    } finally {
      setIsGenerating(false);
    }
  };

  const stages = [
    {
      num: '01',
      title: 'Business Analyzer',
      desc: 'Extracts services, products, offers, benefits, USP, location, and ideal buyer from the live URL.',
      status: stage1,
    },
    {
      num: '02',
      title: 'Campaign Strategist',
      desc: 'Generates 3 customer personas, funnel budget allocation, Meta Ad Sets, and Google Keyword Ad Groups.',
      status: stage2,
    },
    {
      num: '03',
      title: 'Copy & Creative Engine',
      desc: 'Produces 55+ copy variations across 5 persuasion styles plus Static, Carousel, UGC, Video, and Reels briefs.',
      status: stage3,
    },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            Campaign Builder
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Select a client or enter a website URL to generate a complete Meta Ads and Google Ads
            launch package (consumes 1 campaign credit upon completion).
          </p>
        </div>
        <div className="text-right shrink-0 space-y-1">
          <div className="text-xs font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
            {usedCount}/{totalAllowance} monthly campaigns used · {remainingCredits} remaining
          </div>
          <div className="w-48 h-1.5 bg-zinc-200 dark:bg-zinc-800 rounded-full overflow-hidden ml-auto">
            <div
              className={`h-full transition-all ${
                usagePercent >= 100
                  ? 'bg-red-600'
                  : usagePercent >= 85
                    ? 'bg-amber-500'
                    : 'bg-indigo-600'
              }`}
              style={{ width: `${usagePercent}%` }}
            />
          </div>
        </div>
      </div>

      {usagePercent >= 70 && (
        <Surface
          className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            usagePercent >= 100
              ? 'border-red-300 dark:border-red-900/70'
              : 'border-amber-300 dark:border-amber-800/70'
          }`}
        >
          <div className="flex items-start gap-2.5 text-xs">
            <AlertTriangle
              className={`h-4 w-4 shrink-0 mt-0.5 ${
                usagePercent >= 100 ? 'text-red-600' : 'text-amber-600'
              }`}
            />
            <div>
              <span className="font-medium text-zinc-900 dark:text-zinc-100">
                {usagePercent >= 100
                  ? 'Monthly campaign quota exhausted (100%)'
                  : usagePercent >= 85
                    ? `Approaching monthly quota limit (${usagePercent}% used)`
                    : `70%+ monthly campaign quota used (${usagePercent}%)`}
              </span>
              <p className="text-zinc-600 dark:text-zinc-400">
                {usagePercent >= 100
                  ? 'Upgrade your subscription tier or add an extra campaign credit pack to continue launching campaigns.'
                  : `You have ${remainingCredits} campaign credit(s) left this billing period on the ${planLimits.name} plan.`}
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={onNavigateBilling} className="shrink-0">
            {usagePercent >= 100 ? 'Upgrade or Buy Credits' : 'Manage Plan'}
          </Button>
        </Surface>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Surface className="lg:col-span-7 p-6">
          <form onSubmit={handleGenerate} className="space-y-6">
            <div className="flex items-center justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800 pb-4">
              <span className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Client &amp; Campaign Setup
              </span>
              {clients.length > 0 && (
                <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-900 rounded-md">
                  <button
                    type="button"
                    onClick={() => setClientMode('existing')}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                      clientMode === 'existing'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    Existing Client
                  </button>
                  <button
                    type="button"
                    onClick={() => setClientMode('new')}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                      clientMode === 'new'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    New Client
                  </button>
                </div>
              )}
            </div>

            {clientMode === 'existing' && clients.length > 0 ? (
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Select Client
                </label>
                <Select
                  value={selectedClientId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedClientId(nextId);
                    const cl = clients.find((item) => item.id === nextId);
                    const iso = resolveCountryIso2(cl?.country);
                    if (iso) {
                      setTargetCountries([iso]);
                      setTargetCountriesError(null);
                    } else {
                      setTargetCountries([]);
                    }
                  }}
                  disabled={isGenerating}
                >
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.businessName} — {c.website} ({c.country})
                    </option>
                  ))}
                </Select>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Business Name
                  </label>
                  <Input
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="Veloce Coffee Roasters"
                    disabled={isGenerating}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Website URL
                  </label>
                  <Input
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    placeholder="https://example.com"
                    disabled={isGenerating}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Industry
                  </label>
                  <Input
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value)}
                    placeholder="B2B SaaS / E-commerce / Local Service"
                    disabled={isGenerating}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Operating Country
                  </label>
                  <CountrySelect
                    value={country}
                    onChange={(nextCountry) => {
                      setCountry(nextCountry);
                      setCountryError(null);
                      const iso = resolveCountryIso2(nextCountry);
                      if (iso && targetCountries.length === 0) {
                        setTargetCountries([iso]);
                        setTargetCountriesError(null);
                      }
                    }}
                    disabled={isGenerating}
                    error={countryError}
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
              <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Target Advertising Countries
              </label>
              <CountryMultiSelect
                selectedCodes={targetCountries}
                onChange={(codes) => {
                  setTargetCountries(codes);
                  setTargetCountriesError(null);
                }}
                disabled={isGenerating}
                error={targetCountriesError}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-zinc-200 dark:border-zinc-800">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Campaign Objective
                </label>
                <Select
                  value={objective}
                  onChange={(e) => setObjective(e.target.value as CampaignObjective)}
                  disabled={isGenerating}
                >
                  <option value="Leads">Leads</option>
                  <option value="Sales">Sales</option>
                  <option value="Website Traffic">Website Traffic</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Ad Account Currency
                </label>
                <Select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  disabled={isGenerating}
                  required
                >
                  <option value="">Select currency...</option>
                  {currencyChoices.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Monthly Budget {currency ? `(${currency})` : ''}
                </label>
                <Input
                  type="number"
                  min={1}
                  max={100000000}
                  step="any"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  placeholder={currency === 'NGN' ? '150000' : '1500'}
                  className="font-mono tabular-nums"
                  disabled={isGenerating}
                  required
                />
              </div>
            </div>

            {pipelineError && (
              <div
                className="p-3 rounded-md border border-red-200 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300"
                role="alert"
              >
                {pipelineError}
              </div>
            )}

            <div className="flex items-center justify-between pt-2 gap-4">
              <span className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                Estimated daily spend:{' '}
                {Math.round((Number(budget) || 0) / 30).toLocaleString()}{' '}
                {currency || '(select currency)'}/day
              </span>
              <Button
                type="submit"
                variant="accent"
                size="lg"
                disabled={isGenerating || remainingCredits <= 0 || isRestrictedBilling}
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Generating Architecture...
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4" />
                    Generate Campaign
                  </>
                )}
              </Button>
            </div>
          </form>
        </Surface>

        <Surface className="lg:col-span-5 p-6 space-y-5">
          <div className="space-y-1">
            <h2 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              AI Execution Pipeline
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Three specialized modules run sequentially under one atomic credit reservation. If any
              stage fails, your credit is released automatically.
            </p>
          </div>

          <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border-t border-zinc-200 dark:border-zinc-800">
            {stages.map((st) => (
              <div key={st.num} className="py-4 flex items-start gap-3">
                <div className="w-7 h-7 rounded-md border border-zinc-200 dark:border-zinc-800 flex items-center justify-center shrink-0 text-xs font-mono text-zinc-700 dark:text-zinc-300">
                  {st.status === 'running' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600 dark:text-indigo-400" />
                  ) : st.status === 'done' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    st.num
                  )}
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    {st.title}
                  </div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                    {st.desc}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </Surface>
      </div>
    </div>
  );
}
