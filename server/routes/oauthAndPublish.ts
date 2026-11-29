import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import {
  getEuRegulatedCountries,
  isValidCurrencyCode,
  resolveCountry,
  resolveCountryIso2Strict,
  toMetaBudgetMinorUnits,
} from '../../shared/plans.ts';
import { signOAuthState, verifyOAuthState } from '../lib/crypto.ts';
import {
  createDiscoverySession,
  deleteDiscoverySession,
  getAccountTokenFromVault,
  getDiscoverySession,
  getUserVaultStatus,
  readSessionTokenBundle,
  removeAccountTokenFromVault,
  storeAccountTokenInVault,
  type DiscoveredGoogleAccount,
  type DiscoveredMetaAccount,
  type MetaPageSummary,
} from '../lib/tokenVault.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';

export const META_GRAPH_VERSION = 'v27.0';
export const GOOGLE_ADS_API_VERSION = 'v26';

export function getAppBaseUrl(): string {
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && appUrl !== 'MY_APP_URL') {
    return appUrl.replace(/\/+$/, '');
  }
  return 'http://localhost:3000';
}

function getAllowedPostMessageOrigin(): string {
  try {
    return new URL(getAppBaseUrl()).origin;
  } catch {
    return '*';
  }
}

function renderPopupResultHtml(payload: Record<string, unknown>, targetOrigin: string): string {
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const safeOrigin = JSON.stringify(targetOrigin);
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>AdPilot AI OAuth</title></head>
  <body style="font-family: system-ui, sans-serif; padding: 24px; color: #18181b;">
    <p>Completing ad account authorization...</p>
    <script>
      (function() {
        var data = ${safeJson};
        var target = ${safeOrigin};
        if (window.opener) {
          try {
            window.opener.postMessage(data, target);
          } catch (e) {
            window.opener.postMessage(data, window.location.origin);
          }
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
  </body>
</html>`;
}

export function mapMetaCtaType(rawCta: string): string {
  const norm = rawCta.trim().toUpperCase().replace(/\s+/g, '_');
  const allowlist = new Set([
    'LEARN_MORE',
    'SIGN_UP',
    'SHOP_NOW',
    'GET_QUOTE',
    'CONTACT_US',
    'BOOK_TRAVEL',
    'DOWNLOAD',
    'APPLY_NOW',
    'SUBSCRIBE',
    'GET_OFFER',
  ]);
  if (allowlist.has(norm)) return norm;
  if (norm.includes('SHOP') || norm.includes('BUY')) return 'SHOP_NOW';
  if (norm.includes('BOOK') || norm.includes('SCHEDULE')) return 'GET_QUOTE';
  if (norm.includes('SIGN') || norm.includes('REGISTER') || norm.includes('START')) return 'SIGN_UP';
  if (norm.includes('CONTACT') || norm.includes('CALL')) return 'CONTACT_US';
  if (norm.includes('OFFER') || norm.includes('CLAIM')) return 'GET_OFFER';
  return 'LEARN_MORE';
}

export const metaMediaUploadSchema = z.object({
  filename: z.string().min(1).max(120),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  base64Data: z.string().min(16).max(8_000_000),
});

export const publishMetaSchema = z.object({
  adAccountId: z.string().min(1).max(128),
  currency: z
    .string()
    .trim()
    .refine((c) => isValidCurrencyCode(c), 'Valid 3-letter Meta Ads account currency is required.'),
  pageId: z.string().min(1, 'A Facebook Page ID is required to create a Meta Ad Creative.').max(128),
  instagramActorId: z.string().max(128).optional(),
  targetingCountries: z
    .array(z.string().trim().min(2).max(100))
    .min(1, 'At least one valid target country is required.')
    .max(25),
  dsaBeneficiary: z.string().trim().max(200).optional(),
  dsaPayor: z.string().trim().max(200).optional(),
  campaignName: z.string().min(1).max(140),
  objective: z.enum(['Leads', 'Sales', 'Website Traffic']),
  dailyBudget: z.number().min(1).max(50000000),
  publishMode: z.enum(['PAUSED', 'ACTIVE']).default('PAUSED'),
  website: z.string().url(),
  adSetName: z.string().min(1).max(140),
  adName: z.string().min(1).max(140).optional(),
  headline: z.string().min(1).max(200),
  primaryText: z.string().min(1).max(2000),
  description: z.string().max(400).optional(),
  cta: z.string().min(1).max(60),
  imageHash: z.string().max(128).optional(),
  videoId: z.string().max(128).optional(),
  uploadedMedia: metaMediaUploadSchema.optional(),
});

export const googleGeoTargetInputSchema = z.object({
  resourceName: z.string().regex(/^geoTargetConstants\/\d+$/),
  name: z.string().min(1).max(160),
  countryCode: z.string().max(4).optional(),
  targetType: z.string().max(40).optional(),
});

export const publishGoogleSchema = z
  .object({
    customerId: z.string().min(1).max(128),
    loginCustomerId: z.string().max(128).optional(),
    campaignType: z.enum(['SEARCH', 'PERFORMANCE_MAX', 'DISPLAY', 'VIDEO']).default('SEARCH'),
    currency: z
      .string()
      .trim()
      .refine((c) => isValidCurrencyCode(c), 'Valid 3-letter Google Ads account currency is required.'),
    targetingCountries: z.array(z.string().trim().min(2).max(100)).max(25).default([]),
    excludedCountries: z.array(z.string().trim().min(2).max(100)).max(25).default([]),
    geoTargets: z.array(googleGeoTargetInputSchema).max(25).default([]),
    excludedGeoTargets: z.array(googleGeoTargetInputSchema).max(25).default([]),
    positiveGeoTargetType: z.enum(['PRESENCE', 'PRESENCE_OR_INTEREST']).default('PRESENCE'),
    campaignName: z.string().min(1).max(140),
    dailyBudget: z.number().min(1).max(50000000),
    publishMode: z.enum(['PAUSED', 'ENABLED']).default('PAUSED'),
    website: z.string().url(),
    adGroupName: z.string().min(1).max(140),
    keywords: z
      .array(
        z.object({
          text: z.string().min(1).max(80),
          matchType: z.enum(['EXACT', 'PHRASE', 'BROAD']),
        })
      )
      .min(1)
      .max(50),
    negativeKeywords: z.array(z.string().min(1).max(80)).max(50).default([]),
    headlines: z.array(z.string().min(1).max(30)).min(3).max(15),
    descriptions: z.array(z.string().min(1).max(90)).min(2).max(4),
  })
  .refine((d) => d.targetingCountries.length + d.geoTargets.length > 0, {
    message: 'At least one target country or geographic location is required before publishing to Google Ads.',
    path: ['targetingCountries'],
  });

const connectSelectionSchema = z.object({
  selectionSessionId: z.string().min(10).max(128),
  accountIds: z.array(z.string().min(1).max(128)).min(1).max(50),
});

export interface ResolvedGoogleGeoTarget {
  resourceName: string;
  id: string;
  name: string;
  canonicalName: string;
  countryCode: string;
  targetType: string;
  status: string;
}

export async function suggestGoogleGeoTargets(params: {
  query: string;
  countryCode?: string;
  accessToken: string;
  devToken: string;
  loginCustomerId?: string;
}): Promise<ResolvedGoogleGeoTarget[]> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.accessToken}`,
    'developer-token': params.devToken,
    'Content-Type': 'application/json',
  };
  if (params.loginCustomerId) {
    headers['login-customer-id'] = params.loginCustomerId;
  }

  const body: Record<string, unknown> = {
    locale: 'en',
    locationNames: { names: [params.query] },
  };
  if (params.countryCode) {
    body.countryCode = params.countryCode.toUpperCase();
  }

  const suggestRes = await fetch(
    `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/geoTargetConstants:suggest`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }
  );
  const suggestJson = (await suggestRes.json()) as {
    geoTargetConstantSuggestions?: Array<{
      geoTargetConstant?: {
        resourceName?: string;
        id?: string;
        name?: string;
        canonicalName?: string;
        countryCode?: string;
        targetType?: string;
        status?: string;
      };
    }>;
    error?: { message?: string };
  };

  if (!suggestRes.ok) {
    throw new Error(
      suggestJson.error?.message ||
        `Google GeoTargetConstantService lookup failed for "${params.query}".`
    );
  }

  return (suggestJson.geoTargetConstantSuggestions || [])
    .map((item) => item.geoTargetConstant)
    .filter(
      (g): g is NonNullable<typeof g> =>
        Boolean(g?.resourceName && g?.status === 'ENABLED')
    )
    .map((g) => ({
      resourceName: g.resourceName!,
      id: String(g.id || g.resourceName!.replace('geoTargetConstants/', '')),
      name: g.name || g.canonicalName || params.query,
      canonicalName: g.canonicalName || g.name || params.query,
      countryCode: g.countryCode || params.countryCode || '',
      targetType: g.targetType || 'Unknown',
      status: g.status || 'ENABLED',
    }));
}

export async function resolveGoogleGeoTargetConstant(params: {
  countryInput: string;
  accessToken: string;
  devToken: string;
  loginCustomerId?: string;
}): Promise<ResolvedGoogleGeoTarget> {
  const resolved = resolveCountry(params.countryInput);
  if (!resolved) {
    throw new Error(
      `Unrecognized or invalid country "${params.countryInput}". Provide a valid ISO 3166-1 country name or 2-letter code.`
    );
  }

  const suggestions = await suggestGoogleGeoTargets({
    query: resolved.name,
    countryCode: resolved.code,
    accessToken: params.accessToken,
    devToken: params.devToken,
    loginCustomerId: params.loginCustomerId,
  });

  const exactCountry =
    suggestions.find(
      (s) =>
        s.targetType.toUpperCase() === 'COUNTRY' &&
        s.countryCode.toUpperCase() === resolved.code
    ) ||
    suggestions.find((s) => s.countryCode.toUpperCase() === resolved.code);

  if (!exactCountry) {
    throw new Error(
      `Google Ads GeoTargetConstantService could not resolve a targetable location for ${resolved.name} (${resolved.code}).`
    );
  }

  return exactCountry;
}

export function buildGoogleGeoCriteriaOperations(params: {
  campaignResourceName: string;
  positiveGeoResourceNames: string[];
  negativeGeoResourceNames?: string[];
}): Array<{
  create: {
    campaign: string;
    negative: boolean;
    location: { geoTargetConstant: string };
  };
}> {
  const pos = Array.from(new Set(params.positiveGeoResourceNames)).map((geoTargetConstant) => ({
    create: {
      campaign: params.campaignResourceName,
      negative: false,
      location: { geoTargetConstant },
    },
  }));
  const neg = Array.from(new Set(params.negativeGeoResourceNames || []))
    .filter((geo) => !params.positiveGeoResourceNames.includes(geo))
    .map((geoTargetConstant) => ({
      create: {
        campaign: params.campaignResourceName,
        negative: true,
        location: { geoTargetConstant },
      },
    }));
  return [...pos, ...neg];
}

async function refreshGoogleAccessToken(params: {
  uid: string;
  accountId: string;
  refreshToken: string;
  loginCustomerId?: string;
}): Promise<{ accessToken: string; expiresAt: number }> {
  const clientId = process.env.GOOGLE_ADS_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_ADS_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('Google Ads OAuth client secrets are not configured on the server.');
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: params.refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
  };
  if (!res.ok || !json.access_token) {
    throw new Error(json.error_description || 'Failed to refresh Google Ads access token. Please reconnect.');
  }

  const expiresAt = Date.now() + (json.expires_in || 3600) * 1000;
  storeAccountTokenInVault({
    uid: params.uid,
    provider: 'google',
    accountId: params.accountId,
    tokenBundle: {
      accessToken: json.access_token,
      refreshToken: params.refreshToken,
    },
    tokenExpiresAt: expiresAt,
    loginCustomerId: params.loginCustomerId,
  });

  return { accessToken: json.access_token, expiresAt };
}

