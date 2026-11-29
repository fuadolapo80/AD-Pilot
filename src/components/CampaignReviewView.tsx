import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  ImagePlus,
  Loader2,
  MapPin,
  RefreshCw,
  Save,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  getCurrencyMinDailyBudget,
  getEuRegulatedCountries,
  isValidCurrencyCode,
  resolveCountriesList,
  resolveCountry,
  resolveCountryIso2,
  SUPPORTED_CURRENCIES,
  type PlanDefinition,
} from '../../shared/plans';
import { auth } from '../lib/firebase';
import {
  consumeRegenerationCredit,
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
  ClientRecord,
  ConnectedAdAccount,
  CopyStyle,
  CreativeConceptsBundle,
  GeneratedAssetRecord,
  GeneratedAssetType,
  PersonasAndStrategy,
  UsagePeriodRecord,
  UserProfile,
} from '../types/adpilot';
import { CountryMultiSelect } from './CountrySelector';
import { Button, Input, Select, Surface, Textarea } from './ui';

interface CampaignReviewViewProps {
  userId: string;
  userProfile: UserProfile | null;
  planLimits: PlanDefinition;
  usagePeriod: UsagePeriodRecord | null;
  campaign: CampaignRecord;
  clientRecord?: ClientRecord;
  metaAccounts: ConnectedAdAccount[];
  googleAccounts: ConnectedAdAccount[];
  onBack: () => void;
  onNavigateAdAccounts: () => void;
  onNavigateBilling: () => void;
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

interface PublishStepLog {
  step: string;
  status: 'ok' | 'failed';
  resourceId?: string;
  detail?: string;
}

export function CampaignReviewView({
  userId,
  userProfile,
  planLimits,
  usagePeriod,
  campaign,
  clientRecord,
  metaAccounts,
  googleAccounts,
  onBack,
  onNavigateAdAccounts,
  onNavigateBilling,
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
  const [campaignCurrency, setCampaignCurrency] = useState<string>(campaign.currency || '');
  const [saving, setSaving] = useState(false);
  const [regeneratingSection, setRegeneratingSection] = useState<string | null>(null);
  const [styleFilter, setStyleFilter] = useState<'All' | CopyStyle>('All');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const initialCountries = useMemo(() => {
    if (campaign.targetCountries && campaign.targetCountries.length > 0) {
      return campaign.targetCountries;
    }
    const clientIso = resolveCountryIso2(clientRecord?.country);
    return clientIso ? [clientIso] : [];
  }, [campaign.targetCountries, clientRecord?.country]);

  // Meta v27.0 Publish state
  const [selectedMetaId, setSelectedMetaId] = useState(metaAccounts[0]?.id || '');
  const [metaMode, setMetaMode] = useState<'PAUSED' | 'ACTIVE'>('PAUSED');
  const [metaPageId, setMetaPageId] = useState('');
  const [metaIgActorId, setMetaIgActorId] = useState('');
  const [metaTargetCountries, setMetaTargetCountries] = useState<string[]>(initialCountries);
  const [metaDsaBeneficiary, setMetaDsaBeneficiary] = useState('');
  const [metaDsaPayor, setMetaDsaPayor] = useState('');
  const [metaImageHash, setMetaImageHash] = useState('');
  const [metaVideoId, setMetaVideoId] = useState('');
  const [metaUploadedImage, setMetaUploadedImage] = useState<{
    filename: string;
    mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
    base64Data: string;
  } | null>(null);
  const [metaStepLogs, setMetaStepLogs] = useState<PublishStepLog[]>([]);

  // Google Ads v26.2 Publish state
  const [selectedGoogleId, setSelectedGoogleId] = useState(googleAccounts[0]?.id || '');
  const [googleMode, setGoogleMode] = useState<'PAUSED' | 'ENABLED'>('PAUSED');
  const [googleCampaignType, setGoogleCampaignType] = useState<
    'SEARCH' | 'PERFORMANCE_MAX' | 'DISPLAY' | 'VIDEO'
  >('SEARCH');
  const [googleTargetCountries, setGoogleTargetCountries] = useState<string[]>(initialCountries);
  const [googleExcludedCountries, setGoogleExcludedCountries] = useState<string[]>([]);
  const [googlePositiveGeoTargetType, setGooglePositiveGeoTargetType] = useState<
    'PRESENCE' | 'PRESENCE_OR_INTEREST'
  >('PRESENCE');
  const [googleGeoQuery, setGoogleGeoQuery] = useState('');
  const [googleGeoSearching, setGoogleGeoSearching] = useState(false);
  const [googleGeoError, setGoogleGeoError] = useState<string | null>(null);
  const [googleGeoSuggestions, setGoogleGeoSuggestions] = useState<
    Array<{
      resourceName: string;
      id: string;
      name: string;
      canonicalName: string;
      countryCode: string;
      targetType: string;
    }>
  >([]);
  const [googleGeoTargets, setGoogleGeoTargets] = useState<
    Array<{ resourceName: string; name: string; countryCode?: string; targetType?: string }>
  >([]);
  const [googleExcludedGeoTargets, setGoogleExcludedGeoTargets] = useState<
    Array<{ resourceName: string; name: string; countryCode?: string; targetType?: string }>
  >([]);
  const [googleNegativesInput, setGoogleNegativesInput] = useState('');
  const [googleStepLogs, setGoogleStepLogs] = useState<PublishStepLog[]>([]);

  const [publishingPlatform, setPublishingPlatform] = useState<'meta' | 'google' | null>(null);

  const selectedMetaAccount = metaAccounts.find((a) => a.id === selectedMetaId);
  const selectedGoogleAccount = googleAccounts.find((a) => a.id === selectedGoogleId);
  const metaEuCountries = useMemo(
    () => getEuRegulatedCountries(metaTargetCountries),
    [metaTargetCountries]
  );

  const regenLimit = usagePeriod?.regenerationLimit ?? planLimits.regenerationsPerMonth;
  const regenUsed = usagePeriod?.regenerationsUsed ?? 0;

  useEffect(() => {
    setObjective(campaign.objective);
    setBudget(String(campaign.budget));
    setCampaignCurrency(campaign.currency || '');
  }, [campaign]);

  useEffect(() => {
    if (initialCountries.length > 0) {
      setMetaTargetCountries((prev) => (prev.length > 0 ? prev : initialCountries));
      setGoogleTargetCountries((prev) => (prev.length > 0 ? prev : initialCountries));
    }
  }, [initialCountries]);

  useEffect(() => {
    if (!selectedMetaId && metaAccounts[0]?.id) setSelectedMetaId(metaAccounts[0].id);
    if (!selectedGoogleId && googleAccounts[0]?.id) setSelectedGoogleId(googleAccounts[0].id);
  }, [metaAccounts, googleAccounts, selectedMetaId, selectedGoogleId]);

  useEffect(() => {
    if (selectedMetaAccount?.pages?.length && !metaPageId) {
      setMetaPageId(selectedMetaAccount.pages[0].pageId);
      setMetaIgActorId(selectedMetaAccount.pages[0].instagramActorId || '');
    }
  }, [selectedMetaAccount, metaPageId]);

  useEffect(() => {
    return subscribeCampaignAssets(userId, campaign.id, (next) => {
      setAssets(next);
      if (next.business_analysis) setAnalysisDraft(next.business_analysis.content as BusinessAnalysis);
      if (next.personas_strategy) {
        const strat = next.personas_strategy.content as PersonasAndStrategy;
        setStrategyDraft(strat);
        const firstNegs = strat.googleStructure.adGroups[0]?.negativeKeywords || [];
        if (firstNegs.length > 0) {
          setGoogleNegativesInput((prev) => prev || firstNegs.join(', '));
        }
      }
      if (next.ad_copy) setCopyDraft(next.ad_copy.content as AdCopyBundle);
      if (next.creative_concepts) setCreativesDraft(next.creative_concepts.content as CreativeConceptsBundle);
    });
  }, [userId, campaign.id]);

  const handleSaveSettings = async () => {
    const parsedBudget = Number(budget);
    if (!Number.isFinite(parsedBudget) || parsedBudget < 1) {
      toast.error('Monthly budget must be at least 1.');
      return;
    }
    if (campaignCurrency && !isValidCurrencyCode(campaignCurrency)) {
      toast.error('Select a valid 3-letter currency code.');
      return;
    }
    setSaving(true);
    try {
      await updateCampaignRecord(campaign.id, {
        objective,
        budget: parsedBudget,
        ...(isValidCurrencyCode(campaignCurrency)
          ? { currency: campaignCurrency.trim().toUpperCase() }
          : {}),
      });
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

  const handleRegenerate = async (target: 'strategy' | 'copy_and_creatives') => {
    if (!analysisDraft) {
      toast.error('Business analysis is required before regenerating.');
      return;
    }
    if (regenUsed >= regenLimit) {
      toast.error(`Monthly regeneration limit reached (${regenUsed}/${regenLimit}).`);
      onNavigateBilling();
      return;
    }

    const effectiveCurrency =
      (isValidCurrencyCode(campaignCurrency) && campaignCurrency.trim().toUpperCase()) ||
      (isValidCurrencyCode(selectedMetaAccount?.currency) && selectedMetaAccount!.currency.toUpperCase()) ||
      (isValidCurrencyCode(selectedGoogleAccount?.currency) && selectedGoogleAccount!.currency.toUpperCase()) ||
      '';

    if (target === 'strategy' && !effectiveCurrency) {
      toast.error('Select a campaign budget currency in Campaign Settings before regenerating strategy.');
      return;
    }

    const resolvedCountryObj = resolveCountry(clientRecord?.country) || resolveCountry(analysisDraft.location);
    const effectiveCountryName =
      resolvedCountryObj?.name || clientRecord?.country || analysisDraft.location;
    if (target === 'strategy' && !effectiveCountryName) {
      toast.error('A valid operating or target country is required to regenerate strategy.');
      return;
    }

    setRegeneratingSection(target);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Authentication expired.');

      await consumeRegenerationCredit({
        userId,
        plan: userProfile?.plan || 'starter',
        campaignId: campaign.id,
        section: target === 'strategy' ? 'Strategy & Personas' : 'Ad Copy & Creatives',
      });

      if (target === 'strategy') {
        const res = await fetch('/api/ai/generate-strategy', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            businessAnalysis: analysisDraft,
            website: campaign.website,
            clientName: campaign.clientName,
            objective,
            budget: Number(budget) || campaign.budget,
            currency: effectiveCurrency,
            country: effectiveCountryName,
            targetCountries: metaTargetCountries.length > 0 ? metaTargetCountries : undefined,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.strategy) {
          throw new Error(json.error || 'Strategy regeneration failed.');
        }
        await saveGeneratedAsset({
          userId,
          campaignId: campaign.id,
          assetType: 'personas_strategy',
          content: json.strategy as PersonasAndStrategy,
        });
        setStrategyDraft(json.strategy as PersonasAndStrategy);
        toast.success('Regenerated personas, funnel strategy, and ad structures (1 regeneration credit used).');
      } else {
        if (!strategyDraft) throw new Error('Strategy asset is missing.');
        const res = await fetch('/api/ai/generate-copy', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            businessAnalysis: analysisDraft,
            strategy: strategyDraft,
            clientName: campaign.clientName,
            objective,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.adCopy || !json.creativeConcepts) {
          throw new Error(json.error || 'Copy regeneration failed.');
        }
        await Promise.all([
          saveGeneratedAsset({
            userId,
            campaignId: campaign.id,
            assetType: 'ad_copy',
            content: json.adCopy as AdCopyBundle,
          }),
          saveGeneratedAsset({
            userId,
            campaignId: campaign.id,
            assetType: 'creative_concepts',
            content: json.creativeConcepts as CreativeConceptsBundle,
          }),
        ]);
        setCopyDraft(json.adCopy as AdCopyBundle);
        setCreativesDraft(json.creativeConcepts as CreativeConceptsBundle);
        toast.success('Regenerated ad copy library and creative briefs (1 regeneration credit used).');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Regeneration failed.');
    } finally {
      setRegeneratingSection(null);
    }
  };

  const handleMetaImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      toast.error('Please upload a PNG, JPEG, or WebP image for Meta Ads.');
      return;
    }
    if (file.size > 4_500_000) {
      toast.error('Image file must be under 4.5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setMetaUploadedImage({
          filename: file.name.slice(0, 120),
          mimeType: file.type as 'image/png' | 'image/jpeg' | 'image/webp',
          base64Data: reader.result,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const copyText = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    toast.success('Copied to clipboard.');
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleSearchGoogleGeo = async () => {
    const account = selectedGoogleAccount;
    if (!account) {
      toast.error('Connect and select a Google Ads account first.');
      return;
    }
    if (googleGeoQuery.trim().length < 2) {
      setGoogleGeoError('Enter at least 2 characters to search regions or cities.');
      return;
    }

    setGoogleGeoSearching(true);
    setGoogleGeoError(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Authentication expired.');
      const res = await fetch('/api/geo/google/suggest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          customerId: account.accountId,
          ...(account.loginCustomerId ? { loginCustomerId: account.loginCustomerId } : {}),
          query: googleGeoQuery.trim(),
          ...(googleTargetCountries.length === 1 ? { countryCode: googleTargetCountries[0] } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Google GeoTargetConstantService lookup failed.');
      }
      setGoogleGeoSuggestions(json.suggestions || []);
      if (!json.suggestions?.length) {
        setGoogleGeoError(`No enabled Google Ads locations matched "${googleGeoQuery.trim()}".`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Location lookup failed.';
      setGoogleGeoError(msg);
      toast.error(msg);
    } finally {
      setGoogleGeoSearching(false);
    }
  };

  const handlePublishMeta = async () => {
    const account = selectedMetaAccount;
    if (!account) {
      toast.error('Connect and select a Meta Ad Account first.');
      setActiveTab('publish');
      return;
    }
    if (!isValidCurrencyCode(account.currency)) {
      toast.error(
        `Selected Meta Ad Account "${account.accountName}" does not report a valid currency (${account.currency}). Reconnect Meta Ads to refresh account metadata.`
      );
      setActiveTab('publish');
      return;
    }
    if (!strategyDraft || !copyDraft) {
      toast.error('Campaign assets are still loading.');
      return;
    }
    if (!metaPageId.trim()) {
      toast.error('Enter or select a Facebook Page ID before publishing to Meta.');
      setActiveTab('publish');
      return;
    }
    if (!metaUploadedImage && !metaImageHash.trim() && !metaVideoId.trim()) {
      toast.error('Upload an ad image or provide a Meta image_hash / video_id before publishing.');
      setActiveTab('publish');
      return;
    }

    const { validCodes: countries, invalidEntries } = resolveCountriesList(metaTargetCountries);
    if (invalidEntries.length > 0) {
      toast.error(`Invalid Meta target countries: ${invalidEntries.join(', ')}`);
      setActiveTab('publish');
      return;
    }
    if (countries.length === 0) {
      toast.error('Select at least one target country (e.g., Nigeria, Ghana, United Kingdom) before publishing to Meta.');
      setActiveTab('publish');
      return;
    }

    const euCountries = getEuRegulatedCountries(countries);
    if (euCountries.length > 0 && (!metaDsaBeneficiary.trim() || !metaDsaPayor.trim())) {
      toast.error(
        `Meta Ads targeting EU/EEA countries (${euCountries.join(', ')}) requires Digital Services Act Beneficiary and Payor disclosures.`
      );
      setActiveTab('publish');
      return;
    }

    setPublishingPlatform('meta');
    setMetaStepLogs([]);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const firstAdSet = strategyDraft.metaStructure.adSets[0];
      const minDaily = getCurrencyMinDailyBudget(account.currency);
      const dailyBudget = Math.max(minDaily, Math.round((Number(budget) || campaign.budget) / 30));

      const res = await fetch('/api/publish/meta', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          adAccountId: account.accountId,
          currency: account.currency.trim().toUpperCase(),
          pageId: metaPageId.trim(),
          ...(metaIgActorId.trim() ? { instagramActorId: metaIgActorId.trim() } : {}),
          targetingCountries: countries,
          ...(euCountries.length > 0
            ? {
                dsaBeneficiary: metaDsaBeneficiary.trim(),
                dsaPayor: metaDsaPayor.trim(),
              }
            : {}),
          campaignName: strategyDraft.metaStructure.campaignName,
          objective,
          dailyBudget,
          publishMode: metaMode,
          website: campaign.website,
          adSetName: firstAdSet?.name || `${campaign.clientName} Core Ad Set`,
          adName: firstAdSet?.ads[0]?.name || `${campaign.clientName} Ad 01`,
          headline: copyDraft.metaHeadlines[0]?.text || campaign.clientName,
          primaryText: copyDraft.metaPrimaryTexts[0]?.text || analysisDraft?.businessSummary || '',
          description: copyDraft.metaDescriptions[0]?.text || '',
          cta: copyDraft.ctaVariations[0]?.text || 'Learn More',
          ...(metaImageHash.trim() ? { imageHash: metaImageHash.trim() } : {}),
          ...(metaVideoId.trim() ? { videoId: metaVideoId.trim() } : {}),
          ...(metaUploadedImage && !metaImageHash.trim() && !metaVideoId.trim()
            ? { uploadedMedia: metaUploadedImage }
            : {}),
        }),
      });
      const json = await res.json();
      if (Array.isArray(json.stepLogs)) setMetaStepLogs(json.stepLogs);
      if (!res.ok) {
        if (json.code === 'TOKEN_RECONNECT_REQUIRED') {
          toast.error(json.error);
          setActiveTab('publish');
          return;
        }
        throw new Error(json.error || 'Meta Ads publishing failed.');
      }

      const nextStatus =
        campaign.status === 'published_google' || campaign.status === 'published_all'
          ? 'published_all'
          : 'published_meta';
      await updateCampaignRecord(campaign.id, {
        status: nextStatus,
        targetCountries: countries,
        metaCampaignId: json.campaignId,
        metaAdSetId: json.adSetId,
        metaCreativeId: json.creativeId,
        metaAdId: json.adId,
        lastPublishSummary: `Meta v27.0 (${metaMode}, ${countries.join('/')}): Campaign ${json.campaignId}, AdSet ${json.adSetId}, Ad ${json.adId}`,
      });
      toast.success(`Published complete Meta Ad (${metaMode}): ${json.adId}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Meta publishing failed.');
    } finally {
      setPublishingPlatform(null);
    }
  };

  const handlePublishGoogle = async () => {
    const account = selectedGoogleAccount;
    if (!account) {
      toast.error('Connect and select a Google Ads Account first.');
      setActiveTab('publish');
      return;
    }
    if (!isValidCurrencyCode(account.currency)) {
      toast.error(
        `Selected Google Ads Account "${account.accountName}" does not report a valid currency (${account.currency}). Reconnect Google Ads to refresh customer currency.`
      );
      setActiveTab('publish');
      return;
    }
    if (!strategyDraft || !copyDraft) {
      toast.error('Campaign assets are still loading.');
      return;
    }
    if (googleCampaignType !== 'SEARCH') {
      toast.error(
        `Google Ads ${googleCampaignType} publishing is not implemented. Switch campaign type to SEARCH.`
      );
      setActiveTab('publish');
      return;
    }

    const { validCodes: includedCountries, invalidEntries: invalidInc } =
      resolveCountriesList(googleTargetCountries);
    if (invalidInc.length > 0) {
      toast.error(`Invalid Google Ads target countries: ${invalidInc.join(', ')}`);
      setActiveTab('publish');
      return;
    }
    const { validCodes: excludedCountries, invalidEntries: invalidExc } =
      resolveCountriesList(googleExcludedCountries);
    if (invalidExc.length > 0) {
      toast.error(`Invalid Google Ads excluded countries: ${invalidExc.join(', ')}`);
      setActiveTab('publish');
      return;
    }
    if (includedCountries.length === 0 && googleGeoTargets.length === 0) {
      toast.error(
        'Select at least one target country or specific Google Ads location before publishing.'
      );
      setActiveTab('publish');
      return;
    }

    setPublishingPlatform('google');
    setGoogleStepLogs([]);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const firstGroup = strategyDraft.googleStructure.adGroups[0];
      const minDaily = getCurrencyMinDailyBudget(account.currency);
      const dailyBudget = Math.max(minDaily, Math.round((Number(budget) || campaign.budget) / 30));
      const negatives = googleNegativesInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await fetch('/api/publish/google', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          customerId: account.accountId,
          ...(account.loginCustomerId ? { loginCustomerId: account.loginCustomerId } : {}),
          campaignType: googleCampaignType,
          currency: account.currency.trim().toUpperCase(),
          targetingCountries: includedCountries,
          excludedCountries,
          geoTargets: googleGeoTargets,
          excludedGeoTargets: googleExcludedGeoTargets,
          positiveGeoTargetType: googlePositiveGeoTargetType,
          campaignName: strategyDraft.googleStructure.campaignName,
          dailyBudget,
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
          negativeKeywords: negatives,
          headlines: copyDraft.googleHeadlines.slice(0, 10).map((h) => h.text.slice(0, 30)),
          descriptions: copyDraft.googleDescriptions.slice(0, 4).map((d) => d.text.slice(0, 90)),
        }),
      });
      const json = await res.json();
      if (Array.isArray(json.stepLogs)) setGoogleStepLogs(json.stepLogs);
      if (!res.ok) {
        if (json.code === 'TOKEN_RECONNECT_REQUIRED') {
          toast.error(json.error);
          setActiveTab('publish');
          return;
        }
        throw new Error(json.error || 'Google Ads publishing failed.');
      }

      const nextStatus =
        campaign.status === 'published_meta' || campaign.status === 'published_all'
          ? 'published_all'
          : 'published_google';
      const criteriaIds = Array.isArray(json.geoCriteriaIds)
        ? (json.geoCriteriaIds as string[]).slice(0, 50)
        : [];
      await updateCampaignRecord(campaign.id, {
        status: nextStatus,
        ...(includedCountries.length > 0 ? { targetCountries: includedCountries } : {}),
        ...(criteriaIds.length > 0 ? { googleGeoCriteriaIds: criteriaIds } : {}),
        googleCampaignId: json.campaignId,
        googleAdGroupId: json.adGroupId,
        googleAdId: json.adId,
        lastPublishSummary: `Google Ads v26.2 (${googleMode}, ${includedCountries.join('/') || 'Geo'}): ${json.campaignId}, RSA ${json.adId}`,
      });
      toast.success(`Published complete Google Search campaign (${googleMode}): ${json.campaignId}`);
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
        monthlyBudget: Number(budget),
        currency: campaignCurrency || undefined,
        targetCountries: campaign.targetCountries || metaTargetCountries,
        googleGeoCriteriaIds: campaign.googleGeoCriteriaIds,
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
              <span className="font-mono tabular-nums">
                {campaign.budget.toLocaleString()} {campaign.currency || ''}/mo
              </span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400 mr-1">
            Regens: {regenUsed}/{regenLimit}
          </span>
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
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 flex-1 max-w-2xl">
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
              Planning Currency
            </label>
            <Select
              value={campaignCurrency}
              onChange={(e) => setCampaignCurrency(e.target.value)}
            >
              <option value="">Select currency...</option>
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} — {c.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
              Monthly Budget {campaignCurrency ? `(${campaignCurrency})` : ''}
            </label>
            <Input
              type="number"
              min={1}
              max={100000000}
              step="any"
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
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    Funnel &amp; Budget Strategy
                  </h2>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleRegenerate('strategy')}
                      disabled={regeneratingSection !== null}
                    >
                      {regeneratingSection === 'strategy' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      Regenerate Strategy
                    </Button>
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
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleRegenerate('copy_and_creatives')}
                    disabled={regeneratingSection !== null}
                  >
                    {regeneratingSection === 'copy_and_creatives' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    Regenerate Copy
                  </Button>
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
                      {visible.map((item) => {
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
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 dark:border-zinc-800 pb-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                    Creative Production Briefs ({creativesDraft.concepts.length})
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Production instructions for designers and creators. Upload finished image/video
                    media on the Publish tab to launch live Meta Ads.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleRegenerate('copy_and_creatives')}
                    disabled={regeneratingSection !== null}
                  >
                    {regeneratingSection === 'copy_and_creatives' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    Regenerate Creatives
                  </Button>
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
          {/* Meta Ads v27.0 Complete Publishing */}
          <Surface className="p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Meta Ads Publishing (API v27.0)
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Creates Campaign, Ad Set, Media Upload, Ad Creative, and Individual Ad with external
                ID verification.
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
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                          {acc.accountName} ({acc.currency})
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
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Facebook Page ID (Required)
                  </label>
                  {selectedMetaAccount?.pages?.length ? (
                    <Select
                      value={metaPageId}
                      onChange={(e) => {
                        const p = selectedMetaAccount.pages?.find(
                          (x) => x.pageId === e.target.value
                        );
                        setMetaPageId(e.target.value);
                        setMetaIgActorId(p?.instagramActorId || '');
                      }}
                    >
                      {selectedMetaAccount.pages.map((p) => (
                        <option key={p.pageId} value={p.pageId}>
                          {p.pageName} ({p.pageId})
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Input
                      value={metaPageId}
                      onChange={(e) => setMetaPageId(e.target.value)}
                      placeholder="Facebook Page ID"
                    />
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Target Countries (Required — ISO 3166-1)
                  </label>
                  <CountryMultiSelect
                    selectedCodes={metaTargetCountries}
                    onChange={setMetaTargetCountries}
                    placeholder="Add target countries (e.g., Nigeria, Ghana, United Kingdom)..."
                  />
                </div>

                {metaEuCountries.length > 0 && (
                  <div className="p-3.5 rounded-md border border-amber-300 dark:border-amber-800/70 bg-amber-50/50 dark:bg-amber-950/20 space-y-3">
                    <div className="text-xs font-medium text-amber-900 dark:text-amber-200">
                      EU/EEA Digital Services Act (DSA) Disclosure Required ({metaEuCountries.join(', ')})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                          Beneficiary (Who benefits from the ad)
                        </label>
                        <Input
                          value={metaDsaBeneficiary}
                          onChange={(e) => setMetaDsaBeneficiary(e.target.value)}
                          placeholder={campaign.clientName}
                          className="h-8 text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-zinc-700 dark:text-zinc-300">
                          Payor (Who pays for the ad)
                        </label>
                        <Input
                          value={metaDsaPayor}
                          onChange={(e) => setMetaDsaPayor(e.target.value)}
                          placeholder={campaign.clientName}
                          className="h-8 text-xs"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {selectedMetaAccount && !isValidCurrencyCode(selectedMetaAccount.currency) && (
                  <div className="p-3 rounded-md border border-red-200 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                    Meta Ad Account currency is unavailable ({selectedMetaAccount.currency}). Reconnect this Meta account before publishing so budgets are not mispriced.
                  </div>
                )}

                <div className="p-3.5 rounded-md border border-zinc-200 dark:border-zinc-800 space-y-3 bg-zinc-50/70 dark:bg-zinc-900/40">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                      Ad Creative Media (Required for Meta Ad)
                    </span>
                    <span className="text-[11px] font-mono text-zinc-500">
                      Daily budget:{' '}
                      {selectedMetaAccount && isValidCurrencyCode(selectedMetaAccount.currency)
                        ? `${Math.max(
                            getCurrencyMinDailyBudget(selectedMetaAccount.currency),
                            Math.round((Number(budget) || campaign.budget) / 30)
                          ).toLocaleString()} ${selectedMetaAccount.currency}`
                        : 'Currency unavailable'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800">
                      <ImagePlus className="h-3.5 w-3.5" />
                      {metaUploadedImage ? metaUploadedImage.filename : 'Upload Ad Image'}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={handleMetaImageFile}
                      />
                    </label>
                    {metaUploadedImage && (
                      <button
                        type="button"
                        onClick={() => setMetaUploadedImage(null)}
                        className="text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                      >
                        Clear image
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <Input
                      value={metaImageHash}
                      onChange={(e) => setMetaImageHash(e.target.value)}
                      placeholder="Or existing Meta image_hash"
                      className="h-8 text-xs font-mono"
                    />
                    <Input
                      value={metaVideoId}
                      onChange={(e) => setMetaVideoId(e.target.value)}
                      placeholder="Or existing Meta video_id"
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                </div>

                <Button
                  variant="primary"
                  onClick={handlePublishMeta}
                  disabled={
                    publishingPlatform !== null ||
                    !selectedMetaAccount ||
                    !isValidCurrencyCode(selectedMetaAccount.currency)
                  }
                  className="w-full"
                >
                  {publishingPlatform === 'meta' ? 'Publishing to Meta...' : 'Publish to Meta'}
                </Button>
              </div>
            )}

            {(campaign.metaCampaignId || metaStepLogs.length > 0) && (
              <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-1.5 text-xs font-mono">
                {campaign.metaCampaignId && (
                  <p className="text-emerald-700 dark:text-emerald-400">
                    Campaign: {campaign.metaCampaignId}
                    {campaign.metaAdSetId ? ` · AdSet: ${campaign.metaAdSetId}` : ''}
                    {campaign.metaCreativeId ? ` · Creative: ${campaign.metaCreativeId}` : ''}
                    {campaign.metaAdId ? ` · Ad: ${campaign.metaAdId}` : ''}
                  </p>
                )}
                {metaStepLogs.map((log, i) => (
                  <div key={i} className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    ✓ {log.step} {log.resourceId ? `(${log.resourceId})` : ''}{' '}
                    {log.detail || ''}
                  </div>
                ))}
              </div>
            )}
          </Surface>

          {/* Google Ads v26.2 Complete Publishing */}
          <Surface className="p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Google Ads Publishing (API v26.2)
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Resolves live GeoTargetConstants, attaches CampaignCriterion LocationInfo targeting,
                and creates Budget, Search Campaign, Ad Group, Keywords, and RSA.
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
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                          {acc.accountName} ({acc.currency})
                          {acc.loginCustomerId ? ` · MCC ${acc.loginCustomerId}` : ''}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Campaign Type
                    </label>
                    <Select
                      value={googleCampaignType}
                      onChange={(e) =>
                        setGoogleCampaignType(
                          e.target.value as 'SEARCH' | 'PERFORMANCE_MAX' | 'DISPLAY' | 'VIDEO'
                        )
                      }
                    >
                      <option value="SEARCH">Search (Enabled)</option>
                      <option value="PERFORMANCE_MAX" disabled>
                        Performance Max (Not yet implemented)
                      </option>
                      <option value="DISPLAY" disabled>
                        Display (Not yet implemented)
                      </option>
                      <option value="VIDEO" disabled>
                        Video (Not yet implemented)
                      </option>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      Daily Budget ({selectedGoogleAccount?.currency || 'Unavailable'})
                    </label>
                    <div className="h-9 px-3 flex items-center rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 font-mono text-xs">
                      {selectedGoogleAccount && isValidCurrencyCode(selectedGoogleAccount.currency)
                        ? `${Math.max(
                            getCurrencyMinDailyBudget(selectedGoogleAccount.currency),
                            Math.round((Number(budget) || campaign.budget) / 30)
                          ).toLocaleString()} ${selectedGoogleAccount.currency} / day`
                        : 'Account currency unavailable'}
                    </div>
                  </div>
                </div>

                {selectedGoogleAccount && !isValidCurrencyCode(selectedGoogleAccount.currency) && (
                  <div className="p-3 rounded-md border border-red-200 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
                    Google Ads customer currency could not be verified ({selectedGoogleAccount.currency}). Reconnect Google Ads to retrieve the customer currency.
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Included Target Countries (Required — GeoTargetConstant)
                  </label>
                  <CountryMultiSelect
                    selectedCodes={googleTargetCountries}
                    onChange={setGoogleTargetCountries}
                    placeholder="Add Google Ads target countries (e.g., Nigeria, United Kingdom)..."
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Excluded Countries (Optional)
                  </label>
                  <CountryMultiSelect
                    selectedCodes={googleExcludedCountries}
                    onChange={setGoogleExcludedCountries}
                    placeholder="Add excluded countries (optional)..."
                  />
                </div>

                {/* Live Regions / Cities Lookup via GeoTargetConstantService */}
                <div className="p-3.5 rounded-md border border-zinc-200 dark:border-zinc-800 space-y-3 bg-zinc-50/70 dark:bg-zinc-900/40">
                  <div className="space-y-0.5">
                    <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                      Regions &amp; Cities Lookup (GeoTargetConstantService)
                    </span>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      Search live Google Ads states, regions, or cities (e.g., Lagos, London, Abuja)
                      to include or exclude at the campaign level.
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <Input
                      value={googleGeoQuery}
                      onChange={(e) => {
                        setGoogleGeoQuery(e.target.value);
                        setGoogleGeoError(null);
                      }}
                      placeholder="Search city or region (e.g., Lagos, London)..."
                      className="h-8 text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleSearchGoogleGeo}
                      disabled={googleGeoSearching}
                    >
                      {googleGeoSearching ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Search className="h-3.5 w-3.5" />
                      )}
                      Lookup
                    </Button>
                  </div>

                  {googleGeoError && (
                    <p className="text-[11px] text-red-600 dark:text-red-400">{googleGeoError}</p>
                  )}

                  {googleGeoSuggestions.length > 0 && (
                    <div className="max-h-40 overflow-y-auto divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-md bg-white dark:bg-[#11141B]">
                      {googleGeoSuggestions.map((loc) => (
                        <div
                          key={loc.resourceName}
                          className="p-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-medium truncate text-zinc-900 dark:text-zinc-100">
                              {loc.canonicalName}
                            </div>
                            <div className="text-[10px] font-mono text-zinc-500">
                              {loc.targetType} · {loc.countryCode} · {loc.resourceName}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                if (!googleGeoTargets.some((g) => g.resourceName === loc.resourceName)) {
                                  setGoogleGeoTargets((prev) => [
                                    ...prev,
                                    {
                                      resourceName: loc.resourceName,
                                      name: loc.canonicalName,
                                      countryCode: loc.countryCode,
                                      targetType: loc.targetType,
                                    },
                                  ]);
                                }
                              }}
                            >
                              Include
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                if (
                                  !googleExcludedGeoTargets.some(
                                    (g) => g.resourceName === loc.resourceName
                                  )
                                ) {
                                  setGoogleExcludedGeoTargets((prev) => [
                                    ...prev,
                                    {
                                      resourceName: loc.resourceName,
                                      name: loc.canonicalName,
                                      countryCode: loc.countryCode,
                                      targetType: loc.targetType,
                                    },
                                  ]);
                                }
                              }}
                            >
                              Exclude
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {(googleGeoTargets.length > 0 || googleExcludedGeoTargets.length > 0) && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {googleGeoTargets.map((loc) => (
                        <span
                          key={`inc_${loc.resourceName}`}
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 px-2 py-0.5 text-[11px] text-emerald-800 dark:text-emerald-300"
                        >
                          <MapPin className="h-3 w-3" />
                          <span>Include: {loc.name}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setGoogleGeoTargets((prev) =>
                                prev.filter((item) => item.resourceName !== loc.resourceName)
                              )
                            }
                            className="cursor-pointer hover:text-red-600"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                      {googleExcludedGeoTargets.map((loc) => (
                        <span
                          key={`exc_${loc.resourceName}`}
                          className="inline-flex items-center gap-1 rounded-md border border-red-300 dark:border-red-800 bg-red-50/70 dark:bg-red-950/30 px-2 py-0.5 text-[11px] text-red-800 dark:text-red-300"
                        >
                          <span>Exclude: {loc.name}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setGoogleExcludedGeoTargets((prev) =>
                                prev.filter((item) => item.resourceName !== loc.resourceName)
                              )
                            }
                            className="cursor-pointer"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Location Targeting Option
                  </label>
                  <Select
                    value={googlePositiveGeoTargetType}
                    onChange={(e) =>
                      setGooglePositiveGeoTargetType(
                        e.target.value as 'PRESENCE' | 'PRESENCE_OR_INTEREST'
                      )
                    }
                  >
                    <option value="PRESENCE">
                      Presence: People in or regularly in your targeted locations (Recommended)
                    </option>
                    <option value="PRESENCE_OR_INTEREST">
                      Presence or interest: People in, regularly in, or showing interest in targeted locations
                    </option>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Negative Keywords (comma-separated)
                  </label>
                  <Input
                    value={googleNegativesInput}
                    onChange={(e) => setGoogleNegativesInput(e.target.value)}
                    placeholder="free, cheap, jobs, tutorial"
                    className="text-xs font-mono"
                  />
                </div>

                <Button
                  variant="accent"
                  onClick={handlePublishGoogle}
                  disabled={
                    publishingPlatform !== null ||
                    !selectedGoogleAccount ||
                    !isValidCurrencyCode(selectedGoogleAccount.currency)
                  }
                  className="w-full"
                >
                  {publishingPlatform === 'google'
                    ? 'Publishing to Google...'
                    : 'Publish Search Campaign to Google'}
                </Button>
              </div>
            )}

            {(campaign.googleCampaignId || googleStepLogs.length > 0) && (
              <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-1.5 text-xs font-mono">
                {campaign.googleCampaignId && (
                  <p className="text-emerald-700 dark:text-emerald-400">
                    Google Resource: {campaign.googleCampaignId}
                    {campaign.googleAdId ? ` · Ad: ${campaign.googleAdId}` : ''}
                  </p>
                )}
                {campaign.googleGeoCriteriaIds && campaign.googleGeoCriteriaIds.length > 0 && (
                  <p className="text-[11px] text-zinc-600 dark:text-zinc-400">
                    Geo Criteria: {campaign.googleGeoCriteriaIds.join(', ')}
                  </p>
                )}
                {googleStepLogs.map((log, i) => (
                  <div key={i} className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    ✓ {log.step} {log.resourceId ? `(${log.resourceId})` : ''}{' '}
                    {log.detail || ''}
                  </div>
                ))}
              </div>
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
