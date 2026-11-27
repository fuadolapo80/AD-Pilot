import { Type } from '@google/genai';
import { getGeminiClient, GEMINI_MODEL } from '../lib/gemini.ts';
import type {
  BusinessAnalysis,
  CampaignObjective,
  PersonasAndStrategy,
} from '../../src/types/adpilot.ts';

export async function generateCampaignStrategy(params: {
  businessAnalysis: BusinessAnalysis;
  website: string;
  clientName: string;
  objective: CampaignObjective;
  budget: number;
  country: string;
}): Promise<PersonasAndStrategy> {
  const ai = getGeminiClient();

  const prompt = [
    `Build a complete paid media architecture for:`,
    `Client: ${params.clientName} (${params.website})`,
    `Target Market: ${params.country}`,
    `Campaign Objective: ${params.objective}`,
    `Monthly Budget (USD): $${params.budget}`,
    `Business Analysis JSON:\n${JSON.stringify(params.businessAnalysis, null, 2)}`,
    `Requirements:`,
    `1. Create 3 distinct Customer Personas with demographics, interests, buyingBehaviors, painPoints, objections, and motivators.`,
    `2. Create a Campaign Strategy covering funnelRecommendation, campaignType, budgetAllocation (metaPercent + googlePercent + testingPercent totaling 100 with rationale), and testingStrategy.`,
    `3. Create a Meta Ads Campaign Structure (Campaign -> 3 Ad Sets -> 2 Ads per Ad Set) aligned with "${params.objective}".`,
    `4. Create a Google Ads Campaign Structure (Campaign -> 3 Ad Groups -> 5 high-intent Keywords per Ad Group with match types EXACT/PHRASE/BROAD + negativeKeywords + 1 Responsive Search Ad per Ad Group using ${params.website} as finalUrl).`,
  ].join('\n\n');

  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: prompt,
    config: {
      systemInstruction:
        'You are a principal Meta Ads & Google Ads media buyer. Output battle-tested, conversion-focused personas, funnel strategy, and granular campaign structures as strict JSON.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          personas: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                segment: { type: Type.STRING },
                demographics: { type: Type.STRING },
                interests: { type: Type.ARRAY, items: { type: Type.STRING } },
                buyingBehaviors: { type: Type.ARRAY, items: { type: Type.STRING } },
                painPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
                objections: { type: Type.ARRAY, items: { type: Type.STRING } },
                motivators: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
              required: [
                'name',
                'segment',
                'demographics',
                'interests',
                'buyingBehaviors',
                'painPoints',
                'objections',
                'motivators',
              ],
            },
          },
          strategy: {
            type: Type.OBJECT,
            properties: {
              funnelRecommendation: { type: Type.STRING },
              campaignType: { type: Type.STRING },
              budgetAllocation: {
                type: Type.OBJECT,
                properties: {
                  metaPercent: { type: Type.NUMBER },
                  googlePercent: { type: Type.NUMBER },
                  testingPercent: { type: Type.NUMBER },
                  rationale: { type: Type.STRING },
                },
                required: ['metaPercent', 'googlePercent', 'testingPercent', 'rationale'],
              },
              testingStrategy: { type: Type.STRING },
            },
            required: ['funnelRecommendation', 'campaignType', 'budgetAllocation', 'testingStrategy'],
          },
          metaStructure: {
            type: Type.OBJECT,
            properties: {
              campaignName: { type: Type.STRING },
              objective: { type: Type.STRING },
              buyingType: { type: Type.STRING },
              adSets: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    targeting: { type: Type.STRING },
                    placements: { type: Type.STRING },
                    dailyBudgetPercent: { type: Type.NUMBER },
                    ads: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          name: { type: Type.STRING },
                          format: { type: Type.STRING },
                          headline: { type: Type.STRING },
                          primaryText: { type: Type.STRING },
                          cta: { type: Type.STRING },
                        },
                        required: ['name', 'format', 'headline', 'primaryText', 'cta'],
                      },
                    },
                  },
                  required: ['name', 'targeting', 'placements', 'dailyBudgetPercent', 'ads'],
                },
              },
            },
            required: ['campaignName', 'objective', 'buyingType', 'adSets'],
          },
          googleStructure: {
            type: Type.OBJECT,
            properties: {
              campaignName: { type: Type.STRING },
              campaignType: { type: Type.STRING },
              biddingStrategy: { type: Type.STRING },
              adGroups: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    theme: { type: Type.STRING },
                    keywords: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          text: { type: Type.STRING },
                          matchType: { type: Type.STRING },
                        },
                        required: ['text', 'matchType'],
                      },
                    },
                    negativeKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
                    ads: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          headline1: { type: Type.STRING },
                          headline2: { type: Type.STRING },
                          headline3: { type: Type.STRING },
                          description1: { type: Type.STRING },
                          description2: { type: Type.STRING },
                          finalUrl: { type: Type.STRING },
                        },
                        required: [
                          'headline1',
                          'headline2',
                          'headline3',
                          'description1',
                          'description2',
                          'finalUrl',
                        ],
                      },
                    },
                  },
                  required: ['name', 'theme', 'keywords', 'negativeKeywords', 'ads'],
                },
              },
            },
            required: ['campaignName', 'campaignType', 'biddingStrategy', 'adGroups'],
          },
        },
        required: ['personas', 'strategy', 'metaStructure', 'googleStructure'],
      },
    },
  });

  const raw = (response.text ?? '{}').trim();
  return JSON.parse(raw) as PersonasAndStrategy;
}
