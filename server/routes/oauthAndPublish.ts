import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import {
  decryptSecret,
  encryptSecret,
  signOAuthState,
  verifyOAuthState,
} from '../lib/crypto.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';

function getAppBaseUrl(): string {
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && appUrl !== 'MY_APP_URL') {
    return appUrl.replace(/\/+$/, '');
  }
  return 'http://localhost:3000';
}

function renderPopupResultHtml(payload: Record<string, unknown>): string {
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>AdPilot AI OAuth</title></head>
  <body style="font-family: system-ui, sans-serif; padding: 24px; color: #18181b;">
    <p>Completing ad account connection...</p>
    <script>
      (function() {
        var data = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(data, '*');
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
  </body>
</html>`;
}

const publishMetaSchema = z.object({
  adAccountId: z.string().min(1).max(128),
  encryptedToken: z.string().min(1).max(4096),
  campaignName: z.string().min(1).max(140),
  objective: z.enum(['Leads', 'Sales', 'Website Traffic']),
  dailyBudgetUsd: z.number().min(5).max(500000),
  publishMode: z.enum(['PAUSED', 'ACTIVE']).default('PAUSED'),
  website: z.string().url(),
  adSetName: z.string().min(1).max(140),
  headline: z.string().min(1).max(200),
  primaryText: z.string().min(1).max(2000),
  description: z.string().max(400).optional(),
  cta: z.string().min(1).max(60),
});

const publishGoogleSchema = z.object({
  customerId: z.string().min(1).max(128),
  encryptedToken: z.string().min(1).max(4096),
  campaignName: z.string().min(1).max(140),
  dailyBudgetUsd: z.number().min(5).max(500000),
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
    .max(30),
  headlines: z.array(z.string().min(1).max(30)).min(3).max(15),
  descriptions: z.array(z.string().min(1).max(90)).min(2).max(4),
});

export function registerOAuthAndPublishRoutes(app: Express): void {
  // Meta Ads OAuth URL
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

    const state = signOAuthState({
      uid: req.user!.uid,
      provider: 'meta',
      ts: Date.now(),
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callbackUrl,
      response_type: 'code',
      scope: 'ads_management,ads_read,business_management',
      state,
    });

    res.json({
      configured: true,
      url: `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`,
      callbackUrl,
    });
  });

  // Meta Ads OAuth Callback
  const metaCallback = async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const stateStr = typeof req.query.state === 'string' ? req.query.state : '';
    const errDesc =
      typeof req.query.error_description === 'string' ? req.query.error_description : '';

    if (errDesc || !code || !stateStr) {
      res
        .status(400)
        .send(
          renderPopupResultHtml({
            type: 'OAUTH_AUTH_ERROR',
            provider: 'meta',
            error: errDesc || 'Authorization was cancelled or missing code.',
          })
        );
      return;
    }

    try {
      const state = verifyOAuthState<{ uid: string; provider: string; ts: number }>(stateStr);
      if (state.provider !== 'meta' || Date.now() - state.ts > 10 * 60 * 1000) {
        throw new Error('Expired OAuth state.');
      }

      const clientId = process.env.META_APP_ID!.trim();
      const clientSecret = process.env.META_APP_SECRET!.trim();
      const callbackUrl = `${getAppBaseUrl()}/auth/meta/callback`;

      const tokenUrl = new URL('https://graph.facebook.com/v21.0/oauth/access_token');
      tokenUrl.searchParams.set('client_id', clientId);
      tokenUrl.searchParams.set('client_secret', clientSecret);
      tokenUrl.searchParams.set('redirect_uri', callbackUrl);
      tokenUrl.searchParams.set('code', code);

      const tokenRes = await fetch(tokenUrl.toString());
      const tokenJson = (await tokenRes.json()) as {
        access_token?: string;
        error?: { message?: string };
      };
      if (!tokenRes.ok || !tokenJson.access_token) {
        throw new Error(tokenJson.error?.message || 'Failed to exchange Meta OAuth code.');
      }

      const adAccountsRes = await fetch(
        `https://graph.facebook.com/v21.0/me/adaccounts?fields=id,name,currency,account_status&access_token=${encodeURIComponent(
          tokenJson.access_token
        )}`
      );
      const adAccountsJson = (await adAccountsRes.json()) as {
        data?: Array<{ id: string; name: string; currency?: string }>;
        error?: { message?: string };
      };
      if (!adAccountsRes.ok) {
        throw new Error(adAccountsJson.error?.message || 'Failed to fetch Meta ad accounts.');
      }

      const encryptedToken = encryptSecret(tokenJson.access_token);
      const accounts = (adAccountsJson.data || []).map((acc) => ({
        accountId: acc.id,
        accountName: acc.name || acc.id,
        currency: acc.currency || 'USD',
        encryptedToken,
      }));

      res.send(
        renderPopupResultHtml({
          type: 'OAUTH_AUTH_SUCCESS',
          provider: 'meta',
          uid: state.uid,
          accounts,
        })
      );
    } catch (error) {
      res.status(400).send(
        renderPopupResultHtml({
          type: 'OAUTH_AUTH_ERROR',
          provider: 'meta',
          error: error instanceof Error ? error.message : 'Meta OAuth failed.',
        })
      );
    }
  };
  app.get(['/auth/meta/callback', '/auth/meta/callback/'], metaCallback);

  // Google Ads OAuth URL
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

    const state = signOAuthState({
      uid: req.user!.uid,
      provider: 'google',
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

  // Google Ads OAuth Callback
  const googleCallback = async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const stateStr = typeof req.query.state === 'string' ? req.query.state : '';
    const errParam = typeof req.query.error === 'string' ? req.query.error : '';

    if (errParam || !code || !stateStr) {
      res.status(400).send(
        renderPopupResultHtml({
          type: 'OAUTH_AUTH_ERROR',
          provider: 'google',
          error: errParam || 'Google Ads authorization was cancelled.',
        })
      );
      return;
    }

    try {
      const state = verifyOAuthState<{ uid: string; provider: string; ts: number }>(stateStr);
      if (state.provider !== 'google' || Date.now() - state.ts > 10 * 60 * 1000) {
        throw new Error('Expired OAuth state.');
      }

      const clientId = process.env.GOOGLE_ADS_CLIENT_ID!.trim();
      const clientSecret = process.env.GOOGLE_ADS_CLIENT_SECRET!.trim();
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
        error_description?: string;
      };
      if (!tokenRes.ok || !tokenJson.access_token) {
        throw new Error(tokenJson.error_description || 'Failed to exchange Google OAuth code.');
      }

      const encryptedToken = encryptSecret(
        JSON.stringify({
          accessToken: tokenJson.access_token,
          refreshToken: tokenJson.refresh_token || '',
        })
      );

      let accounts: Array<{
        accountId: string;
        accountName: string;
        currency: string;
        encryptedToken: string;
      }> = [];

      if (devToken) {
        const listRes = await fetch(
          'https://googleads.googleapis.com/v18/customers:listAccessibleCustomers',
          {
            headers: {
              Authorization: `Bearer ${tokenJson.access_token}`,
              'developer-token': devToken,
            },
          }
        );
        if (listRes.ok) {
          const listJson = (await listRes.json()) as { resourceNames?: string[] };
          accounts = (listJson.resourceNames || []).map((rn) => {
            const id = rn.replace('customers/', '');
            return {
              accountId: id,
              accountName: `Google Ads ${id}`,
              currency: 'USD',
              encryptedToken,
            };
          });
        }
      }

      res.send(
        renderPopupResultHtml({
          type: 'OAUTH_AUTH_SUCCESS',
          provider: 'google',
          uid: state.uid,
          accounts,
        })
      );
    } catch (error) {
      res.status(400).send(
        renderPopupResultHtml({
          type: 'OAUTH_AUTH_ERROR',
          provider: 'google',
          error: error instanceof Error ? error.message : 'Google Ads OAuth failed.',
        })
      );
    }
  };
  app.get(['/auth/google/callback', '/auth/google/callback/'], googleCallback);

  // Publish Campaign to Meta Marketing API v21.0
  app.post('/api/publish/meta', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = publishMetaSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Meta publish payload.', details: parsed.error.flatten() });
      return;
    }

    const input = parsed.data;
    try {
      const accessToken = decryptSecret(input.encryptedToken);
      const actId = input.adAccountId.startsWith('act_')
        ? input.adAccountId
        : `act_${input.adAccountId}`;

      const metaObjectiveMap: Record<string, string> = {
        Leads: 'OUTCOME_LEADS',
        Sales: 'OUTCOME_SALES',
        'Website Traffic': 'OUTCOME_TRAFFIC',
      };

      // 1. Create Meta Campaign
      const campaignRes = await fetch(`https://graph.facebook.com/v21.0/${actId}/campaigns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: input.campaignName,
          objective: metaObjectiveMap[input.objective] || 'OUTCOME_TRAFFIC',
          status: input.publishMode,
          special_ad_categories: [],
          access_token: accessToken,
        }),
      });
      const campaignJson = (await campaignRes.json()) as {
        id?: string;
        error?: { message?: string };
      };
      if (!campaignRes.ok || !campaignJson.id) {
        throw new Error(campaignJson.error?.message || 'Meta Campaign creation failed.');
      }

      // 2. Create Meta Ad Set
      const dailyBudgetCents = Math.max(100, Math.round(input.dailyBudgetUsd * 100));
      const adSetRes = await fetch(`https://graph.facebook.com/v21.0/${actId}/adsets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: input.adSetName,
          campaign_id: campaignJson.id,
          daily_budget: dailyBudgetCents,
          billing_event: 'IMPRESSIONS',
          optimization_goal: input.objective === 'Website Traffic' ? 'LINK_CLICKS' : 'OFFSITE_CONVERSIONS',
          targeting: { geo_locations: { countries: ['US'] } },
          status: input.publishMode,
          access_token: accessToken,
        }),
      });
      const adSetJson = (await adSetRes.json()) as {
        id?: string;
        error?: { message?: string };
      };
      if (!adSetRes.ok || !adSetJson.id) {
        throw new Error(adSetJson.error?.message || 'Meta Ad Set creation failed.');
      }

      res.json({
        success: true,
        platform: 'meta',
        campaignId: campaignJson.id,
        adSetId: adSetJson.id,
        status: input.publishMode,
      });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to publish to Meta Ads.',
      });
    }
  });

  // Publish Campaign to Google Ads API v18
  app.post('/api/publish/google', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = publishGoogleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Google Ads publish payload.', details: parsed.error.flatten() });
      return;
    }

    const devToken = process.env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim();
    if (!devToken) {
      res.status(503).json({
        error: 'GOOGLE_ADS_DEVELOPER_TOKEN is not configured in server environment variables.',
      });
      return;
    }

    const input = parsed.data;
    try {
      const tokenBundle = JSON.parse(decryptSecret(input.encryptedToken)) as {
        accessToken: string;
        refreshToken?: string;
      };
      const customerId = input.customerId.replace(/-/g, '');
      const headers = {
        Authorization: `Bearer ${tokenBundle.accessToken}`,
        'developer-token': devToken,
        'Content-Type': 'application/json',
      };

      // 1. Create Campaign Budget
      const budgetRes = await fetch(
        `https://googleads.googleapis.com/v18/customers/${customerId}/campaignBudgets:mutate`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            operations: [
              {
                create: {
                  name: `${input.campaignName} Budget ${Date.now()}`,
                  amountMicros: String(Math.round(input.dailyBudgetUsd * 1_000_000)),
                  deliveryMethod: 'STANDARD',
                },
              },
            ],
          }),
        }
      );
      const budgetJson = (await budgetRes.json()) as {
        results?: Array<{ resourceName: string }>;
        error?: { message?: string };
      };
      if (!budgetRes.ok || !budgetJson.results?.[0]?.resourceName) {
        throw new Error(budgetJson.error?.message || 'Google Ads budget creation failed.');
      }

      // 2. Create Search Campaign
      const campRes = await fetch(
        `https://googleads.googleapis.com/v18/customers/${customerId}/campaigns:mutate`,
        {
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
                  campaignBudget: budgetJson.results[0].resourceName,
                },
              },
            ],
          }),
        }
      );
      const campJson = (await campRes.json()) as {
        results?: Array<{ resourceName: string }>;
        error?: { message?: string };
      };
      if (!campRes.ok || !campJson.results?.[0]?.resourceName) {
        throw new Error(campJson.error?.message || 'Google Ads campaign creation failed.');
      }

      // 3. Create Ad Group
      const agRes = await fetch(
        `https://googleads.googleapis.com/v18/customers/${customerId}/adGroups:mutate`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            operations: [
              {
                create: {
                  name: input.adGroupName,
                  campaign: campJson.results[0].resourceName,
                  status: input.publishMode,
                  type: 'SEARCH_STANDARD',
                },
              },
            ],
          }),
        }
      );
      const agJson = (await agRes.json()) as {
        results?: Array<{ resourceName: string }>;
        error?: { message?: string };
      };
      if (!agRes.ok || !agJson.results?.[0]?.resourceName) {
        throw new Error(agJson.error?.message || 'Google Ads Ad Group creation failed.');
      }

      // 4. Add Keywords
      await fetch(
        `https://googleads.googleapis.com/v18/customers/${customerId}/adGroupCriteria:mutate`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            operations: input.keywords.map((kw) => ({
              create: {
                adGroup: agJson.results![0].resourceName,
                status: 'ENABLED',
                keyword: {
                  text: kw.text,
                  matchType: kw.matchType,
                },
              },
            })),
          }),
        }
      );

      // 5. Create Responsive Search Ad
      await fetch(
        `https://googleads.googleapis.com/v18/customers/${customerId}/adGroupAds:mutate`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            operations: [
              {
                create: {
                  adGroup: agJson.results[0].resourceName,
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
        }
      );

      res.json({
        success: true,
        platform: 'google',
        campaignId: campJson.results[0].resourceName,
        adGroupId: agJson.results[0].resourceName,
        status: input.publishMode,
      });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to publish to Google Ads.',
      });
    }
  });
}
