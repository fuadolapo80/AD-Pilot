import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, Copy, Download, Loader2, Save, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { auth } from '../lib/firebase';
import {
  deleteCampaignRecord,
  saveGeneratedAsset,
  subscribeCampaignAssets,
  updateCampaignRecord,
} from '../lib/firestoreService';
import type {
  AdCopyBundle,
  BusinessAnalysis,
  CampaignObjective,
  CampaignRecord,
  ConnectedAdAccount,
  CopyStyle,
  CreativeConceptsBundle,
  GeneratedAssetRecord,
  GeneratedAssetType,
  PersonasAndStrategy,
} from '../types/adpilot';
import { Button, Input, Select, Surface, Textarea } from './ui';

interface CampaignReviewViewProps {
  userId: string;
  campaign: CampaignRecord;
  metaAccounts: ConnectedAdAccount[];
  googleAccounts: ConnectedAdAccount[];
  onBack: () => void;
  onNavigateAdAccounts: () => void;
}

type ReviewTab =
  | 'analysis'
  | 'strategy'
  | 'structure'
  | 'copy'
  | 'creatives'
  | 'publish';

const COPY_STYLES: Array<'All' | CopyStyle> = [
  'All',
  'Emotional',
  'Direct Response',
  'Problem/Solution',
  'Benefits Driven',
  'Curiosity',
];