async function queryGoogleCustomerDetails(params: {
  customerId: string;
  accessToken: string;
  devToken: string;
  loginCustomerId?: string;
}): Promise<{
  accountId: string;
  accountName: string;
  currency: string;
  isManager: boolean;
}> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${params.accessToken}`,
    'developer-token': params.devToken,
    'Content-Type': 'application/json',
  };
  if (params.loginCustomerId) {
    headers['login-customer-id'] = params.loginCustomerId;
  }

  const searchRes = await fetch(
    `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/customers/${params.customerId}/googleAds:search`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        query:
          'SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.manager FROM customer LIMIT 1',
      }),
    }
  );
  if (!searchRes.ok) {
    return {
      accountId: params.customerId,
      accountName: `Google Ads ${params.customerId}`,
      currency: 'UNKNOWN',
      isManager: false,
    };
  }
  const searchJson = (await searchRes.json()) as {
    results?: Array<{
      customer?: {
        id?: string;
        descriptiveName?: string;
        currencyCode?: string;
        manager?: boolean;
      };
    }>;
  };
  const c = searchJson.results?.[0]?.customer;
  return {
    accountId: String(c?.id || params.customerId),
    accountName: c?.descriptiveName || `Google Ads ${params.customerId}`,
    currency: c?.currencyCode || 'UNKNOWN',
    isManager: Boolean(c?.manager),
  };
}

export function registerOAuthAndPublishRoutes(app: Express): void {
  // Vault active connection check (returns ONLY status flags, zero tokens)
  app.get('/api/oauth/vault-status', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({
      starterTierEphemeralVault: true,
      vault: getUserVaultStatus(req.user!.uid),
    });
  });

  // Meta Ads OAuth URL (v27.0)
  app.get('/api/oauth/meta/url', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const callbackUrl = `${getAppBaseUrl()}/auth/meta/callback`;
    const clientId = process.env.META_APP_ID?.trim();
    const clientSecret = process.env.META_APP_SECRET?.trim();

    if (!clientId || !clientSecret) {
      res.json({
        configured: false,
        provider: 'meta',
        callbackUrl,
        requiredEnvVars: ['META_APP_ID', 'META_APP_SECRET'],
      });
      return;
    }

    const nonce = crypto.randomBytes(12).toString('hex');
    const state = signOAuthState({
      uid: req.user!.uid,
      provider: 'meta',
      origin: getAllowedPostMessageOrigin(),
      nonce,
      ts: Date.now(),
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callbackUrl,
      response_type: 'code',
      scope: 'ads_management,ads_read,business_management,pages_show_list,pages_read_engagement',
      state,
    });

    res.json({
      configured: true,
      url: `https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth?${params.toString()}`,
      callbackUrl,
    });
  });

  // Meta Ads OAuth Callback (v27.0 - tokens NEVER sent to browser)
  const metaCallback = async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const stateStr = typeof req.query.state === 'string' ? req.query.state : '';
    const errDesc =
      typeof req.query.error_description === 'string' ? req.query.error_description : '';
    const fallbackOrigin = getAllowedPostMessageOrigin();

    if (errDesc || !code || !stateStr) {
      res.status(400).send(
        renderPopupResultHtml(
          {
            type: 'OAUTH_AUTH_ERROR',
            provider: 'meta',
            error: errDesc || 'Authorization was cancelled or missing code.',
          },
          fallbackOrigin
        )
      );
      return;
    }

    let targetOrigin = fallbackOrigin;
    try {
      const state = verifyOAuthState<{
        uid: string;
        provider: string;
        origin?: string;
        ts: number;
      }>(stateStr);
      if (state.origin) targetOrigin = state.origin;
      if (state.provider !== 'meta' || Date.now() - state.ts > 10 * 60 * 1000) {
        throw new Error('Expired or mismatched Meta OAuth state.');
      }

      const clientId = process.env.META_APP_ID?.trim();
      const clientSecret = process.env.META_APP_SECRET?.trim();
      if (!clientId || !clientSecret) {
        throw new Error('Meta OAuth credentials are not configured.');
      }
      const callbackUrl = `${getAppBaseUrl()}/auth/meta/callback`;

      const tokenUrl = new URL(`https://graph.facebook.com/${META_GRAPH_VERSION}/oauth/access_token`);
      tokenUrl.searchParams.set('client_id', clientId);
      tokenUrl.searchParams.set('client_secret', clientSecret);
      tokenUrl.searchParams.set('redirect_uri', callbackUrl);
      tokenUrl.searchParams.set('code', code);

      const tokenRes = await fetch(tokenUrl.toString());
      const tokenJson = (await tokenRes.json()) as {
        access_token?: string;
        expires_in?: number;
        error?: { message?: string };
      };
      if (!tokenRes.ok || !tokenJson.access_token) {
        throw new Error(tokenJson.error?.message || 'Failed to exchange Meta OAuth code.');
      }

      // Exchange for long-lived user token when supported
      let finalAccessToken = tokenJson.access_token;
      let expiresInSec = tokenJson.expires_in || 3600;
      const longUrl = new URL(`https://graph.facebook.com/${META_GRAPH_VERSION}/oauth/access_token`);
      longUrl.searchParams.set('grant_type', 'fb_exchange_token');
      longUrl.searchParams.set('client_id', clientId);
      longUrl.searchParams.set('client_secret', clientSecret);
      longUrl.searchParams.set('fb_exchange_token', tokenJson.access_token);
      const longRes = await fetch(longUrl.toString());
      if (longRes.ok) {
        const longJson = (await longRes.json()) as { access_token?: string; expires_in?: number };
        if (longJson.access_token) {
          finalAccessToken = longJson.access_token;
          expiresInSec = longJson.expires_in || 60 * 24 * 3600;
        }
      }
      const tokenExpiresAt = Date.now() + expiresInSec * 1000;

      // Discover Ad Accounts
      const adAccountsRes = await fetch(
        `https://graph.facebook.com/${META_GRAPH_VERSION}/me/adaccounts?fields=id,name,currency,account_status,business{id,name}&limit=50&access_token=${encodeURIComponent(
          finalAccessToken
        )}`
      );
      const adAccountsJson = (await adAccountsRes.json()) as {
        data?: Array<{
          id: string;
          name: string;
          currency?: string;
          account_status?: number;
          business?: { id: string; name: string };
        }>;
        error?: { message?: string };
      };
      if (!adAccountsRes.ok) {
        throw new Error(adAccountsJson.error?.message || 'Failed to fetch Meta ad accounts.');
      }

      const accounts: DiscoveredMetaAccount[] = (adAccountsJson.data || []).map((acc) => ({
        accountId: acc.id,
        accountName: acc.name || acc.id,
        currency: acc.currency || 'UNKNOWN',
        accountStatus: acc.account_status === 1 ? 'ACTIVE' : `STATUS_${acc.account_status ?? 'UNKNOWN'}`,
        businessName: acc.business?.name,
      }));

      // Discover Facebook Pages & Instagram Actor IDs required for Ad Creatives
      let pages: MetaPageSummary[] = [];
      const pagesRes = await fetch(
        `https://graph.facebook.com/${META_GRAPH_VERSION}/me/accounts?fields=id,name,instagram_business_account{id,username}&limit=50&access_token=${encodeURIComponent(
          finalAccessToken
        )}`
      );
      if (pagesRes.ok) {
        const pagesJson = (await pagesRes.json()) as {
          data?: Array<{
            id: string;
            name: string;
            instagram_business_account?: { id: string; username?: string };
          }>;
        };
        pages = (pagesJson.data || []).map((p) => ({
          pageId: p.id,
          pageName: p.name,
          instagramActorId: p.instagram_business_account?.id,
          instagramUsername: p.instagram_business_account?.username,
        }));
      }

      const selectionSessionId = createDiscoverySession({
        uid: state.uid,
        provider: 'meta',
        tokenBundle: { accessToken: finalAccessToken },
        tokenExpiresAt,
        metaAccounts: accounts,
        metaPages: pages,
      });

      // Zero tokens in postMessage!
      res.send(
        renderPopupResultHtml(
          {
            type: 'OAUTH_AUTH_DISCOVERED',
            provider: 'meta',
            uid: state.uid,
            selectionSessionId,
            accounts,
            pages,
            tokenExpiresAt,
          },
          targetOrigin
        )
      );
    } catch (error) {
      res.status(400).send(
        renderPopupResultHtml(
          {
            type: 'OAUTH_AUTH_ERROR',
            provider: 'meta',
            error: error instanceof Error ? error.message : 'Meta OAuth failed.',
          },
          targetOrigin
        )
      );
    }
  };
  app.get(['/auth/meta/callback', '/auth/meta/callback/'], metaCallback);

  // Confirm Meta Ad Account Selection (keeps tokens backend-only)
  app.post('/api/oauth/meta/connect', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = connectSelectionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid account selection request.' });
      return;
    }
    const uid = req.user!.uid;
    const session = getDiscoverySession(parsed.data.selectionSessionId, uid, 'meta');
    if (!session) {
      res.status(400).json({ error: 'OAuth selection session expired. Please reconnect Meta Ads.' });
      return;
    }

    const tokenBundle = readSessionTokenBundle<{ accessToken: string }>(session);
    const available = session.metaAccounts || [];
    const selected = available.filter((acc) => parsed.data.accountIds.includes(acc.accountId));
    if (selected.length === 0) {
      res.status(400).json({ error: 'No valid discovered Meta ad accounts selected.' });
      return;
    }

    for (const acc of selected) {
      storeAccountTokenInVault({
        uid,
        provider: 'meta',
        accountId: acc.accountId,
        tokenBundle,
        tokenExpiresAt: session.tokenExpiresAt,
      });
    }
    deleteDiscoverySession(session.id);

    res.json({
      connectedAccounts: selected.map((acc) => ({
        ...acc,
        tokenExpiresAt: session.tokenExpiresAt,
        pages: session.metaPages || [],
      })),
    });
  });

  app.post('/api/oauth/meta/disconnect', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const accountId = typeof req.body?.accountId === 'string' ? req.body.accountId : '';
    if (!accountId) {
      res.status(400).json({ error: 'accountId is required.' });
      return;
    }
    removeAccountTokenFromVault({ uid: req.user!.uid, provider: 'meta', accountId });
    res.json({ ok: true });
  });

  // Google Ads OAuth URL (v26)
  app.get('/api/oauth/google/url', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const callbackUrl = `${getAppBaseUrl()}/auth/google/callback`;
    const clientId = process.env.GOOGLE_ADS_CLIENT_ID?.trim();
    const clientSecret = process.env.GOOGLE_ADS_CLIENT_SECRET?.trim();

    if (!clientId || !clientSecret) {
      res.json({
        configured: false,
        provider: 'google',
        callbackUrl,
        requiredEnvVars: [
          'GOOGLE_ADS_CLIENT_ID',
          'GOOGLE_ADS_CLIENT_SECRET',
          'GOOGLE_ADS_DEVELOPER_TOKEN',
        ],
      });
      return;
    }

    const nonce = crypto.randomBytes(12).toString('hex');
    const state = signOAuthState({
      uid: req.user!.uid,
      provider: 'google',
      origin: getAllowedPostMessageOrigin(),
      nonce,
      ts: Date.now(),
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callbackUrl,
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/adwords',
      access_type: 'offline',
      prompt: 'consent',
      state,
    });

    res.json({
      configured: true,
      url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      callbackUrl,
    });
  });

  // Google Ads OAuth Callback (v26.2 - tokens NEVER sent to browser)
  const googleCallback = async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const stateStr = typeof req.query.state === 'string' ? req.query.state : '';
    const errParam = typeof req.query.error === 'string' ? req.query.error : '';
    const fallbackOrigin = getAllowedPostMessageOrigin();

    if (errParam || !code || !stateStr) {
      res.status(400).send(
        renderPopupResultHtml(
          {
            type: 'OAUTH_AUTH_ERROR',
            provider: 'google',
            error: errParam || 'Google Ads authorization was cancelled.',
          },
          fallbackOrigin
        )
      );
      return;
    }

    let targetOrigin = fallbackOrigin;
    try {
      const state = verifyOAuthState<{
        uid: string;
        provider: string;
        origin?: string;
        ts: number;
      }>(stateStr);
      if (state.origin) targetOrigin = state.origin;
      if (state.provider !== 'google' || Date.now() - state.ts > 10 * 60 * 1000) {
        throw new Error('Expired or mismatched Google OAuth state.');
      }

      const clientId = process.env.GOOGLE_ADS_CLIENT_ID?.trim();
      const clientSecret = process.env.GOOGLE_ADS_CLIENT_SECRET?.trim();
      if (!clientId || !clientSecret) {
        throw new Error('Google Ads OAuth client credentials are not configured.');
      }
      const devToken = process.env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim() || '';
      const callbackUrl = `${getAppBaseUrl()}/auth/google/callback`;

      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: callbackUrl,
          grant_type: 'authorization_code',
        }),
      });
      const tokenJson = (await tokenRes.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error_description?: string;
      };
      if (!tokenRes.ok || !tokenJson.access_token) {
        throw new Error(tokenJson.error_description || 'Failed to exchange Google OAuth code.');
      }

      const tokenExpiresAt = Date.now() + (tokenJson.expires_in || 3600) * 1000;
      const discoveredAccounts: DiscoveredGoogleAccount[] = [];
      const seenIds = new Set<string>();

      if (devToken) {
        const listRes = await fetch(
          `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/customers:listAccessibleCustomers`,
          {
            headers: {
              Authorization: `Bearer ${tokenJson.access_token}`,
              'developer-token': devToken,
            },
          }
        );
        if (listRes.ok) {
          const listJson = (await listRes.json()) as { resourceNames?: string[] };
          const topIds = (listJson.resourceNames || []).map((rn) => rn.replace('customers/', ''));

          for (const cid of topIds.slice(0, 20)) {
            const info = await queryGoogleCustomerDetails({
              customerId: cid,
              accessToken: tokenJson.access_token,
              devToken,
            });
            if (!seenIds.has(info.accountId)) {
              seenIds.add(info.accountId);
              discoveredAccounts.push(info);
            }

            // If Manager (MCC) account, also discover direct non-manager client accounts
            if (info.isManager) {
              const childRes = await fetch(
                `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/customers/${info.accountId}/googleAds:search`,
                {
                  method: 'POST',
                  headers: {
                    Authorization: `Bearer ${tokenJson.access_token}`,
                    'developer-token': devToken,
                    'login-customer-id': info.accountId,
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify({
                    query:
                      "SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.manager, customer_client.status FROM customer_client WHERE customer_client.level = 1 AND customer_client.manager = false AND customer_client.status = 'ENABLED' LIMIT 50",
                  }),
                }
              );
              if (childRes.ok) {
                const childJson = (await childRes.json()) as {
                  results?: Array<{
                    customerClient?: {
                      id?: string;
                      descriptiveName?: string;
                      currencyCode?: string;
                      manager?: boolean;
                    };
                  }>;
                };
                for (const row of childJson.results || []) {
                  const child = row.customerClient;
                  if (child?.id && !seenIds.has(String(child.id))) {
                    seenIds.add(String(child.id));
                    discoveredAccounts.push({
                      accountId: String(child.id),
                      accountName: child.descriptiveName || `Google Ads ${child.id}`,
                      currency: child.currencyCode || info.currency || 'UNKNOWN',
                      isManager: false,
                      loginCustomerId: info.accountId,
                    });
                  }
                }
              }
            }
          }
        }
      }

      const selectionSessionId = createDiscoverySession({
        uid: state.uid,
        provider: 'google',
        tokenBundle: {
          accessToken: tokenJson.access_token,
          refreshToken: tokenJson.refresh_token || '',
        },
        tokenExpiresAt,
        googleAccounts: discoveredAccounts,
      });

      // Zero tokens in postMessage!
      res.send(
        renderPopupResultHtml(
          {
            type: 'OAUTH_AUTH_DISCOVERED',
            provider: 'google',
            uid: state.uid,
            selectionSessionId,
            accounts: discoveredAccounts,
            tokenExpiresAt,
            missingDeveloperToken: !devToken,
          },
          targetOrigin
        )
      );
    } catch (error) {
      res.status(400).send(
        renderPopupResultHtml(
          {
            type: 'OAUTH_AUTH_ERROR',
            provider: 'google',
            error: error instanceof Error ? error.message : 'Google Ads OAuth failed.',
          },
          targetOrigin
        )
      );
    }
  };
  app.get(['/auth/google/callback', '/auth/google/callback/'], googleCallback);

  // Confirm Google Ads Account Selection (keeps tokens backend-only)
  app.post('/api/oauth/google/connect', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = connectSelectionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid account selection request.' });
      return;
    }
    const uid = req.user!.uid;
    const session = getDiscoverySession(parsed.data.selectionSessionId, uid, 'google');
    if (!session) {
      res.status(400).json({ error: 'OAuth selection session expired. Please reconnect Google Ads.' });
      return;
    }

    const tokenBundle = readSessionTokenBundle<{ accessToken: string; refreshToken?: string }>(session);
    const available = session.googleAccounts || [];
    const selected = available.filter((acc) => parsed.data.accountIds.includes(acc.accountId));
    if (selected.length === 0) {
      res.status(400).json({ error: 'No valid discovered Google Ads accounts selected.' });
      return;
    }

    for (const acc of selected) {
      storeAccountTokenInVault({
        uid,
        provider: 'google',
        accountId: acc.accountId,
        tokenBundle,
        tokenExpiresAt: session.tokenExpiresAt,
        loginCustomerId: acc.loginCustomerId,
      });
    }
    deleteDiscoverySession(session.id);

    res.json({
      connectedAccounts: selected.map((acc) => ({
        ...acc,
        tokenExpiresAt: session.tokenExpiresAt,
      })),
    });
  });

  app.post('/api/oauth/google/disconnect', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const accountId = typeof req.body?.accountId === 'string' ? req.body.accountId : '';
    if (!accountId) {
      res.status(400).json({ error: 'accountId is required.' });
      return;
    }
    removeAccountTokenFromVault({ uid: req.user!.uid, provider: 'google', accountId });
    res.json({ ok: true });
  });

  // Live Google Ads GeoTargetConstantService Lookup (countries, regions, cities)
  app.post('/api/geo/google/suggest', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const customerId = typeof req.body?.customerId === 'string' ? req.body.customerId.replace(/-/g, '') : '';
    const queryText = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    const countryInput = typeof req.body?.countryCode === 'string' ? req.body.countryCode.trim() : '';
    const loginCustomerId =
      typeof req.body?.loginCustomerId === 'string' ? req.body.loginCustomerId.replace(/-/g, '') : '';

    if (!customerId || queryText.length < 2 || queryText.length > 100) {
      res.status(400).json({ error: 'customerId and a location query (2-100 chars) are required.' });
      return;
    }

    const devToken = process.env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim();
    if (!devToken) {
      res.status(503).json({
        error: 'GOOGLE_ADS_DEVELOPER_TOKEN is not configured for live GeoTargetConstantService lookup.',
      });
      return;
    }

    const vaultRecord = getAccountTokenFromVault<{ accessToken: string; refreshToken?: string }>({
      uid: req.user!.uid,
      provider: 'google',
      accountId: customerId,
    });
    if (!vaultRecord) {
      res.status(401).json({
        code: 'TOKEN_RECONNECT_REQUIRED',
        error: 'Google Ads backend OAuth session is not active. Reconnect Google Ads to search regions/cities.',
      });
      return;
    }

    let resolvedCountryCode: string | undefined;
    if (countryInput) {
      const resolved = resolveCountry(countryInput);
      if (!resolved) {
        res.status(400).json({ error: `Unrecognized country filter "${countryInput}".` });
        return;
      }
      resolvedCountryCode = resolved.code;
    }

    try {
      let accessToken = vaultRecord.tokenBundle.accessToken;
      if (vaultRecord.tokenExpiresAt && vaultRecord.tokenExpiresAt <= Date.now() + 60_000 && vaultRecord.tokenBundle.refreshToken) {
        const refreshed = await refreshGoogleAccessToken({
          uid: req.user!.uid,
          accountId: customerId,
          refreshToken: vaultRecord.tokenBundle.refreshToken,
          loginCustomerId: vaultRecord.loginCustomerId,
        });
        accessToken = refreshed.accessToken;
      }

      const suggestions = await suggestGoogleGeoTargets({
        query: queryText,
        countryCode: resolvedCountryCode,
        accessToken,
        devToken,
        loginCustomerId: loginCustomerId || vaultRecord.loginCustomerId,
      });
      res.json({ suggestions });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Google GeoTargetConstant lookup failed.',
      });
    }
  });

  // Publish Complete Campaign Sequence to Meta Marketing API v27.0
  // Sequence: Media Upload/Validate -> Campaign -> Ad Set -> Ad Creative -> Ad
  app.post('/api/publish/meta', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = publishMetaSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Meta publish payload.', details: parsed.error.flatten() });
      return;
    }

    const input = parsed.data;
    const uid = req.user!.uid;
    const vaultRecord = getAccountTokenFromVault<{ accessToken: string }>({
      uid,
      provider: 'meta',
      accountId: input.adAccountId,
    });

    if (!vaultRecord) {
      res.status(401).json({
        code: 'TOKEN_RECONNECT_REQUIRED',
        error:
          'Backend Meta OAuth session is not active for this account (cleared on server restart or not connected). Please reconnect Meta Ads before publishing.',
      });
      return;
    }

    if (vaultRecord.tokenExpiresAt && vaultRecord.tokenExpiresAt <= Date.now()) {
      res.status(401).json({
        code: 'TOKEN_RECONNECT_REQUIRED',
        error: 'Meta OAuth token has expired. Please reconnect your Meta Ads account.',
      });
      return;
    }

    const hasMedia = Boolean(
      input.uploadedMedia || (input.imageHash && input.imageHash.trim()) || (input.videoId && input.videoId.trim())
    );
    if (!hasMedia) {
      res.status(400).json({
        error:
          'Actual ad media (uploaded image, Meta image_hash, or video_id) is required before creating a Meta Ad Creative and Ad. AI creative briefs are text instructions, not uploaded media.',
      });
      return;
    }

    const accessToken = vaultRecord.tokenBundle.accessToken;
    const actId = input.adAccountId.startsWith('act_')
      ? input.adAccountId
      : `act_${input.adAccountId}`;
    const stepLogs: Array<{ step: string; status: 'ok' | 'failed'; resourceId?: string; detail?: string }> = [];

    try {
      // Step 1: Upload or validate media
      let resolvedImageHash = input.imageHash?.trim() || '';
      const resolvedVideoId = input.videoId?.trim() || '';

      if (input.uploadedMedia && !resolvedImageHash && !resolvedVideoId) {
        const cleanBase64 = input.uploadedMedia.base64Data.replace(/^data:[^;]+;base64,/, '');
        const form = new URLSearchParams({
          bytes: cleanBase64,
          name: input.uploadedMedia.filename,
          access_token: accessToken,
        });
        const imgRes = await fetch(
          `https://graph.facebook.com/${META_GRAPH_VERSION}/${actId}/adimages`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: form.toString(),
          }
        );
        const imgJson = (await imgRes.json()) as {
          images?: Record<string, { hash?: string }>;
          error?: { message?: string };
        };
        const firstEntry = imgJson.images ? Object.values(imgJson.images)[0] : undefined;
        if (!imgRes.ok || !firstEntry?.hash) {
          throw new Error(imgJson.error?.message || 'Meta media upload (adimages) failed.');
        }
        resolvedImageHash = firstEntry.hash;
        stepLogs.push({ step: 'media_upload', status: 'ok', resourceId: resolvedImageHash });
      } else {
        stepLogs.push({
          step: 'media_verify',
          status: 'ok',
          resourceId: resolvedImageHash || resolvedVideoId,
        });
      }

      // Step 2: Create Campaign
      const metaObjectiveMap: Record<string, string> = {
        Leads: 'OUTCOME_LEADS',
        Sales: 'OUTCOME_SALES',
        'Website Traffic': 'OUTCOME_TRAFFIC',
      };
      const campaignRes = await fetch(
        `https://graph.facebook.com/${META_GRAPH_VERSION}/${actId}/campaigns`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: input.campaignName,
            objective: metaObjectiveMap[input.objective] || 'OUTCOME_TRAFFIC',
            status: input.publishMode,
            special_ad_categories: [],
            is_adset_budget_sharing_enabled: false,
            access_token: accessToken,
          }),
        }
      );
      const campaignJson = (await campaignRes.json()) as {
        id?: string;
        error?: { message?: string };
      };
      if (!campaignRes.ok || !campaignJson.id) {
        throw new Error(campaignJson.error?.message || 'Meta Campaign creation failed.');
      }
      stepLogs.push({ step: 'campaign_create', status: 'ok', resourceId: campaignJson.id });

      // Step 3: Create Ad Set (strict ISO-2 countries, currency minor units, EU DSA compliance)
      const countriesIso = Array.from(
        new Set(input.targetingCountries.map((c) => resolveCountryIso2Strict(c)))
      );
      const euCountries = getEuRegulatedCountries(countriesIso);
      if (euCountries.length > 0 && (!input.dsaBeneficiary?.trim() || !input.dsaPayor?.trim())) {
        throw new Error(
          `Targeting EU/EEA locations (${euCountries.join(', ')}) on Meta Marketing API v27.0 requires Digital Services Act (DSA) "dsaBeneficiary" and "dsaPayor" disclosures.`
        );
      }

      const dailyBudgetMinor = toMetaBudgetMinorUnits(input.dailyBudget, input.currency);
      const adSetBody: Record<string, unknown> = {
        name: input.adSetName,
        campaign_id: campaignJson.id,
        daily_budget: dailyBudgetMinor,
        billing_event: 'IMPRESSIONS',
        optimization_goal: input.objective === 'Website Traffic' ? 'LINK_CLICKS' : 'LANDING_PAGE_VIEWS',
        targeting: { geo_locations: { countries: countriesIso } },
        status: input.publishMode,
        access_token: accessToken,
      };
      if (euCountries.length > 0 && input.dsaBeneficiary?.trim() && input.dsaPayor?.trim()) {
        adSetBody.dsa_beneficiary = input.dsaBeneficiary.trim();
        adSetBody.dsa_payor = input.dsaPayor.trim();
      }

      const adSetRes = await fetch(
        `https://graph.facebook.com/${META_GRAPH_VERSION}/${actId}/adsets`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(adSetBody),
        }
      );
      const adSetJson = (await adSetRes.json()) as {
        id?: string;
        error?: { message?: string };
      };
      if (!adSetRes.ok || !adSetJson.id) {
        throw new Error(adSetJson.error?.message || 'Meta Ad Set creation failed.');
      }
      stepLogs.push({
        step: 'adset_create',
        status: 'ok',
        resourceId: adSetJson.id,
        detail: `${countriesIso.join(', ')} · ${dailyBudgetMinor} minor ${input.currency.toUpperCase()}${
          euCountries.length > 0 ? ' · EU DSA attached' : ''
        }`,
      });

      // Step 4: Create Ad Creative
      const ctaType = mapMetaCtaType(input.cta);
      const objectStorySpec: Record<string, unknown> = {
        page_id: input.pageId,
        ...(input.instagramActorId ? { instagram_user_id: input.instagramActorId } : {}),
      };

      if (resolvedVideoId) {
        objectStorySpec.video_data = {
          video_id: resolvedVideoId,
          message: input.primaryText,
          title: input.headline,
          link_description: input.description || '',
          call_to_action: {
            type: ctaType,
            value: { link: input.website },
          },
        };
      } else {
        objectStorySpec.link_data = {
          link: input.website,
          message: input.primaryText,
          name: input.headline,
          description: input.description || '',
          image_hash: resolvedImageHash,
          call_to_action: {
            type: ctaType,
            value: { link: input.website },
          },
        };
      }

      const creativeRes = await fetch(
        `https://graph.facebook.com/${META_GRAPH_VERSION}/${actId}/adcreatives`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: `${input.campaignName} Creative`,
            object_story_spec: objectStorySpec,
            access_token: accessToken,
          }),
        }
      );
      const creativeJson = (await creativeRes.json()) as {
        id?: string;
        error?: { message?: string };
      };
      if (!creativeRes.ok || !creativeJson.id) {
        throw new Error(creativeJson.error?.message || 'Meta Ad Creative creation failed.');
      }
      stepLogs.push({ step: 'creative_create', status: 'ok', resourceId: creativeJson.id });

      // Step 5: Create Individual Ad
      const adRes = await fetch(`https://graph.facebook.com/${META_GRAPH_VERSION}/${actId}/ads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: input.adName || `${input.campaignName} Ad 01`,
          adset_id: adSetJson.id,
          creative: { creative_id: creativeJson.id },
          status: input.publishMode,
          access_token: accessToken,
        }),
      });
      const adJson = (await adRes.json()) as {
        id?: string;
        error?: { message?: string };
      };
      if (!adRes.ok || !adJson.id) {
        throw new Error(adJson.error?.message || 'Meta Ad creation failed.');
      }
      stepLogs.push({ step: 'ad_create', status: 'ok', resourceId: adJson.id });

      res.json({
        success: true,
        platform: 'meta',
        apiVersion: META_GRAPH_VERSION,
        campaignId: campaignJson.id,
        adSetId: adSetJson.id,
        creativeId: creativeJson.id,
        adId: adJson.id,
        imageHash: resolvedImageHash || undefined,
        videoId: resolvedVideoId || undefined,
        currency: input.currency,
        targetingCountries: countriesIso,
        status: input.publishMode,
        stepLogs,
      });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to publish to Meta Ads.',
        stepLogs,
      });
    }
  });

  // Publish Search Campaign to Google Ads API v26.2
  // Sequence: GeoTargetConstantService Lookup -> CampaignBudget -> Campaign (geoTargetTypeSetting) -> CampaignCriterion (LocationInfo) -> Retrieve Criteria -> AdGroup -> Keywords -> Negative Keywords -> RSA
  app.post('/api/publish/google', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = publishGoogleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Invalid Google Ads publish payload.',
        details: parsed.error.flatten(),
      });
      return;
    }

    const input = parsed.data;
    if (input.campaignType !== 'SEARCH') {
      res.status(400).json({
        error: `Google Ads ${input.campaignType} campaigns are not enabled for direct API publishing yet. Only SEARCH campaigns are currently implemented.`,
      });
      return;
    }

    const devToken = process.env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim();
    if (!devToken) {
      res.status(503).json({
        error: 'GOOGLE_ADS_DEVELOPER_TOKEN is not configured in server environment variables.',
      });
      return;
    }

    const uid = req.user!.uid;
    const customerId = input.customerId.replace(/-/g, '');
    const vaultRecord = getAccountTokenFromVault<{ accessToken: string; refreshToken?: string }>({
      uid,
      provider: 'google',
      accountId: customerId,
    });

    if (!vaultRecord) {
      res.status(401).json({
        code: 'TOKEN_RECONNECT_REQUIRED',
        error:
          'Backend Google Ads OAuth session is not active for this account (cleared on server restart or not connected). Please reconnect Google Ads before publishing.',
      });
      return;
    }

    const stepLogs: Array<{ step: string; status: 'ok' | 'failed'; resourceId?: string; detail?: string }> = [];

    try {
      let accessToken = vaultRecord.tokenBundle.accessToken;
      if (vaultRecord.tokenExpiresAt && vaultRecord.tokenExpiresAt <= Date.now() + 60_000) {
        if (!vaultRecord.tokenBundle.refreshToken) {
          throw new Error('Google Ads access token expired and no refresh token is available. Reconnect Google Ads.');
        }
        const refreshed = await refreshGoogleAccessToken({
          uid,
          accountId: customerId,
          refreshToken: vaultRecord.tokenBundle.refreshToken,
          loginCustomerId: vaultRecord.loginCustomerId,
        });
        accessToken = refreshed.accessToken;
      }

      const effectiveLoginCustomerId = (
        input.loginCustomerId ||
        vaultRecord.loginCustomerId ||
        ''
      ).replace(/-/g, '');

      const headers: Record<string, string> = {
        Authorization: `Bearer ${accessToken}`,
        'developer-token': devToken,
        'Content-Type': 'application/json',
      };
      if (effectiveLoginCustomerId) {
        headers['login-customer-id'] = effectiveLoginCustomerId;
      }

      // 0. Resolve & validate ALL geographic targets via GeoTargetConstantService BEFORE creating campaign
      const resolvedCountries = await Promise.all(
        input.targetingCountries.map((countryInput) =>
          resolveGoogleGeoTargetConstant({
            countryInput,
            accessToken,
            devToken,
            loginCustomerId: effectiveLoginCustomerId || undefined,
          })
        )
      );
      const resolvedExcludedCountries = await Promise.all(
        input.excludedCountries.map((countryInput) =>
          resolveGoogleGeoTargetConstant({
            countryInput,
            accessToken,
            devToken,
            loginCustomerId: effectiveLoginCustomerId || undefined,
          })
        )
      );

      const positiveGeoMap = new Map<string, { resourceName: string; name: string; countryCode: string; targetType: string }>();
      for (const c of resolvedCountries) {
        positiveGeoMap.set(c.resourceName, {
          resourceName: c.resourceName,
          name: c.canonicalName,
          countryCode: c.countryCode,
          targetType: c.targetType,
        });
      }
      for (const g of input.geoTargets) {
        positiveGeoMap.set(g.resourceName, {
          resourceName: g.resourceName,
          name: g.name,
          countryCode: g.countryCode || '',
          targetType: g.targetType || 'Region/City',
        });
      }

      const negativeGeoMap = new Map<string, { resourceName: string; name: string; countryCode: string; targetType: string }>();
      for (const c of resolvedExcludedCountries) {
        negativeGeoMap.set(c.resourceName, {
          resourceName: c.resourceName,
          name: c.canonicalName,
          countryCode: c.countryCode,
          targetType: c.targetType,
        });
      }
      for (const g of input.excludedGeoTargets) {
        negativeGeoMap.set(g.resourceName, {
          resourceName: g.resourceName,
          name: g.name,
          countryCode: g.countryCode || '',
          targetType: g.targetType || 'Region/City',
        });
      }

      const positiveGeoResourceNames = Array.from(positiveGeoMap.keys());
      const negativeGeoResourceNames = Array.from(negativeGeoMap.keys());

      if (positiveGeoResourceNames.length === 0) {
        throw new Error('At least one targetable Google Ads geographic location is required.');
      }

      stepLogs.push({
        step: 'geo_target_lookup',
        status: 'ok',
        detail: `${Array.from(positiveGeoMap.values())
          .map((l) => `${l.name} (${l.resourceName})`)
          .join(', ')}`,
      });

      const apiBase = `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}/customers/${customerId}`;

      // 1. Create Campaign Budget (in connected account's actual currency micros)
      const budgetRes = await fetch(`${apiBase}/campaignBudgets:mutate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          operations: [
            {
              create: {
                name: `${input.campaignName} Budget ${Date.now()}`,
                amountMicros: String(Math.round(input.dailyBudget * 1_000_000)),
                deliveryMethod: 'STANDARD',
              },
            },
          ],
        }),
      });
      const budgetJson = (await budgetRes.json()) as {
        results?: Array<{ resourceName: string }>;
        error?: { message?: string };
      };
      if (!budgetRes.ok || !budgetJson.results?.[0]?.resourceName) {
        throw new Error(budgetJson.error?.message || 'Google Ads budget creation failed.');
      }
      const budgetResourceName = budgetJson.results[0].resourceName;
      stepLogs.push({
        step: 'campaign_budget',
        status: 'ok',
        resourceId: budgetResourceName,
        detail: `${input.dailyBudget} ${input.currency.toUpperCase()}/day`,
      });

      // 2. Create Search Campaign with explicit geoTargetTypeSetting (PRESENCE vs PRESENCE_OR_INTEREST)
      const campRes = await fetch(`${apiBase}/campaigns:mutate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          operations: [
            {
              create: {
                name: input.campaignName,
                advertisingChannelType: 'SEARCH',
                status: input.publishMode,
                manualCpc: {},
                campaignBudget: budgetResourceName,
                containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
                geoTargetTypeSetting: {
                  positiveGeoTargetType: input.positiveGeoTargetType,
                  negativeGeoTargetType: 'PRESENCE',
                },
                networkSettings: {
                  targetGoogleSearch: true,
                  targetSearchNetwork: true,
                  targetContentNetwork: false,
                },
              },
            },
          ],
        }),
      });
      const campJson = (await campRes.json()) as {
        results?: Array<{ resourceName: string }>;
        error?: { message?: string };
      };
      if (!campRes.ok || !campJson.results?.[0]?.resourceName) {
        throw new Error(campJson.error?.message || 'Google Ads Search campaign creation failed.');
      }
      const campaignResourceName = campJson.results[0].resourceName;
      stepLogs.push({
        step: 'search_campaign',
        status: 'ok',
        resourceId: campaignResourceName,
        detail: `geoTargetType=${input.positiveGeoTargetType}`,
      });

      // 3. Attach Positive & Excluded LocationInfo CampaignCriteria
      const geoOperations = buildGoogleGeoCriteriaOperations({
        campaignResourceName,
        positiveGeoResourceNames,
        negativeGeoResourceNames,
      });
      const geoCriteriaRes = await fetch(`${apiBase}/campaignCriteria:mutate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ operations: geoOperations }),
      });
      const geoCriteriaJson = (await geoCriteriaRes.json()) as {
        results?: Array<{ resourceName: string }>;
        error?: { message?: string };
      };
      if (!geoCriteriaRes.ok || !geoCriteriaJson.results?.length) {
        throw new Error(
          geoCriteriaJson.error?.message ||
            'Failed to attach geographic targeting criteria (CampaignCriterion) to Google Ads campaign.'
        );
      }

      // Retrieve & confirm persisted LOCATION criteria from Google Ads
      let retrievedGeoCriteria: Array<{
        resourceName: string;
        criterionId?: string;
        negative: boolean;
        geoTargetConstant: string;
      }> = geoCriteriaJson.results.map((r, idx) => ({
        resourceName: r.resourceName,
        negative: Boolean(geoOperations[idx]?.create.negative),
        geoTargetConstant: geoOperations[idx]?.create.location.geoTargetConstant || '',
      }));

      const verifyGeoRes = await fetch(`${apiBase}/googleAds:search`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          query: `SELECT campaign_criterion.resource_name, campaign_criterion.criterion_id, campaign_criterion.negative, campaign_criterion.location.geo_target_constant FROM campaign_criterion WHERE campaign_criterion.campaign = '${campaignResourceName}' AND campaign_criterion.type = 'LOCATION'`,
        }),
      });
      if (verifyGeoRes.ok) {
        const verifyGeoJson = (await verifyGeoRes.json()) as {
          results?: Array<{
            campaignCriterion?: {
              resourceName?: string;
              criterionId?: string;
              negative?: boolean;
              location?: { geoTargetConstant?: string };
            };
          }>;
        };
        const fetched = (verifyGeoJson.results || [])
          .map((row) => row.campaignCriterion)
          .filter((c): c is NonNullable<typeof c> => Boolean(c?.resourceName))
          .map((c) => ({
            resourceName: c.resourceName!,
            criterionId: c.criterionId,
            negative: Boolean(c.negative),
            geoTargetConstant: c.location?.geoTargetConstant || '',
          }));
        if (fetched.length > 0) {
          retrievedGeoCriteria = fetched;
        }
      }

      stepLogs.push({
        step: 'campaign_geo_targeting',
        status: 'ok',
        detail: `${retrievedGeoCriteria.filter((c) => !c.negative).length} included, ${
          retrievedGeoCriteria.filter((c) => c.negative).length
        } excluded`,
      });

      // 4. Create Ad Group
      const agRes = await fetch(`${apiBase}/adGroups:mutate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          operations: [
            {
              create: {
                name: input.adGroupName,
                campaign: campaignResourceName,
                status: input.publishMode,
                type: 'SEARCH_STANDARD',
              },
            },
          ],
        }),
      });
      const agJson = (await agRes.json()) as {
        results?: Array<{ resourceName: string }>;
        error?: { message?: string };
      };
      if (!agRes.ok || !agJson.results?.[0]?.resourceName) {
        throw new Error(agJson.error?.message || 'Google Ads Ad Group creation failed.');
      }
      const adGroupResourceName = agJson.results[0].resourceName;
      stepLogs.push({ step: 'ad_group', status: 'ok', resourceId: adGroupResourceName });

      // 5. Add Positive Keywords (strictly validated)
      const kwRes = await fetch(`${apiBase}/adGroupCriteria:mutate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          operations: input.keywords.map((kw) => ({
            create: {
              adGroup: adGroupResourceName,
              status: 'ENABLED',
              keyword: {
                text: kw.text,
                matchType: kw.matchType,
              },
            },
          })),
        }),
      });
      const kwJson = (await kwRes.json()) as {
        results?: Array<{ resourceName: string }>;
        error?: { message?: string };
      };
      if (!kwRes.ok || !kwJson.results?.length) {
        throw new Error(kwJson.error?.message || 'Google Ads keywords creation failed.');
      }
      stepLogs.push({
        step: 'positive_keywords',
        status: 'ok',
        detail: `${kwJson.results.length} keywords added`,
      });

      // 6. Add Negative Keywords (when provided)
      let negativeCount = 0;
      const cleanNegatives = input.negativeKeywords.map((n) => n.trim()).filter(Boolean);
      if (cleanNegatives.length > 0) {
        const negRes = await fetch(`${apiBase}/adGroupCriteria:mutate`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            operations: cleanNegatives.map((text) => ({
              create: {
                adGroup: adGroupResourceName,
                negative: true,
                keyword: {
                  text: text.slice(0, 80),
                  matchType: 'PHRASE',
                },
              },
            })),
          }),
        });
        const negJson = (await negRes.json()) as {
          results?: Array<{ resourceName: string }>;
          error?: { message?: string };
        };
        if (!negRes.ok || !negJson.results?.length) {
          throw new Error(negJson.error?.message || 'Google Ads negative keywords creation failed.');
        }
        negativeCount = negJson.results.length;
        stepLogs.push({
          step: 'negative_keywords',
          status: 'ok',
          detail: `${negativeCount} negative keywords added`,
        });
      }

      // 7. Create Responsive Search Ad (strictly validated)
      const rsaRes = await fetch(`${apiBase}/adGroupAds:mutate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          operations: [
            {
              create: {
                adGroup: adGroupResourceName,
                status: input.publishMode,
                ad: {
                  finalUrls: [input.website],
                  responsiveSearchAd: {
                    headlines: input.headlines.map((text) => ({ text })),
                    descriptions: input.descriptions.map((text) => ({ text })),
                  },
                },
              },
            },
          ],
        }),
      });
      const rsaJson = (await rsaRes.json()) as {
        results?: Array<{ resourceName: string }>;
        error?: { message?: string };
      };
      if (!rsaRes.ok || !rsaJson.results?.[0]?.resourceName) {
        throw new Error(rsaJson.error?.message || 'Google Ads Responsive Search Ad creation failed.');
      }
      const adResourceName = rsaJson.results[0].resourceName;
      stepLogs.push({ step: 'responsive_search_ad', status: 'ok', resourceId: adResourceName });

      res.json({
        success: true,
        platform: 'google',
        apiVersion: GOOGLE_ADS_API_VERSION,
        campaignId: campaignResourceName,
        budgetId: budgetResourceName,
        adGroupId: adGroupResourceName,
        adId: adResourceName,
        geoCriteria: retrievedGeoCriteria,
        geoCriteriaIds: retrievedGeoCriteria.map((c) => c.resourceName),
        resolvedLocations: Array.from(positiveGeoMap.values()),
        excludedLocations: Array.from(negativeGeoMap.values()),
        positiveGeoTargetType: input.positiveGeoTargetType,
        keywordCount: kwJson.results.length,
        negativeKeywordCount: negativeCount,
        currency: input.currency.toUpperCase(),
        status: input.publishMode,
        stepLogs,
      });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to publish to Google Ads.',
        stepLogs,
      });
    }
  });
}
