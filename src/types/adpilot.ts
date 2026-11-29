import type { BillingCadence, BillingStatus, PlanId } from '../../shared/plans';

export type CampaignObjective = 'Leads' | 'Sales' | 'Website Traffic';

export type CampaignStatus =
  | 'draft'
  | 'ready'
  | 'published_meta'
  | 'published_google'
  | 'published_all';

export type CopyStyle =
  | 'Emotional'
  | 'Direct Response'
  | 'Problem/Solution'
  | 'Benefits Driven'
  | 'Curiosity';

export type CreativeFormat = 'Static' | 'Carousel' | 'UGC' | 'Video' | 'Reels';

export interface UserProfile {
  uid: string;
  email: string;
  name: string;
  plan: PlanId;
  billingStatus?: BillingStatus;
  billingCadence?: BillingCadence;
  paymentProvider?: 'paystack' | 'stripe' | 'manual';
  nextBillingDate?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ClientRecord {
  id: string;
  userId: string;
  businessName: string;
  website: string;
  industry: string;
  country: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BusinessAnalysis {
  businessSummary: string;
  services: string[];
  products: string[];
  offers: string[];
  benefits: string[];
  usp: string;
  industry: string;
  location: string;
  targetCustomer: string;
  brandTone: string;
}

export interface CustomerPersona {
  name: string;
  segment: string;
  demographics: string;
  interests: string[];
  buyingBehaviors: string[];
  painPoints: string[];
  objections: string[];
  motivators: string[];
}

export interface MetaAdSetNode {
  name: string;
  targeting: string;
  placements: string;
  dailyBudgetPercent: number;
  ads: Array<{
    name: string;
    format: string;
    headline: string;
    primaryText: string;
    cta: string;
  }>;
}

export interface GoogleAdGroupNode {
  name: string;
  theme: string;
  keywords: Array<{
    text: string;
    matchType: 'EXACT' | 'PHRASE' | 'BROAD';
  }>;
  negativeKeywords: string[];
  ads: Array<{
    headline1: string;
    headline2: string;
    headline3: string;
    description1: string;
    description2: string;
    finalUrl: string;
  }>;
}

export interface PersonasAndStrategy {
  personas: CustomerPersona[];
  strategy: {
    funnelRecommendation: string;
    campaignType: string;
    budgetAllocation: {
      metaPercent: number;
      googlePercent: number;
      testingPercent: number;
      rationale: string;
    };
    testingStrategy: string;
  };
  metaStructure: {
    campaignName: string;
    objective: string;
    buyingType: string;
    adSets: MetaAdSetNode[];
  };
  googleStructure: {
    campaignName: string;
    campaignType: string;
    biddingStrategy: string;
    adGroups: GoogleAdGroupNode[];
  };
}

export interface StyledCopyItem {
  text: string;
  style: CopyStyle;
}

export interface AdCopyBundle {
  metaHeadlines: StyledCopyItem[];
  metaPrimaryTexts: StyledCopyItem[];
  metaDescriptions: StyledCopyItem[];
  googleHeadlines: StyledCopyItem[];
  googleDescriptions: StyledCopyItem[];
  ctaVariations: StyledCopyItem[];
}

export interface CreativeConcept {
  id: string;
  format: CreativeFormat;
  title: string;
  hook: string;
  storyAngle: string;
  cta: string;
  creativeInstructions: string;
}

export interface CreativeConceptsBundle {
  concepts: CreativeConcept[];
}

export interface CampaignRecord {
  id: string;
  userId: string;
  clientId: string;
  clientName: string;
  website: string;
  objective: CampaignObjective;
  budget: number;
  currency?: string;
  targetCountries?: string[];
  status: CampaignStatus;
  metaCampaignId?: string;
  metaAdSetId?: string;
  metaCreativeId?: string;
  metaAdId?: string;
  googleCampaignId?: string;
  googleAdGroupId?: string;
  googleAdId?: string;
  googleGeoCriteriaIds?: string[];
  lastPublishSummary?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type GeneratedAssetType =
  | 'business_analysis'
  | 'personas_strategy'
  | 'ad_copy'
  | 'creative_concepts';

export interface GeneratedAssetRecord {
  id: string;
  userId: string;
  campaignId: string;
  assetType: GeneratedAssetType;
  content: BusinessAnalysis | PersonasAndStrategy | AdCopyBundle | CreativeConceptsBundle;
  updatedAt?: unknown;
}

export interface MetaPageInfo {
  pageId: string;
  pageName: string;
  instagramActorId?: string;
  instagramUsername?: string;
}

export interface ConnectedAdAccount {
  id: string;
  userId: string;
  accountId: string;
  accountName: string;
  currency: string;
  accountStatus?: string;
  tokenExpiresAt?: number;
  loginCustomerId?: string;
  pages?: MetaPageInfo[];
  connectedAt?: unknown;
}

export interface UsagePeriodRecord {
  id: string;
  userId: string;
  periodKey: string;
  periodStart: string;
  periodEnd: string;
  planAtPeriodStart: PlanId;
  campaignLimit: number;
  campaignsUsed: number;
  campaignsReserved: number;
  regenerationLimit: number;
  regenerationsUsed: number;
  bonusCredits: number;
  updatedAt?: unknown;
}

export interface UsageTransactionRecord {
  id: string;
  userId: string;
  periodKey: string;
  campaignId?: string;
  action: 'campaign_reserve' | 'campaign_commit' | 'campaign_release' | 'regeneration' | 'admin_credit_grant';
  delta: number;
  note?: string;
  createdAt?: unknown;
}

export interface PaymentRecord {
  id: string;
  userId: string;
  userEmail: string;
  provider: 'paystack' | 'stripe';
  reference: string;
  receiptToken: string;
  kind: 'subscription' | 'credit_pack';
  planId?: string;
  cadence?: string;
  creditPackId?: string;
  credits?: number;
  amount: number;
  currency: string;
  status: 'verified_pending_admin_activation' | 'provisioned' | 'failed' | 'refunded';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlanConfigRecord {
  id: PlanId;
  name: string;
  campaignsPerMonth: number;
  regenerationsPerMonth: number;
  maxClients: number;
  maxTeamMembers: number;
  maxMetaAccounts: number;
  maxGoogleAccounts: number;
  ngnMonthly?: number;
  ngnAnnual?: number;
  usdMonthly?: number;
  usdAnnual?: number;
  updatedAt?: unknown;
}

export interface CreditPackageRecord {
  id: string;
  name: string;
  credits: number;
  ngnPrice: number;
  usdPrice: number;
  description?: string;
  updatedAt?: unknown;
}
