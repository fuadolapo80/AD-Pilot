import React, { useEffect, useState } from 'react';
import { Check, Loader2, Play } from 'lucide-react';
import { toast } from 'sonner';
import { auth } from '../lib/firebase';
import {
  createCampaignRecord,
  createClientRecord,
  saveGeneratedAsset,
  updateCampaignRecord,
} from '../lib/firestoreService';
import type {
  AdCopyBundle,
  BusinessAnalysis,
  CampaignObjective,
  ClientRecord,
  CreativeConceptsBundle,
  PersonasAndStrategy,
} from '../types/adpilot';
import { Button, Input, Select, Surface } from './ui';

interface CampaignBuilderViewProps {
  userId: string;
  clients: ClientRecord[];
  initialClientId?: string | null;
  onCampaignReady: (campaignId: string) => void;
}

type StageStatus = 'idle' | 'running' | 'done' | 'error';

export function CampaignBuilderView({
  userId,
  clients,
  initialClientId,
  onCampaignReady,
}: CampaignBuilderViewProps) {
  const [clientMode, setClientMode] = useState<'existing' | 'new'>(
    clients.length > 0 ? 'existing' : 'new'
  );
  const [selectedClientId, setSelectedClientId] = useState(
    initialClientId || clients[0]?.id || ''
  );

  // Inline new client fields
  const [businessName, setBusinessName] = useState('');
  const [website, setWebsite] = useState('');
  const [industry, setIndustry] = useState('');
  const [country, setCountry] = useState('United States');

  // Campaign parameters
  const [objective, setObjective] = useState<CampaignObjective>('Leads');
  const [budget, setBudget] = useState('3500');

  // 3-Stage AI Pipeline Progress
  const [isGenerating, setIsGenerating] = useState(false);
  const [stage1, setStage1] = useState<StageStatus>('idle');
  const [stage2, setStage2] = useState<StageStatus>('idle');
  const [stage3, setStage3] = useState<StageStatus>('idle');
  const [pipelineError, setPipelineError] = useState<string | null>(null);

  useEffect(() => {
    if (initialClientId) {
      setClientMode('existing');
      setSelectedClientId(initialClientId);
    } else if (clients.length > 0 && !selectedClientId) {
      setSelectedClientId(clients[0].id);
    }
  }, [initialClientId, clients, selectedClientId]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setPipelineError(null);

    const parsedBudget = Number(budget);
    if (!Number.isFinite(parsedBudget) || parsedBudget < 100) {
      toast.error('Monthly budget must be at least $100.');
      return;
    }

    let targetClient: {
      id: string;
      businessName: string;
      website: string;
      industry: string;
      country: string;
    };

    setIsGenerating(true);
    setStage1('running');
    setStage2('idle');
    setStage3('idle');

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Authentication session expired. Please sign in again.');
      }

      if (clientMode === 'new' || clients.length === 0) {
        if (!businessName.trim() || !website.trim() || !industry.trim() || !country.trim()) {
          throw new Error('Please complete all new client fields.');
        }
        const normalizedSite =
          website.startsWith('http://') || website.startsWith('https://')
            ? website.trim()
            : `https://${website.trim()}`;
        const newId = await createClientRecord({
          userId,
          businessName: businessName.trim(),
          website: normalizedSite,
          industry: industry.trim(),
          country: country.trim(),
        });
        targetClient = {
          id: newId,
          businessName: businessName.trim(),
          website: normalizedSite,
          industry: industry.trim(),
          country: country.trim(),
        };
      } else {
        const found = clients.find((c) => c.id === selectedClientId);
        if (!found) {
          throw new Error('Please select a valid client.');
        }
        targetClient = found;
      }

      // Create initial Draft campaign in Firestore
      const campaignId = await createCampaignRecord({
        userId,
        clientId: targetClient.id,
        clientName: targetClient.businessName,
        website: targetClient.website,
        objective,
        budget: parsedBudget,
        status: 'draft',
      });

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
          country: targetClient.country,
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

      setStage3('done');
      toast.success('Campaign blueprint, copy library, and creatives generated.');
      onCampaignReady(campaignId);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Generation failed.';
      setPipelineError(message);
      if (stage1 === 'running') setStage1('error');
      if (stage2 === 'running') setStage2('error');
      if (stage3 === 'running') setStage3('error');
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
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
          Campaign Builder
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Select a client or enter a website URL to generate a complete Meta Ads and Google Ads
          launch package.
        </p>
      </div>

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
                  onChange={(e) => setSelectedClientId(e.target.value)}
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
                    Country
                  </label>
                  <Input
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    placeholder="United States"
                    disabled={isGenerating}
                    required
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-zinc-200 dark:border-zinc-800">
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
                  Monthly Budget (USD)
                </label>
                <Input
                  type="number"
                  min={100}
                  max={10000000}
                  step={50}
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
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

            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                Estimated daily spend: ${Math.round((Number(budget) || 0) / 30).toLocaleString()}/day
              </span>
              <Button type="submit" variant="accent" size="lg" disabled={isGenerating}>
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
              Three specialized modules run sequentially and save structured assets to your
              campaign workspace.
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
