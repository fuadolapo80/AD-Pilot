import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { issueCampaignRunToken, validateCampaignRunToken } from './server/lib/aiPipelineGuard.ts';
import {
  createRateLimiter,
  requireAuth,
  type AuthenticatedRequest,
} from './server/middleware/auth.ts';
import {
  registerBillingAndAdminRoutes,
  registerBillingWebhooks,
} from './server/routes/billingAndAdmin.ts';
import { registerOAuthAndPublishRoutes } from './server/routes/oauthAndPublish.ts';
import { analyzeBusinessFromUrl } from './server/services/businessAnalyzer.ts';
import { generateCampaignStrategy } from './server/services/campaignStrategist.ts';
import { generateAdCopyAndCreatives } from './server/services/copyGenerator.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const analyzeSchema = z.object({
  website: z.string().min(4).max(500),
  businessName: z.string().max(140).optional(),
  industry: z.string().max(100).optional(),
  country: z.string().max(100).optional(),
  runToken: z.string().max(512).optional(),
});

const strategySchema = z.object({
  businessAnalysis: z.object({
    businessSummary: z.string(),
    services: z.array(z.string()),
    products: z.array(z.string()),
    offers: z.array(z.string()),
    benefits: z.array(z.string()),
    usp: z.string(),
    industry: z.string(),
    location: z.string(),
    targetCustomer: z.string(),
    brandTone: z.string(),
  }),
  website: z.string().min(4).max(500),
  clientName: z.string().min(1).max(140),
  objective: z.enum(['Leads', 'Sales', 'Website Traffic']),
  budget: z.number().min(1).max(100000000),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, 'Valid 3-letter currency code is required.')
    .refine((c) => c.toUpperCase() !== 'UNKNOWN', 'Account currency cannot be UNKNOWN.'),
  country: z.string().min(1).max(100),
  targetCountries: z.array(z.string().min(2).max(100)).max(25).optional(),
  runToken: z.string().max(512).optional(),
});

const copySchema = z.object({
  businessAnalysis: strategySchema.shape.businessAnalysis,
  strategy: z.any(),
  clientName: z.string().min(1).max(140),
  objective: z.enum(['Leads', 'Sales', 'Website Traffic']),
  runToken: z.string().max(512).optional(),
});

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Payment webhooks require unparsed raw body for HMAC verification
  registerBillingWebhooks(app);

  app.use(express.json({ limit: '10mb' }));

  const apiLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 120,
  });

  const aiLimiter = createRateLimiter({
    windowMs: 5 * 60_000,
    maxRequests: 25,
    keyFn: (req) => req.user?.uid || req.ip || 'anon',
  });

  app.use('/api', apiLimiter);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'adpilot-ai' });
  });

  app.post('/api/ai/start-campaign-run', requireAuth, aiLimiter, (req: AuthenticatedRequest, res) => {
    const run = issueCampaignRunToken(req.user!.uid);
    res.json(run);
  });

  // AI Module 1: Business Analyzer
  app.post(
    '/api/ai/analyze-business',
    requireAuth,
    aiLimiter,
    async (req: AuthenticatedRequest, res) => {
      const parsed = analyzeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid business analysis request.' });
        return;
      }
      const runCheck = validateCampaignRunToken(parsed.data.runToken, req.user!.uid, 'analyze');
      if (!runCheck.valid) {
        res.status(403).json({ error: runCheck.reason });
        return;
      }
      try {
        const analysis = await analyzeBusinessFromUrl(parsed.data);
        res.json({ analysis });
      } catch (error) {
        console.error('Business Analyzer error:', error);
        res.status(500).json({
          error:
            error instanceof Error
              ? error.message
              : 'Business analysis failed. Please verify the URL and try again.',
        });
      }
    }
  );

  // AI Module 2: Campaign Strategist
  app.post(
    '/api/ai/generate-strategy',
    requireAuth,
    aiLimiter,
    async (req: AuthenticatedRequest, res) => {
      const parsed = strategySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid campaign strategy request.' });
        return;
      }
      const runCheck = validateCampaignRunToken(parsed.data.runToken, req.user!.uid, 'strategy');
      if (!runCheck.valid) {
        res.status(403).json({ error: runCheck.reason });
        return;
      }
      try {
        const strategy = await generateCampaignStrategy(parsed.data);
        res.json({ strategy });
      } catch (error) {
        console.error('Campaign Strategist error:', error);
        res.status(500).json({
          error:
            error instanceof Error
              ? error.message
              : 'Campaign strategy generation failed. Please try again.',
        });
      }
    }
  );

  // AI Module 3: Copy & Creative Generator
  app.post(
    '/api/ai/generate-copy',
    requireAuth,
    aiLimiter,
    async (req: AuthenticatedRequest, res) => {
      const parsed = copySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid ad copy generation request.' });
        return;
      }
      const runCheck = validateCampaignRunToken(parsed.data.runToken, req.user!.uid, 'copy');
      if (!runCheck.valid) {
        res.status(403).json({ error: runCheck.reason });
        return;
      }
      try {
        const assets = await generateAdCopyAndCreatives(parsed.data);
        res.json(assets);
      } catch (error) {
        console.error('Copy Generator error:', error);
        res.status(500).json({
          error:
            error instanceof Error
              ? error.message
              : 'Ad copy generation failed. Please try again.',
        });
      }
    }
  );

  registerOAuthAndPublishRoutes(app);
  registerBillingAndAdminRoutes(app);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`AdPilot AI server listening on port ${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
