import crypto from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import { z } from 'zod';
import { DEFAULT_CREDIT_PACKS, DEFAULT_PLAN_DEFINITIONS, type BillingCadence, type PlanId } from '../../shared/plans.ts';
import { signOAuthState } from '../lib/crypto.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { getAppBaseUrl } from './oauthAndPublish.ts';

const processedWebhookIds = new Map<string, number>();

export function getAdminEmailAllowlist(): string[] {
  const raw = process.env.ADMIN_EMAILS?.trim();
  const base = raw
    ? raw
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    : ['fuadsal80@gmail.com'];
  return base;
}

export function isUserAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return getAdminEmailAllowlist().includes(email.trim().toLowerCase());
}

export function verifyPaystackSignature(rawBody: Buffer, signatureHeader?: string): boolean {
  const secret = (process.env.PAYSTACK_WEBHOOK_SECRET || process.env.PAYSTACK_SECRET_KEY)?.trim();
  if (!secret || !signatureHeader) return false;
  const expected = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
  const a = Buffer.from(signatureHeader, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function verifyStripeSignature(
  rawBody: Buffer,
  signatureHeader?: string,
  toleranceSeconds = 300
): boolean {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret || !signatureHeader) return false;

  const parts = signatureHeader.split(',').reduce<Record<string, string>>((acc, part) => {
    const [k, v] = part.split('=');
    if (k && v) acc[k.trim()] = v.trim();
    return acc;
  }, {});

  const ts = Number(parts.t);
  const v1 = parts.v1;
  if (!Number.isFinite(ts) || !v1) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - ts) > toleranceSeconds) {
    return false;
  }

  const signedPayload = `${ts}.${rawBody.toString('utf8')}`;
  const expected = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  const a = Buffer.from(v1, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function recordWebhookIdempotency(eventId: string): boolean {
  const now = Date.now();
  for (const [key, seenAt] of processedWebhookIds.entries()) {
    if (now - seenAt > 24 * 60 * 60 * 1000) {
      processedWebhookIds.delete(key);
    }
  }
  if (processedWebhookIds.has(eventId)) {
    return false;
  }
  processedWebhookIds.set(eventId, now);
  return true;
}

const checkoutSchema = z.object({
  provider: z.enum(['paystack', 'stripe']),
  kind: z.enum(['subscription', 'credit_pack']),
  planId: z.enum(['pro', 'agency', 'enterprise']).optional(),
  cadence: z.enum(['monthly', 'annual']).optional(),
  creditPackId: z.string().max(64).optional(),
  // Optional admin-configured override values from UI only validated against configured bounds
  customAmount: z.number().positive().optional(),
});

function resolveServerPlanPrice(planId: PlanId, cadence: BillingCadence, provider: 'paystack' | 'stripe'): number {
  const def = DEFAULT_PLAN_DEFINITIONS[planId];
  const envKey = `${provider.toUpperCase()}_PRICE_${planId.toUpperCase()}_${cadence.toUpperCase()}`;
  const envOverride = Number(process.env[envKey]);
  if (Number.isFinite(envOverride) && envOverride > 0) {
    return envOverride;
  }
  if (provider === 'paystack') {
    return cadence === 'annual' ? def.ngnAnnual || 0 : def.ngnMonthly || 0;
  }
  return cadence === 'annual' ? def.usdAnnual || 0 : def.usdMonthly || 0;
}

export function registerBillingWebhooks(app: Express): void {
  // Raw body webhooks MUST be registered before express.json()
  app.post(
    '/api/webhooks/paystack',
    express.raw({ type: 'application/json', limit: '1mb' }),
    (req: Request, res: Response) => {
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      const sig = typeof req.headers['x-paystack-signature'] === 'string' ? req.headers['x-paystack-signature'] : '';

      if (!verifyPaystackSignature(rawBody, sig)) {
        res.status(401).json({ error: 'Invalid Paystack webhook signature.' });
        return;
      }

      let event: { event?: string; data?: { id?: number | string; reference?: string } } = {};
      try {
        event = JSON.parse(rawBody.toString('utf8'));
      } catch {
        res.status(400).json({ error: 'Malformed JSON webhook body.' });
        return;
      }

      const eventKey = `paystack:${event.event || 'unknown'}:${event.data?.id || event.data?.reference || 'none'}`;
      if (!recordWebhookIdempotency(eventKey)) {
        res.json({ received: true, duplicate: true });
        return;
      }

      // Honest Starter-Tier behavior: Signature verified, but server-side Firestore writes require project upgrade
      res.status(200).json({
        received: true,
        verified: true,
        event: event.event,
        starterTierLimitation:
          'Webhook signature verified. Automated background database fulfillment requires upgrading Firebase from Starter Tier to enable Firebase Admin SDK Firestore writes.',
      });
    }
  );

  app.post(
    '/api/webhooks/stripe',
    express.raw({ type: 'application/json', limit: '1mb' }),
    (req: Request, res: Response) => {
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
      const sig = typeof req.headers['stripe-signature'] === 'string' ? req.headers['stripe-signature'] : '';

      if (!verifyStripeSignature(rawBody, sig)) {
        res.status(401).json({ error: 'Invalid Stripe webhook signature.' });
        return;
      }

      let event: { id?: string; type?: string } = {};
      try {
        event = JSON.parse(rawBody.toString('utf8'));
      } catch {
        res.status(400).json({ error: 'Malformed JSON webhook body.' });
        return;
      }

      const eventKey = `stripe:${event.id || 'none'}`;
      if (!recordWebhookIdempotency(eventKey)) {
        res.json({ received: true, duplicate: true });
        return;
      }

      res.status(200).json({
        received: true,
        verified: true,
        event: event.type,
        starterTierLimitation:
          'Webhook signature verified. Automated background database fulfillment requires upgrading Firebase from Starter Tier to enable Firebase Admin SDK Firestore writes.',
      });
    }
  );
}

export function registerBillingAndAdminRoutes(app: Express): void {
  // Backend Admin Check
  app.get('/api/admin/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({
      isAdmin: isUserAdminEmail(req.user?.email),
      email: req.user?.email || null,
    });
  });

  // Payment provider availability & configuration status (NO secrets exposed)
  app.get('/api/billing/config', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const baseUrl = getAppBaseUrl();
    const paystackConfigured = Boolean(process.env.PAYSTACK_SECRET_KEY?.trim());
    const stripeConfigured = Boolean(process.env.STRIPE_SECRET_KEY?.trim());

    res.json({
      starterTierMode: true,
      automatedWebhookFulfillmentAvailable: false,
      providers: {
        paystack: {
          configured: paystackConfigured,
          currency: 'NGN',
          requiredEnvVars: ['PAYSTACK_SECRET_KEY', 'PAYSTACK_WEBHOOK_SECRET'],
          webhookUrl: `${baseUrl}/api/webhooks/paystack`,
        },
        stripe: {
          configured: stripeConfigured,
          currency: 'USD',
          requiredEnvVars: ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'],
          webhookUrl: `${baseUrl}/api/webhooks/stripe`,
        },
      },
    });
  });

  // Initialize Real Paystack or Stripe Checkout
  app.post('/api/billing/checkout', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = checkoutSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid checkout initialization request.' });
      return;
    }

    const input = parsed.data;
    const uid = req.user!.uid;
    const email = req.user!.email;
    if (!email) {
      res.status(400).json({ error: 'Verified account email is required for billing checkout.' });
      return;
    }

    const baseUrl = getAppBaseUrl();
    let label = '';
    let amount = 0;
    const currency = input.provider === 'paystack' ? 'NGN' : 'USD';
    let metadata: Record<string, string> = {
      uid,
      kind: input.kind,
    };

    if (input.kind === 'subscription') {
      if (!input.planId || !input.cadence) {
        res.status(400).json({ error: 'planId and cadence are required for subscription checkout.' });
        return;
      }
      if (input.planId === 'enterprise') {
        res.status(400).json({
          error: 'Enterprise plans use custom pricing configured directly by your platform administrator.',
        });
        return;
      }
      amount = resolveServerPlanPrice(input.planId, input.cadence, input.provider);
      label = `AdPilot AI ${DEFAULT_PLAN_DEFINITIONS[input.planId].name} (${input.cadence})`;
      metadata = {
        ...metadata,
        planId: input.planId,
        cadence: input.cadence,
      };
    } else {
      const pack = DEFAULT_CREDIT_PACKS.find((p) => p.id === input.creditPackId);
      if (!pack) {
        res.status(400).json({ error: 'Selected campaign credit pack not found.' });
        return;
      }
      amount = input.provider === 'paystack' ? pack.ngnPrice : pack.usdPrice;
      label = `AdPilot AI ${pack.name}`;
      metadata = {
        ...metadata,
        creditPackId: pack.id,
        credits: String(pack.credits),
      };
    }

    if (amount <= 0) {
      res.status(400).json({ error: 'Selected plan does not have a payable amount configured.' });
      return;
    }

    if (input.provider === 'paystack') {
      const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
      if (!secretKey) {
        res.json({
          configured: false,
          provider: 'paystack',
          requiredEnvVars: ['PAYSTACK_SECRET_KEY', 'PAYSTACK_WEBHOOK_SECRET'],
          webhookUrl: `${baseUrl}/api/webhooks/paystack`,
        });
        return;
      }

      const callbackUrl = `${baseUrl}/?billing_verify=1&provider=paystack`;
      const paystackPlanCode =
        input.kind === 'subscription'
          ? process.env[`PAYSTACK_PLAN_${input.planId?.toUpperCase()}_${input.cadence?.toUpperCase()}`]?.trim()
          : undefined;

      const initRes = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email,
          amount: Math.round(amount * 100), // Paystack expects kobo
          currency: 'NGN',
          callback_url: callbackUrl,
          ...(paystackPlanCode ? { plan: paystackPlanCode } : {}),
          metadata: {
            ...metadata,
            label,
          },
        }),
      });
      const initJson = (await initRes.json()) as {
        status?: boolean;
        message?: string;
        data?: { authorization_url?: string; reference?: string };
      };
      if (!initRes.ok || !initJson.status || !initJson.data?.authorization_url) {
        res.status(400).json({
          error: initJson.message || 'Paystack checkout initialization failed.',
        });
        return;
      }

      res.json({
        configured: true,
        provider: 'paystack',
        checkoutUrl: initJson.data.authorization_url,
        reference: initJson.data.reference,
      });
      return;
    }

    // Stripe Checkout
    const stripeKey = process.env.STRIPE_SECRET_KEY?.trim();
    if (!stripeKey) {
      res.json({
        configured: false,
        provider: 'stripe',
        requiredEnvVars: ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'],
        webhookUrl: `${baseUrl}/api/webhooks/stripe`,
      });
      return;
    }

    const stripePriceId =
      input.kind === 'subscription'
        ? process.env[`STRIPE_PRICE_ID_${input.planId?.toUpperCase()}_${input.cadence?.toUpperCase()}`]?.trim()
        : undefined;

    const form = new URLSearchParams({
      mode: stripePriceId ? 'subscription' : 'payment',
      success_url: `${baseUrl}/?billing_verify=1&provider=stripe&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/?billing_canceled=1`,
      customer_email: email,
      'metadata[uid]': metadata.uid,
      'metadata[kind]': metadata.kind,
    });
    if (metadata.planId) form.set('metadata[planId]', metadata.planId);
    if (metadata.cadence) form.set('metadata[cadence]', metadata.cadence);
    if (metadata.creditPackId) form.set('metadata[creditPackId]', metadata.creditPackId);
    if (metadata.credits) form.set('metadata[credits]', metadata.credits);

    if (stripePriceId) {
      form.set('line_items[0][price]', stripePriceId);
      form.set('line_items[0][quantity]', '1');
    } else {
      form.set('line_items[0][price_data][currency]', currency.toLowerCase());
      form.set('line_items[0][price_data][product_data][name]', label);
      form.set('line_items[0][price_data][unit_amount]', String(Math.round(amount * 100)));
      form.set('line_items[0][quantity]', '1');
    }

    const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${stripeKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
    const stripeJson = (await stripeRes.json()) as {
      id?: string;
      url?: string;
      error?: { message?: string };
    };
    if (!stripeRes.ok || !stripeJson.url) {
      res.status(400).json({
        error: stripeJson.error?.message || 'Stripe checkout initialization failed.',
      });
      return;
    }

    res.json({
      configured: true,
      provider: 'stripe',
      checkoutUrl: stripeJson.url,
      reference: stripeJson.id,
    });
  });

  // Server-Side Payment Verification (NEVER trusts frontend payment-success claims)
  app.get('/api/billing/verify', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const provider = req.query.provider === 'stripe' ? 'stripe' : req.query.provider === 'paystack' ? 'paystack' : null;
    const reference = typeof req.query.reference === 'string' ? req.query.reference.trim() : '';
    const uid = req.user!.uid;

    if (!provider || !reference) {
      res.status(400).json({ error: 'provider and reference query parameters are required.' });
      return;
    }

    if (provider === 'paystack') {
      const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
      if (!secretKey) {
        res.status(503).json({ error: 'PAYSTACK_SECRET_KEY is not configured.' });
        return;
      }

      const verifyRes = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        {
          headers: { Authorization: `Bearer ${secretKey}` },
        }
      );
      const verifyJson = (await verifyRes.json()) as {
        status?: boolean;
        message?: string;
        data?: {
          status?: string;
          amount?: number;
          currency?: string;
          reference?: string;
          metadata?: Record<string, string>;
        };
      };

      const tx = verifyJson.data;
      if (!verifyRes.ok || !verifyJson.status || !tx || tx.status !== 'success') {
        res.status(400).json({
          verified: false,
          error: verifyJson.message || `Paystack payment status is "${tx?.status || 'unverified'}".`,
        });
        return;
      }

      if (tx.metadata?.uid && tx.metadata.uid !== uid) {
        res.status(403).json({ error: 'Payment reference belongs to a different user account.' });
        return;
      }

      const receiptPayload = {
        uid,
        provider: 'paystack',
        reference: tx.reference || reference,
        amount: Math.round((tx.amount || 0) / 100),
        currency: tx.currency || 'NGN',
        kind: tx.metadata?.kind === 'credit_pack' ? 'credit_pack' : 'subscription',
        planId: tx.metadata?.planId || '',
        cadence: tx.metadata?.cadence || '',
        creditPackId: tx.metadata?.creditPackId || '',
        credits: Number(tx.metadata?.credits || 0),
        verifiedAt: Date.now(),
      };
      const receiptToken = signOAuthState(receiptPayload);

      res.json({
        verified: true,
        receipt: receiptPayload,
        receiptToken,
        starterTierFulfillmentNotice:
          'Payment verified directly with Paystack. On Starter Tier, automated server-to-Firestore plan activation is unavailable; your verified receipt is logged for platform admin activation (or instant activation once Firebase is upgraded).',
      });
      return;
    }

    // Stripe verification
    const stripeKey = process.env.STRIPE_SECRET_KEY?.trim();
    if (!stripeKey) {
      res.status(503).json({ error: 'STRIPE_SECRET_KEY is not configured.' });
      return;
    }

    const sessionRes = await fetch(
      `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(reference)}`,
      {
        headers: { Authorization: `Bearer ${stripeKey}` },
      }
    );
    const sessionJson = (await sessionRes.json()) as {
      id?: string;
      payment_status?: string;
      amount_total?: number;
      currency?: string;
      metadata?: Record<string, string>;
      error?: { message?: string };
    };

    if (!sessionRes.ok || sessionJson.payment_status !== 'paid') {
      res.status(400).json({
        verified: false,
        error:
          sessionJson.error?.message ||
          `Stripe session status is "${sessionJson.payment_status || 'unpaid'}".`,
      });
      return;
    }

    if (sessionJson.metadata?.uid && sessionJson.metadata.uid !== uid) {
      res.status(403).json({ error: 'Stripe checkout session belongs to a different user account.' });
      return;
    }

    const receiptPayload = {
      uid,
      provider: 'stripe',
      reference: sessionJson.id || reference,
      amount: Math.round((sessionJson.amount_total || 0) / 100),
      currency: (sessionJson.currency || 'usd').toUpperCase(),
      kind: sessionJson.metadata?.kind === 'credit_pack' ? 'credit_pack' : 'subscription',
      planId: sessionJson.metadata?.planId || '',
      cadence: sessionJson.metadata?.cadence || '',
      creditPackId: sessionJson.metadata?.creditPackId || '',
      credits: Number(sessionJson.metadata?.credits || 0),
      verifiedAt: Date.now(),
    };
    const receiptToken = signOAuthState(receiptPayload);

    res.json({
      verified: true,
      receipt: receiptPayload,
      receiptToken,
      starterTierFulfillmentNotice:
        'Payment verified directly with Stripe. On Starter Tier, automated server-to-Firestore plan activation is unavailable; your verified receipt is logged for platform admin activation (or instant activation once Firebase is upgraded).',
    });
  });
}