export function CampaignReviewView({
  userId,
  campaign,
  metaAccounts,
  googleAccounts,
  onBack,
  onNavigateAdAccounts,
}: CampaignReviewViewProps) {
  const [activeTab, setActiveTab] = useState<ReviewTab>('analysis');
  const [assets, setAssets] = useState<Record<GeneratedAssetType, GeneratedAssetRecord | undefined>>({
    business_analysis: undefined,
    personas_strategy: undefined,
    ad_copy: undefined,
    creative_concepts: undefined,
  });

  // Editable copies of structured assets
  const [analysisDraft, setAnalysisDraft] = useState<BusinessAnalysis | null>(null);
  const [strategyDraft, setStrategyDraft] = useState<PersonasAndStrategy | null>(null);
  const [copyDraft, setCopyDraft] = useState<AdCopyBundle | null>(null);
  const [creativesDraft, setCreativesDraft] = useState<CreativeConceptsBundle | null>(null);

  // Campaign settings edit state
  const [objective, setObjective] = useState<CampaignObjective>(campaign.objective);
  const [budget, setBudget] = useState<string>(String(campaign.budget));
  const [saving, setSaving] = useState(false);
  const [styleFilter, setStyleFilter] = useState<'All' | CopyStyle>('All');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Publish state
  const [selectedMetaId, setSelectedMetaId] = useState(metaAccounts[0]?.id || '');
  const [selectedGoogleId, setSelectedGoogleId] = useState(googleAccounts[0]?.id || '');
  const [metaMode, setMetaMode] = useState<'PAUSED' | 'ACTIVE'>('PAUSED');
  const [googleMode, setGoogleMode] = useState<'PAUSED' | 'ENABLED'>('PAUSED');
  const [publishingPlatform, setPublishingPlatform] = useState<'meta' | 'google' | null>(null);

  useEffect(() => {
    setObjective(campaign.objective);
    setBudget(String(campaign.budget));
  }, [campaign]);

  useEffect(() => {
    if (!selectedMetaId && metaAccounts[0]?.id) setSelectedMetaId(metaAccounts[0].id);
    if (!selectedGoogleId && googleAccounts[0]?.id) setSelectedGoogleId(googleAccounts[0].id);
  }, [metaAccounts, googleAccounts, selectedMetaId, selectedGoogleId]);

  useEffect(() => {
    return subscribeCampaignAssets(userId, campaign.id, (next) => {
      setAssets(next);
      if (next.business_analysis) setAnalysisDraft(next.business_analysis.content as BusinessAnalysis);
      if (next.personas_strategy) setStrategyDraft(next.personas_strategy.content as PersonasAndStrategy);
      if (next.ad_copy) setCopyDraft(next.ad_copy.content as AdCopyBundle);
      if (next.creative_concepts) setCreativesDraft(next.creative_concepts.content as CreativeConceptsBundle);
    });
  }, [userId, campaign.id]);

  const handleSaveSettings = async () => {
    const parsedBudget = Number(budget);
    if (!Number.isFinite(parsedBudget) || parsedBudget < 100) {
      toast.error('Budget must be at least $100.');
      return;
    }
    setSaving(true);
    try {
      await updateCampaignRecord(campaign.id, { objective, budget: parsedBudget });
      toast.success('Campaign settings saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save campaign settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAsset = async (
    assetType: GeneratedAssetType,
    content: BusinessAnalysis | PersonasAndStrategy | AdCopyBundle | CreativeConceptsBundle
  ) => {
    setSaving(true);
    try {
      await saveGeneratedAsset({
        userId,
        campaignId: campaign.id,
        assetType,
        content,
      });
      toast.success('Edits saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save changes.');
    } finally {
      setSaving(false);
    }
  };

  const copyText = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    toast.success('Copied to clipboard.');
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handlePublishMeta = async () => {
    const account = metaAccounts.find((a) => a.id === selectedMetaId);
    if (!account) {
      toast.error('Connect and select a Meta Ad Account first.');
      setActiveTab('publish');
      return;
    }
    if (!strategyDraft || !copyDraft) {
      toast.error('Campaign assets are still loading.');
      return;
    }
    setPublishingPlatform('meta');
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const firstAdSet = strategyDraft.metaStructure.adSets[0];
      const dailyBudgetUsd = Math.max(10, Math.round((Number(budget) || campaign.budget) / 30));

      const res = await fetch('/api/publish/meta', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          adAccountId: account.accountId,
          encryptedToken: account.encryptedToken,
          campaignName: strategyDraft.metaStructure.campaignName,
          objective,
          dailyBudgetUsd,
          publishMode: metaMode,
          website: campaign.website,
          adSetName: firstAdSet?.name || `${campaign.clientName} Core Ad Set`,
          headline: copyDraft.metaHeadlines[0]?.text || campaign.clientName,
          primaryText: copyDraft.metaPrimaryTexts[0]?.text || analysisDraft?.businessSummary || '',
          description: copyDraft.metaDescriptions[0]?.text || '',
          cta: copyDraft.ctaVariations[0]?.text || 'Learn More',
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Meta Ads publishing failed.');
      }

      const nextStatus =
        campaign.status === 'published_google' || campaign.status === 'published_all'
          ? 'published_all'
          : 'published_meta';
      await updateCampaignRecord(campaign.id, {
        status: nextStatus,
        metaCampaignId: json.campaignId,
      });
      toast.success(`Published to Meta Ads (${metaMode}): ${json.campaignId}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Meta publishing failed.');
    } finally {
      setPublishingPlatform(null);
    }
  };

  const handlePublishGoogle = async () => {
    const account = googleAccounts.find((a) => a.id === selectedGoogleId);
    if (!account) {
      toast.error('Connect and select a Google Ads Account first.');
      setActiveTab('publish');
      return;
    }
    if (!strategyDraft || !copyDraft) {
      toast.error('Campaign assets are still loading.');
      return;
    }
    setPublishingPlatform('google');
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const firstGroup = strategyDraft.googleStructure.adGroups[0];
      const dailyBudgetUsd = Math.max(10, Math.round((Number(budget) || campaign.budget) / 30));

      const res = await fetch('/api/publish/google', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          customerId: account.accountId,
          encryptedToken: account.encryptedToken,
          campaignName: strategyDraft.googleStructure.campaignName,
          dailyBudgetUsd,
          publishMode: googleMode,
          website: campaign.website,
          adGroupName: firstGroup?.name || `${campaign.clientName} Core Search`,
          keywords: (firstGroup?.keywords || [{ text: campaign.clientName, matchType: 'PHRASE' }]).map(
            (kw) => ({
              text: kw.text.slice(0, 80),
              matchType:
                kw.matchType === 'EXACT' || kw.matchType === 'BROAD' ? kw.matchType : 'PHRASE',
            })
          ),
          headlines: copyDraft.googleHeadlines.slice(0, 10).map((h) => h.text.slice(0, 30)),
          descriptions: copyDraft.googleDescriptions.slice(0, 4).map((d) => d.text.slice(0, 90)),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Google Ads publishing failed.');
      }

      const nextStatus =
        campaign.status === 'published_meta' || campaign.status === 'published_all'
          ? 'published_all'
          : 'published_google';
      await updateCampaignRecord(campaign.id, {
        status: nextStatus,
        googleCampaignId: json.campaignId,
      });
      toast.success(`Published to Google Ads (${googleMode}): ${json.campaignId}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Google Ads publishing failed.');
    } finally {
      setPublishingPlatform(null);
    }
  };

  const handleExportPackage = () => {
    const payload = {
      campaign: {
        id: campaign.id,
        clientName: campaign.clientName,
        website: campaign.website,
        objective,
        monthlyBudgetUsd: Number(budget),
        status: campaign.status,
      },
      businessAnalysis: analysisDraft,
      personasAndStrategy: strategyDraft,
      adCopy: copyDraft,
      creativeConcepts: creativesDraft,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${campaign.clientName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-adpilot.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteCampaign = async () => {
    try {
      await deleteCampaignRecord(campaign.id);
      toast.success('Campaign deleted.');
      onBack();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete campaign.');
    }
  };

  const filterByStyle = useMemo(() => {
    return <T extends { style: CopyStyle }>(items: T[]) =>
      styleFilter === 'All' ? items : items.filter((item) => item.style === styleFilter);
  }, [styleFilter]);

  const tabs: Array<{ id: ReviewTab; label: string }> = [
    { id: 'analysis', label: '01. Business Intel' },
    { id: 'strategy', label: '02. Personas & Strategy' },
    { id: 'structure', label: '03. Ad Structures' },
    { id: 'copy', label: '04. Ad Copy Library' },
    { id: 'creatives', label: '05. Creative Concepts' },
    { id: 'publish', label: '06. Publish & Export' },
  ];

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Dashboard
          </button>
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              {campaign.clientName}
            </h1>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              {campaign.website} · {campaign.objective} ·{' '}
              <span className="font-mono tabular-nums">${campaign.budget.toLocaleString()}/mo</span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={handlePublishMeta}
            disabled={publishingPlatform !== null}
          >
            {publishingPlatform === 'meta' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            Publish to Meta
          </Button>
          <Button
            variant="accent"
            size="sm"
            onClick={handlePublishGoogle}
            disabled={publishingPlatform !== null}
          >
            {publishingPlatform === 'google' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            Publish to Google
          </Button>
          <Button variant="ghost" size="sm" onClick={handleDeleteCampaign} aria-label="Delete campaign">
            <Trash2 className="h-3.5 w-3.5 text-zinc-500" />
          </Button>
        </div>
      </div>

      {/* Campaign Settings Strip */}
      <Surface className="p-4 flex flex-col md:flex-row md:items-end gap-4 justify-between">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 flex-1 max-w-xl">
          <div className="space-y-1">
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Objective
            </label>
            <Select
              value={objective}
              onChange={(e) => setObjective(e.target.value as CampaignObjective)}
            >
              <option value="Leads">Leads</option>
              <option value="Sales">Sales</option>
              <option value="Website Traffic">Website Traffic</option>
            </Select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Monthly Budget (USD)
            </label>
            <Input
              type="number"
              min={100}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              className="font-mono tabular-nums"
            />
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={handleSaveSettings} disabled={saving}>
          <Save className="h-3.5 w-3.5" />
          Save Settings
        </Button>
      </Surface>

      {/* Segmented Navigation Tabs */}
      <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-900 rounded-lg overflow-x-auto">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === tab.id
                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: BUSINESS ANALYSIS */}
      {activeTab === 'analysis' && (
        <Surface className="p-6 space-y-6">
          {!analysisDraft ? (
            <div className="text-sm text-zinc-500 dark:text-zinc-400">
              {assets.business_analysis === undefined
                ? 'Loading business intelligence...'
                : 'No business analysis stored for this campaign.'}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    Business Intelligence
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Edit extracted offers, USP, or positioning before launching.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleSaveAsset('business_analysis', analysisDraft)}
                  disabled={saving}
                >
                  <Save className="h-3.5 w-3.5" />
                  Save Analysis
                </Button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="md:col-span-2 space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Business Summary
                  </label>
                  <Textarea
                    value={analysisDraft.businessSummary}
                    onChange={(e) =>
                      setAnalysisDraft({ ...analysisDraft, businessSummary: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Unique Selling Proposition (USP)
                  </label>
                  <Textarea
                    value={analysisDraft.usp}
                    onChange={(e) => setAnalysisDraft({ ...analysisDraft, usp: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Target Customer Profile
                  </label>
                  <Textarea
                    value={analysisDraft.targetCustomer}
                    onChange={(e) =>
                      setAnalysisDraft({ ...analysisDraft, targetCustomer: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Industry
                  </label>
                  <Input
                    value={analysisDraft.industry}
                    onChange={(e) =>
                      setAnalysisDraft({ ...analysisDraft, industry: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Location &amp; Brand Tone
                  </label>
                  <Input
                    value={`${analysisDraft.location} · ${analysisDraft.brandTone}`}
                    onChange={(e) => {
                      const [loc, tone] = e.target.value.split('·').map((s) => s.trim());
                      setAnalysisDraft({
                        ...analysisDraft,
                        location: loc || analysisDraft.location,
                        brandTone: tone || analysisDraft.brandTone,
                      });
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 pt-4 border-t border-zinc-200 dark:border-zinc-800">
                {(
                  [
                    ['Services', 'services'],
                    ['Products', 'products'],
                    ['Offers', 'offers'],
                    ['Key Benefits', 'benefits'],
                  ] as const
                ).map(([label, field]) => (
                  <div key={field} className="space-y-1.5">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      {label} (one per line)
                    </label>
                    <Textarea
                      className="min-h-[120px] text-xs"
                      value={analysisDraft[field].join('\n')}
                      onChange={(e) =>
                        setAnalysisDraft({
                          ...analysisDraft,
                          [field]: e.target.value
                            .split('\n')
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  </div>
                ))}
              </div>
            </>
          )}
        </Surface>
      )}

      {/* TAB 2: PERSONAS & STRATEGY */}
      {activeTab === 'strategy' && (
        <div className="space-y-6">
          {!strategyDraft ? (
            <Surface className="p-6 text-sm text-zinc-500 dark:text-zinc-400">
              Loading personas and funnel strategy...
            </Surface>
          ) : (
            <>
              <Surface className="p-6 space-y-5">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    Funnel &amp; Budget Strategy
                  </h2>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleSaveAsset('personas_strategy', strategyDraft)}
                    disabled={saving}
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save Strategy
                  </Button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-md">
                  <div className="p-4 space-y-1">
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">Meta Ads Allocation</p>
                    <p className="font-mono text-xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                      {strategyDraft.strategy.budgetAllocation.metaPercent}%
                    </p>
                  </div>
                  <div className="p-4 space-y-1">
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">Google Ads Allocation</p>
                    <p className="font-mono text-xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                      {strategyDraft.strategy.budgetAllocation.googlePercent}%
                    </p>
                  </div>
                  <div className="p-4 space-y-1">
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">Creative Testing Reserve</p>
                    <p className="font-mono text-xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                      {strategyDraft.strategy.budgetAllocation.testingPercent}%
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Funnel Recommendation
                    </label>
                    <Textarea
                      value={strategyDraft.strategy.funnelRecommendation}
                      onChange={(e) =>
                        setStrategyDraft({
                          ...strategyDraft,
                          strategy: {
                            ...strategyDraft.strategy,
                            funnelRecommendation: e.target.value,
                          },
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Testing Strategy
                    </label>
                    <Textarea
                      value={strategyDraft.strategy.testingStrategy}
                      onChange={(e) =>
                        setStrategyDraft({
                          ...strategyDraft,
                          strategy: {
                            ...strategyDraft.strategy,
                            testingStrategy: e.target.value,
                          },
                        })
                      }
                    />
                  </div>
                </div>
              </Surface>

              <Surface className="p-6 space-y-5">
                <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  Customer Personas ({strategyDraft.personas.length})
                </h2>
                <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                  {strategyDraft.personas.map((persona, idx) => (
                    <div key={idx} className="py-5 first:pt-0 last:pb-0 space-y-4">
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                            Persona Name
                          </label>
                          <Input
                            value={persona.name}
                            onChange={(e) => {
                              const next = [...strategyDraft.personas];
                              next[idx] = { ...persona, name: e.target.value };
                              setStrategyDraft({ ...strategyDraft, personas: next });
                            }}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                            Segment
                          </label>
                          <Input
                            value={persona.segment}
                            onChange={(e) => {
                              const next = [...strategyDraft.personas];
                              next[idx] = { ...persona, segment: e.target.value };
                              setStrategyDraft({ ...strategyDraft, personas: next });
                            }}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                            Demographics
                          </label>
                          <Input
                            value={persona.demographics}
                            onChange={(e) => {
                              const next = [...strategyDraft.personas];
                              next[idx] = { ...persona, demographics: e.target.value };
                              setStrategyDraft({ ...strategyDraft, personas: next });
                            }}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                        {(
                          [
                            ['Interests', 'interests'],
                            ['Buying Behaviors', 'buyingBehaviors'],
                            ['Pain Points', 'painPoints'],
                            ['Objections', 'objections'],
                            ['Motivators', 'motivators'],
                          ] as const
                        ).map(([title, key]) => (
                          <div key={key} className="space-y-1">
                            <span className="font-medium text-zinc-700 dark:text-zinc-300">
                              {title}
                            </span>
                            <ul className="space-y-1 text-zinc-600 dark:text-zinc-400">
                              {persona[key].map((item, i) => (
                                <li key={i}>· {item}</li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </Surface>
            </>
          )}
        </div>
      )}

      {/* TAB 3: AD STRUCTURES */}
      {activeTab === 'structure' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {!strategyDraft ? (
            <Surface className="lg:col-span-2 p-6 text-sm text-zinc-500">
              Loading campaign structures...
            </Surface>
          ) : (
            <>
              {/* Meta Structure */}
              <Surface className="p-6 space-y-4">
                <div className="flex items-center justify-between gap-3 border-b border-zinc-200 dark:border-zinc-800 pb-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                      Meta Ads Structure
                    </h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {strategyDraft.metaStructure.campaignName} ·{' '}
                      {strategyDraft.metaStructure.objective}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleSaveAsset('personas_strategy', strategyDraft)}
                    disabled={saving}
                  >
                    Save
                  </Button>
                </div>

                <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                  {strategyDraft.metaStructure.adSets.map((adSet, idx) => (
                    <div key={idx} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <Input
                          value={adSet.name}
                          onChange={(e) => {
                            const nextAdSets = [...strategyDraft.metaStructure.adSets];
                            nextAdSets[idx] = { ...adSet, name: e.target.value };
                            setStrategyDraft({
                              ...strategyDraft,
                              metaStructure: { ...strategyDraft.metaStructure, adSets: nextAdSets },
                            });
                          }}
                          className="h-8 font-medium"
                        />
                        <span className="font-mono text-xs tabular-nums text-zinc-500 shrink-0">
                          {adSet.dailyBudgetPercent}% budget
                        </span>
                      </div>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400">
                        Audience: {adSet.targeting} · Placements: {adSet.placements}
                      </p>
                      <div className="pl-4 border-l border-zinc-200 dark:border-zinc-800 space-y-2">
                        {adSet.ads.map((ad, adIdx) => (
                          <div key={adIdx} className="text-xs space-y-0.5">
                            <div className="font-medium text-zinc-900 dark:text-zinc-100">
                              {ad.name} · {ad.format}
                            </div>
                            <div className="text-zinc-600 dark:text-zinc-400">
                              {ad.headline} — {ad.cta}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </Surface>

              {/* Google Structure */}
              <Surface className="p-6 space-y-4">
                <div className="flex items-center justify-between gap-3 border-b border-zinc-200 dark:border-zinc-800 pb-3">
                  <div>
                    <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                      Google Ads Structure
                    </h2>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {strategyDraft.googleStructure.campaignName} ·{' '}
                      {strategyDraft.googleStructure.biddingStrategy}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleSaveAsset('personas_strategy', strategyDraft)}
                    disabled={saving}
                  >
                    Save
                  </Button>
                </div>

                <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                  {strategyDraft.googleStructure.adGroups.map((ag, idx) => (
                    <div key={idx} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                      <Input
                        value={ag.name}
                        onChange={(e) => {
                          const nextGroups = [...strategyDraft.googleStructure.adGroups];
                          nextGroups[idx] = { ...ag, name: e.target.value };
                          setStrategyDraft({
                            ...strategyDraft,
                            googleStructure: {
                              ...strategyDraft.googleStructure,
                              adGroups: nextGroups,
                            },
                          });
                        }}
                        className="h-8 font-medium"
                      />
                      <div className="text-xs text-zinc-600 dark:text-zinc-400">
                        Keywords:{' '}
                        <span className="font-mono">
                          {ag.keywords.map((k) => `[${k.matchType}] ${k.text}`).join(', ')}
                        </span>
                      </div>
                      <div className="text-xs text-zinc-500 dark:text-zinc-500">
                        Negatives: {ag.negativeKeywords.join(', ')}
                      </div>
                      {ag.ads[0] && (
                        <div className="pl-4 border-l border-zinc-200 dark:border-zinc-800 text-xs space-y-1">
                          <div className="font-medium text-indigo-700 dark:text-indigo-400">
                            {ag.ads[0].headline1} | {ag.ads[0].headline2} | {ag.ads[0].headline3}
                          </div>
                          <div className="text-zinc-600 dark:text-zinc-400">
                            {ag.ads[0].description1} {ag.ads[0].description2}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </Surface>
            </>
          )}
        </div>
      )}

      {/* TAB 4: AD COPY LIBRARY */}
      {activeTab === 'copy' && (
        <Surface className="p-6 space-y-6">
          {!copyDraft ? (
            <div className="text-sm text-zinc-500">Loading ad copy assets...</div>
          ) : (
            <>
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800 pb-4">
                <div className="flex flex-wrap items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-900 rounded-md">
                  {COPY_STYLES.map((style) => (
                    <button
                      key={style}
                      type="button"
                      onClick={() => setStyleFilter(style)}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                        styleFilter === style
                          ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900'
                      }`}
                    >
                      {style}
                    </button>
                  ))}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleSaveAsset('ad_copy', copyDraft)}
                  disabled={saving}
                >
                  <Save className="h-3.5 w-3.5" />
                  Save Copy Edits
                </Button>
              </div>

              {(
                [
                  ['Meta Headlines (10)', 'metaHeadlines', 40],
                  ['Meta Primary Texts (10)', 'metaPrimaryTexts', 0],
                  ['Meta Descriptions (5)', 'metaDescriptions', 0],
                  ['Google Search Headlines (10 · max 30 chars)', 'googleHeadlines', 30],
                  ['Google Search Descriptions (10 · max 90 chars)', 'googleDescriptions', 90],
                  ['CTA Variations (10)', 'ctaVariations', 0],
                ] as const
              ).map(([sectionTitle, key, maxChars]) => {
                const list = copyDraft[key];
                const visible = filterByStyle(list);
                return (
                  <div key={key} className="space-y-3 pt-2">
                    <div className="flex items-center justify-between">
                      <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        {sectionTitle}
                      </h3>
                      <span className="text-xs font-mono tabular-nums text-zinc-500">
                        {visible.length} shown
                      </span>
                    </div>

                    <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-md">
                      {visible.map((item, idx) => {
                        const realIdx = list.indexOf(item);
                        const rowId = `${key}_${realIdx}`;
                        const overLimit = maxChars > 0 && item.text.length > maxChars;
                        return (
                          <div
                            key={rowId}
                            className="p-3 flex flex-col sm:flex-row sm:items-center gap-3"
                          >
                            <div className="flex-1 space-y-1">
                              {key === 'metaPrimaryTexts' ? (
                                <Textarea
                                  value={item.text}
                                  onChange={(e) => {
                                    const updated = [...list];
                                    updated[realIdx] = { ...item, text: e.target.value };
                                    setCopyDraft({ ...copyDraft, [key]: updated });
                                  }}
                                  className="min-h-[68px] text-xs"
                                />
                              ) : (
                                <Input
                                  value={item.text}
                                  onChange={(e) => {
                                    const updated = [...list];
                                    updated[realIdx] = { ...item, text: e.target.value };
                                    setCopyDraft({ ...copyDraft, [key]: updated });
                                  }}
                                  className="h-8 text-xs"
                                />
                              )}
                            </div>
                            <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 text-xs">
                              <span className="text-zinc-500 dark:text-zinc-400">
                                {item.style}
                              </span>
                              {maxChars > 0 && (
                                <span
                                  className={`font-mono tabular-nums ${
                                    overLimit
                                      ? 'text-red-600 dark:text-red-400 font-semibold'
                                      : 'text-zinc-500 dark:text-zinc-400'
                                  }`}
                                >
                                  {item.text.length}/{maxChars}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => copyText(rowId, item.text)}
                                className="p-1 text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                                aria-label="Copy text"
                              >
                                {copiedId === rowId ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </Surface>
      )}

      {/* TAB 5: CREATIVE CONCEPTS */}
      {activeTab === 'creatives' && (
        <Surface className="p-6 space-y-6">
          {!creativesDraft ? (
            <div className="text-sm text-zinc-500">Loading creative concepts...</div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800 pb-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    Creative Production Briefs ({creativesDraft.concepts.length})
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Static, Carousel, UGC, Video, and Reels concepts ready for designers or creators.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleSaveAsset('creative_concepts', creativesDraft)}
                  disabled={saving}
                >
                  <Save className="h-3.5 w-3.5" />
                  Save Creatives
                </Button>
              </div>

              <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {creativesDraft.concepts.map((concept, idx) => (
                  <div key={concept.id || idx} className="py-5 first:pt-0 last:pb-0 space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        {concept.title}
                      </div>
                      <span className="text-xs font-mono text-indigo-700 dark:text-indigo-400">
                        {concept.format} · CTA: {concept.cta}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                          Hook
                        </label>
                        <Textarea
                          className="min-h-[72px] text-xs"
                          value={concept.hook}
                          onChange={(e) => {
                            const next = [...creativesDraft.concepts];
                            next[idx] = { ...concept, hook: e.target.value };
                            setCreativesDraft({ concepts: next });
                          }}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                          Story Angle
                        </label>
                        <Textarea
                          className="min-h-[72px] text-xs"
                          value={concept.storyAngle}
                          onChange={(e) => {
                            const next = [...creativesDraft.concepts];
                            next[idx] = { ...concept, storyAngle: e.target.value };
                            setCreativesDraft({ concepts: next });
                          }}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                          Creative Instructions
                        </label>
                        <Textarea
                          className="min-h-[72px] text-xs"
                          value={concept.creativeInstructions}
                          onChange={(e) => {
                            const next = [...creativesDraft.concepts];
                            next[idx] = { ...concept, creativeInstructions: e.target.value };
                            setCreativesDraft({ concepts: next });
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </Surface>
      )}

      {/* TAB 6: PUBLISH & EXPORT */}
      {activeTab === 'publish' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Surface className="p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Meta Ads Publishing
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Creates Campaign and Ad Set directly inside your selected Meta Ad Account.
              </p>
            </div>

            {metaAccounts.length === 0 ? (
              <div className="p-4 rounded-md border border-zinc-200 dark:border-zinc-800 space-y-3">
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  No Meta Ad Account connected yet.
                </p>
                <Button size="sm" variant="outline" onClick={onNavigateAdAccounts}>
                  Connect Meta Account
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Meta Ad Account
                  </label>
                  <Select
                    value={selectedMetaId}
                    onChange={(e) => setSelectedMetaId(e.target.value)}
                  >
                    {metaAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.accountName} ({acc.accountId})
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Initial Status
                  </label>
                  <Select
                    value={metaMode}
                    onChange={(e) => setMetaMode(e.target.value as 'PAUSED' | 'ACTIVE')}
                  >
                    <option value="PAUSED">Save as Draft (Paused)</option>
                    <option value="ACTIVE">Publish Live (Active)</option>
                  </Select>
                </div>
                <Button
                  variant="primary"
                  onClick={handlePublishMeta}
                  disabled={publishingPlatform !== null}
                  className="w-full"
                >
                  {publishingPlatform === 'meta' ? 'Publishing to Meta...' : 'Publish to Meta'}
                </Button>
              </div>
            )}

            {campaign.metaCampaignId && (
              <p className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                Meta Campaign ID: {campaign.metaCampaignId}
              </p>
            )}
          </Surface>

          <Surface className="p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Google Ads Publishing
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Creates Budget, Search Campaign, Ad Group, Keywords, and Responsive Search Ad.
              </p>
            </div>

            {googleAccounts.length === 0 ? (
              <div className="p-4 rounded-md border border-zinc-200 dark:border-zinc-800 space-y-3">
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  No Google Ads Account connected yet.
                </p>
                <Button size="sm" variant="outline" onClick={onNavigateAdAccounts}>
                  Connect Google Ads Account
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Google Ads Customer Account
                  </label>
                  <Select
                    value={selectedGoogleId}
                    onChange={(e) => setSelectedGoogleId(e.target.value)}
                  >
                    {googleAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.accountName} ({acc.accountId})
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Initial Status
                  </label>
                  <Select
                    value={googleMode}
                    onChange={(e) => setGoogleMode(e.target.value as 'PAUSED' | 'ENABLED')}
                  >
                    <option value="PAUSED">Save as Draft (Paused)</option>
                    <option value="ENABLED">Publish Live (Enabled)</option>
                  </Select>
                </div>
                <Button
                  variant="accent"
                  onClick={handlePublishGoogle}
                  disabled={publishingPlatform !== null}
                  className="w-full"
                >
                  {publishingPlatform === 'google'
                    ? 'Publishing to Google...'
                    : 'Publish to Google'}
                </Button>
              </div>
            )}

            {campaign.googleCampaignId && (
              <p className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                Google Resource: {campaign.googleCampaignId}
              </p>
            )}
          </Surface>

          <Surface className="lg:col-span-2 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-0.5">
              <h3 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Export Complete Campaign Blueprint
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Download all structured personas, Meta &amp; Google hierarchies, 55+ copy assets,
                and creative briefs as JSON.
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={handleExportPackage}>
              <Download className="h-3.5 w-3.5" />
              Export JSON
            </Button>
          </Surface>
        </div>
      )}
    </div>
  );
}
