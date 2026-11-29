export type PlanId = 'starter' | 'pro' | 'agency' | 'enterprise';
export type BillingCadence = 'monthly' | 'annual';
export type BillingStatus =
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'grace_period'
  | 'canceled'
  | 'restricted';

export interface PlanDefinition {
  id: PlanId;
  name: string;
  tagline: string;
  campaignsPerMonth: number;
  regenerationsPerMonth: number;
  maxClients: number;
  maxTeamMembers: number;
  maxMetaAccounts: number;
  maxGoogleAccounts: number;
  ngnMonthly: number | null;
  ngnAnnual: number | null;
  usdMonthly: number | null;
  usdAnnual: number | null;
  customPricing?: boolean;
  features: string[];
}

export interface CreditPackDefinition {
  id: string;
  name: string;
  credits: number;
  ngnPrice: number;
  usdPrice: number;
  description: string;
}

export const DEFAULT_PLAN_DEFINITIONS: Record<PlanId, PlanDefinition> = {
  starter: {
    id: 'starter',
    name: 'Starter',
    tagline: 'For solo media buyers launching initial client campaigns.',
    campaignsPerMonth: 5,
    regenerationsPerMonth: 10,
    maxClients: 5,
    maxTeamMembers: 1,
    maxMetaAccounts: 1,
    maxGoogleAccounts: 1,
    ngnMonthly: 0,
    ngnAnnual: 0,
    usdMonthly: 0,
    usdAnnual: 0,
    features: [
      '5 full AI campaign packages per month',
      '10 section regenerations per month',
      'Up to 5 client workspaces',
      '1 Meta Ad Account & 1 Google Ads Account',
      'AI Business Analyzer, Strategy, Copy & Creative Briefs',
      'JSON blueprint export & standard publishing',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Professional',
    tagline: 'For active performance marketers managing growing client retainers.',
    campaignsPerMonth: 25,
    regenerationsPerMonth: 50,
    maxClients: 20,
    maxTeamMembers: 1,
    maxMetaAccounts: 3,
    maxGoogleAccounts: 3,
    ngnMonthly: 45000,
    ngnAnnual: 432000,
    usdMonthly: 49,
    usdAnnual: 470,
    features: [
      '25 full AI campaign packages per month',
      '50 section regenerations per month',
      'Up to 20 client workspaces',
      '3 Meta Ad Accounts & 3 Google Ads Accounts',
      'Complete Meta Ads v27.0 & Google Search v26.2 publishing',
      'Multi-account publishing & priority AI pipeline',
    ],
  },
  agency: {
    id: 'agency',
    name: 'Agency',
    tagline: 'For multi-client agencies running high-volume Meta and Google accounts.',
    campaignsPerMonth: 100,
    regenerationsPerMonth: 250,
    maxClients: 100,
    maxTeamMembers: 5,
    maxMetaAccounts: 10,
    maxGoogleAccounts: 10,
    ngnMonthly: 145000,
    ngnAnnual: 1392000,
    usdMonthly: 149,
    usdAnnual: 1430,
    features: [
      '100 full AI campaign packages per month',
      '250 section regenerations per month',
      'Up to 100 client workspaces & 5 team seats',
      '10 Meta Ad Accounts & 10 Google Ads Accounts',
      'Google Ads MCC manager sub-account discovery',
      'Consolidated agency workflow & publishing audit logs',
    ],
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    tagline: 'Custom monthly volume, dedicated support, and bespoke billing.',
    campaignsPerMonth: 500,
    regenerationsPerMonth: 1000,
    maxClients: 500,
    maxTeamMembers: 25,
    maxMetaAccounts: 50,
    maxGoogleAccounts: 50,
    ngnMonthly: null,
    ngnAnnual: null,
    usdMonthly: null,
    usdAnnual: null,
    customPricing: true,
    features: [
      '500+ configurable campaign packages per month',
      '1,000+ configurable section regenerations',
      'Up to 500 clients & 25 team seats',
      '50 Meta & 50 Google Ads account connections',
      'Dedicated onboarding & custom SLA support',
      'Custom invoice or contract billing',
    ],
  },
};

export const DEFAULT_CREDIT_PACKS: CreditPackDefinition[] = [
  {
    id: 'pack_10',
    name: '+10 Campaign Credits',
    credits: 10,
    ngnPrice: 20000,
    usdPrice: 19,
    description: 'Used automatically once your monthly plan allowance reaches 100%.',
  },
  {
    id: 'pack_25',
    name: '+25 Campaign Credits',
    credits: 25,
    ngnPrice: 42000,
    usdPrice: 39,
    description: 'High-volume campaign buffer for seasonal launches and pitches.',
  },
  {
    id: 'pack_60',
    name: '+60 Campaign Credits',
    credits: 60,
    ngnPrice: 89000,
    usdPrice: 79,
    description: 'Best per-campaign rate for agency sprint months.',
  },
];

export function getPlanDefaults(plan: PlanId): PlanDefinition {
  return DEFAULT_PLAN_DEFINITIONS[plan] || DEFAULT_PLAN_DEFINITIONS.starter;
}

export function getCurrentPeriodKey(date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getPeriodBounds(date = new Date()): { periodStart: string; periodEnd: string } {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();
  const start = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(y, m + 1, 0, 23, 59, 59, 999));
  return {
    periodStart: start.toISOString(),
    periodEnd: end.toISOString(),
  };
}

export {
  ISO_COUNTRIES,
  EU_EEA_DSA_ISO2,
  resolveCountry,
  resolveCountryIso2,
  resolveCountryIso2Strict,
  resolveCountriesList,
  getEuRegulatedCountries,
  type IsoCountry,
} from './countries.ts';

export interface CurrencyOption {
  code: string;
  name: string;
  symbol: string;
  zeroDecimal?: boolean;
  minDailyBudget: number;
}

export const SUPPORTED_CURRENCIES: readonly CurrencyOption[] = [
  { code: 'NGN', name: 'Nigerian Naira', symbol: '₦', minDailyBudget: 1000 },
  { code: 'USD', name: 'US Dollar', symbol: '$', minDailyBudget: 5 },
  { code: 'GBP', name: 'British Pound', symbol: '£', minDailyBudget: 5 },
  { code: 'EUR', name: 'Euro', symbol: '€', minDailyBudget: 5 },
  { code: 'CAD', name: 'Canadian Dollar', symbol: 'CA$', minDailyBudget: 5 },
  { code: 'GHS', name: 'Ghanaian Cedi', symbol: 'GH₵', minDailyBudget: 20 },
  { code: 'ZAR', name: 'South African Rand', symbol: 'R', minDailyBudget: 50 },
  { code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', minDailyBudget: 300 },
  { code: 'AUD', name: 'Australian Dollar', symbol: 'A$', minDailyBudget: 5 },
  { code: 'JPY', name: 'Japanese Yen', symbol: '¥', zeroDecimal: true, minDailyBudget: 500 },
  { code: 'BRL', name: 'Brazilian Real', symbol: 'R$', minDailyBudget: 15 },
  { code: 'AED', name: 'UAE Dirham', symbol: 'AED', minDailyBudget: 15 },
  { code: 'INR', name: 'Indian Rupee', symbol: '₹', minDailyBudget: 250 },
];

const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'JPY',
  'KMF',
  'KRW',
  'MGA',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);

export function isValidCurrencyCode(currency?: string | null): boolean {
  if (!currency || typeof currency !== 'string') return false;
  const trimmed = currency.trim().toUpperCase();
  if (trimmed === 'UNKNOWN') return false;
  return /^[A-Z]{3}$/.test(trimmed);
}

export function getCurrencyOption(currency?: string | null): CurrencyOption | null {
  if (!currency) return null;
  const code = currency.trim().toUpperCase();
  return SUPPORTED_CURRENCIES.find((c) => c.code === code) || null;
}

export function getCurrencyMinDailyBudget(currency?: string | null): number {
  return getCurrencyOption(currency)?.minDailyBudget ?? 1;
}

export function formatCurrencyValue(amount: number, currency?: string | null): string {
  const validCode = isValidCurrencyCode(currency) ? currency!.trim().toUpperCase() : null;
  if (!validCode) return amount.toLocaleString();
  return `${amount.toLocaleString()} ${validCode}`;
}

export function toMetaBudgetMinorUnits(dailyBudget: number, currency: string): number {
  if (!isValidCurrencyCode(currency)) {
    throw new Error(`Invalid or unknown Meta Ads account currency "${currency}".`);
  }
  const code = currency.trim().toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(code)) {
    return Math.max(1, Math.round(dailyBudget));
  }
  return Math.max(100, Math.round(dailyBudget * 100));
}
