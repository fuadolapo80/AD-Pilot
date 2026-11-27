import { Type } from '@google/genai';
import { getGeminiClient, GEMINI_MODEL } from '../lib/gemini.ts';
import { fetchWebsiteSnapshot } from '../lib/ssrf.ts';
import type { BusinessAnalysis } from '../../src/types/adpilot.ts';

export async function analyzeBusinessFromUrl(params: {
  website: string;
  businessName?: string;
  industry?: string;
  country?: string;
}): Promise<BusinessAnalysis> {
  const snapshot = await fetchWebsiteSnapshot(params.website);
  const ai = getGeminiClient();

  const prompt = [
    `Analyze the following business for performance marketing (Meta Ads and Google Ads).`,
    `Business Name: ${params.businessName || snapshot.title}`,
    `Website URL: ${snapshot.url}`,
    params.industry ? `Declared Industry: ${params.industry}` : '',
    params.country ? `Primary Country/Market: ${params.country}` : '',
    `Page Title: ${snapshot.title}`,
    snapshot.metaDescription ? `Meta Description: ${snapshot.metaDescription}` : '',
    snapshot.fetchSucceeded
      ? `Extracted Website Copy:\n${snapshot.textContent}`
      : `Note: Direct HTML text was minimal (${snapshot.textContent.slice(0, 300)}). Use URL context and domain signals carefully without fabricating specific pricing not implied by the brand.`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: prompt,
    config: {
      systemInstruction:
        'You are a principal performance marketing strategist. Extract structured, accurate commercial intelligence from the provided website content for Meta Ads and Google Ads campaign planning. Return strictly valid JSON matching the schema.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          businessSummary: {
            type: Type.STRING,
            description: 'Concise 2-3 sentence positioning overview of the business.',
          },
          services: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Core services offered (3-8 items).',
          },
          products: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Core products, plans, or packages offered (2-8 items).',
          },
          offers: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Commercial offers, trials, demos, guarantees, or promotions.',
          },
          benefits: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Key customer outcomes and value propositions (4-8 items).',
          },
          usp: {
            type: Type.STRING,
            description: 'Primary unique selling proposition that differentiates the brand.',
          },
          industry: {
            type: Type.STRING,
            description: 'Specific vertical/industry category.',
          },
          location: {
            type: Type.STRING,
            description: 'Geographic market or service region.',
          },
          targetCustomer: {
            type: Type.STRING,
            description: 'Clear description of the ideal buyer/customer profile.',
          },
          brandTone: {
            type: Type.STRING,
            description: 'Brand voice and copywriting tone (e.g., Authoritative, Empathetic, Direct).',
          },
        },
        required: [
          'businessSummary',
          'services',
          'products',
          'offers',
          'benefits',
          'usp',
          'industry',
          'location',
          'targetCustomer',
          'brandTone',
        ],
      },
    },
  });

  const raw = (response.text ?? '{}').trim();
  return JSON.parse(raw) as BusinessAnalysis;
}
