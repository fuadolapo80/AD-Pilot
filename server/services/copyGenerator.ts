import { Type } from '@google/genai';
import { getGeminiClient, GEMINI_MODEL } from '../lib/gemini.ts';
import type {
  AdCopyBundle,
  BusinessAnalysis,
  CreativeConceptsBundle,
  PersonasAndStrategy,
} from '../../src/types/adpilot.ts';

export async function generateAdCopyAndCreatives(params: {
  businessAnalysis: BusinessAnalysis;
  strategy: PersonasAndStrategy;
  clientName: string;
  objective: string;
}): Promise<{ adCopy: AdCopyBundle; creativeConcepts: CreativeConceptsBundle }> {
  const ai = getGeminiClient();

  const styledCopyItemSchema = {
    type: Type.OBJECT,
    properties: {
      text: { type: Type.STRING },
      style: {
        type: Type.STRING,
        description:
          'Must be one of: Emotional, Direct Response, Problem/Solution, Benefits Driven, Curiosity',
      },
    },
    required: ['text', 'style'],
  };

  const prompt = [
    `Generate a complete high-converting ad copy library and creative production brief for ${params.clientName} (Objective: ${params.objective}).`,
    `Business Analysis:\n${JSON.stringify(params.businessAnalysis)}`,
    `Personas & Strategy Summary:\n${JSON.stringify({
      personas: params.strategy.personas.map((p) => ({
        name: p.name,
        painPoints: p.painPoints,
        motivators: p.motivators,
      })),
      funnel: params.strategy.strategy.funnelRecommendation,
    })}`,
    `EXACT REQUIRED COUNTS:`,
    `- metaHeadlines: EXACTLY 10 punchy Meta headlines (<= 40 characters ideal), evenly distributed across Emotional, Direct Response, Problem/Solution, Benefits Driven, Curiosity.`,
    `- metaPrimaryTexts: EXACTLY 10 Meta primary text variations (2-4 compelling sentences each with hook + value + CTA), evenly distributed across the 5 styles.`,
    `- metaDescriptions: EXACTLY 5 Meta link descriptions.`,
    `- googleHeadlines: EXACTLY 10 Google Search headlines (STRICTLY <= 30 characters each!).`,
    `- googleDescriptions: EXACTLY 10 Google Search descriptions (STRICTLY <= 90 characters each!).`,
    `- ctaVariations: EXACTLY 10 CTA variations across the 5 styles.`,
    `- creativeConcepts: EXACTLY 10 creative concepts — 2 Static, 2 Carousel, 2 UGC, 2 Video, and 2 Reels concepts. Each must include id, format, title, hook, storyAngle, cta, and detailed creativeInstructions.`,
  ].join('\n\n');

  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: prompt,
    config: {
      systemInstruction:
        'You are a world-class direct-response ad copywriter and creative director for Meta Ads and Google Search Ads. Strictly obey character limits for Google Ads (<=30 chars for headlines, <=90 chars for descriptions) and produce exact requested counts.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          adCopy: {
            type: Type.OBJECT,
            properties: {
              metaHeadlines: { type: Type.ARRAY, items: styledCopyItemSchema },
              metaPrimaryTexts: { type: Type.ARRAY, items: styledCopyItemSchema },
              metaDescriptions: { type: Type.ARRAY, items: styledCopyItemSchema },
              googleHeadlines: { type: Type.ARRAY, items: styledCopyItemSchema },
              googleDescriptions: { type: Type.ARRAY, items: styledCopyItemSchema },
              ctaVariations: { type: Type.ARRAY, items: styledCopyItemSchema },
            },
            required: [
              'metaHeadlines',
              'metaPrimaryTexts',
              'metaDescriptions',
              'googleHeadlines',
              'googleDescriptions',
              'ctaVariations',
            ],
          },
          creativeConcepts: {
            type: Type.OBJECT,
            properties: {
              concepts: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    format: {
                      type: Type.STRING,
                      description: 'One of: Static, Carousel, UGC, Video, Reels',
                    },
                    title: { type: Type.STRING },
                    hook: { type: Type.STRING },
                    storyAngle: { type: Type.STRING },
                    cta: { type: Type.STRING },
                    creativeInstructions: { type: Type.STRING },
                  },
                  required: [
                    'id',
                    'format',
                    'title',
                    'hook',
                    'storyAngle',
                    'cta',
                    'creativeInstructions',
                  ],
                },
              },
            },
            required: ['concepts'],
          },
        },
        required: ['adCopy', 'creativeConcepts'],
      },
    },
  });

  const raw = (response.text ?? '{}').trim();
  return JSON.parse(raw) as {
    adCopy: AdCopyBundle;
    creativeConcepts: CreativeConceptsBundle;
  };
}
