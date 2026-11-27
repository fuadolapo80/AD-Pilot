import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import {
  createRateLimiter,
  requireAuth,
  type AuthenticatedRequest,
} from './server/middleware/auth.ts';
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
  budget: z.number().min(100).max(10000000),
  country: z.string().min(1).max(100),
});

const copySchema = z.object({
  businessAnalysis: strategySchema.shape.businessAnalysis,
  strategy: z.any(),
  clientName: z.string().min(1).max(140),
  objective: z.enum(['Leads', 'Sales', 'Website Traffic']),
});

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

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
