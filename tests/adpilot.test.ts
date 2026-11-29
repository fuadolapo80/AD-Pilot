import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  getCurrentPeriodKey,
  getEuRegulatedCountries,
  getPeriodBounds,
  getPlanDefaults,
  ISO_COUNTRIES,
  isValidCurrencyCode,
  resolveCountriesList,
  resolveCountry,
  resolveCountryIso2,
  resolveCountryIso2Strict,
  toMetaBudgetMinorUnits,
} from '../shared/plans.ts';
import {
  decryptSecret,
  encryptSecret,
  signOAuthState,
  verifyOAuthState,
} from '../server/lib/crypto.ts';
import {
  createDiscoverySession,
  deleteDiscoverySession,
  getAccountTokenFromVault,
  getDiscoverySession,
  getUserVaultStatus,
  removeAccountTokenFromVault,
  storeAccountTokenInVault,
} from '../server/lib/tokenVault.ts';
import {
  isUserAdminEmail,
  recordWebhookIdempotency,
  verifyPaystackSignature,
  verifyStripeSignature,
} from '../server/routes/billingAndAdmin.ts';
import {
  buildGoogleGeoCriteriaOperations,
  mapMetaCtaType,
  publishGoogleSchema,
  publishMetaSchema,
  resolveGoogleGeoTargetConstant,
} from '../server/routes/oauthAndPublish.ts';

test('Paystack & Stripe webhook signature verification and idempotency', () => {
  process.env.PAYSTACK_WEBHOOK_SECRET = 'psk_test_webhook_secret_123';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_stripe_secret_456';

  const paystackPayload = Buffer.from(JSON.stringify({ event: 'charge.success', data: { id: 99 } }));
  const validPaystackSig = crypto
    .createHmac('sha512', process.env.PAYSTACK_WEBHOOK_SECRET)
    .update(paystackPayload)
    .digest('hex');

  assert.equal(verifyPaystackSignature(paystackPayload, validPaystackSig), true);
  assert.equal(verifyPaystackSignature(paystackPayload, `${validPaystackSig.slice(0, -2)}aa`), false);
  assert.equal(verifyPaystackSignature(Buffer.from('tampered'), validPaystackSig), false);

  const stripePayload = Buffer.from(JSON.stringify({ id: 'evt_123', type: 'checkout.session.completed' }));
  const nowSec = Math.floor(Date.now() / 1000);
  const stripeSignedPayload = `${nowSec}.${stripePayload.toString('utf8')}`;
  const validStripeV1 = crypto
    .createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET)
    .update(stripeSignedPayload)
    .digest('hex');
  const validStripeHeader = `t=${nowSec},v1=${validStripeV1}`;

  assert.equal(verifyStripeSignature(stripePayload, validStripeHeader), true);
  assert.equal(verifyStripeSignature(Buffer.from('tampered'), validStripeHeader), false);

  const expiredTs = nowSec - 900;
  const expiredV1 = crypto
    .createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET)
    .update(`${expiredTs}.${stripePayload.toString('utf8')}`)
    .digest('hex');
  assert.equal(verifyStripeSignature(stripePayload, `t=${expiredTs},v1=${expiredV1}`, 300), false);

  const idKey = `test_evt_${Date.now()}`;
  assert.equal(recordWebhookIdempotency(idKey), true);
  assert.equal(recordWebhookIdempotency(idKey), false);
});

test('AES-256-GCM crypto, OAuth state signing, and backend token vault isolation', () => {
  process.env.TOKEN_ENCRYPTION_KEY = 'unit-test-encryption-key-material';

  const plaintext = JSON.stringify({ accessToken: 'meta_secret_token_abc' });
  const encrypted = encryptSecret(plaintext);
  assert.notEqual(encrypted, plaintext);
  assert.equal(encrypted.includes('meta_secret_token_abc'), false);
  assert.equal(decryptSecret(encrypted), plaintext);
  assert.throws(() => decryptSecret(`${encrypted}x`));

  const state = signOAuthState({ uid: 'user_1', provider: 'meta', ts: 12345 });
  const verified = verifyOAuthState<{ uid: string; provider: string }>(state);
  assert.equal(verified.uid, 'user_1');
  assert.equal(verified.provider, 'meta');
  assert.throws(() => verifyOAuthState(`${state}tamper`));

  const sessionId = createDiscoverySession({
    uid: 'user_a',
    provider: 'meta',
    tokenBundle: { accessToken: 'tok_a' },
    metaAccounts: [{ accountId: 'act_1', accountName: 'Acme', currency: 'NGN', accountStatus: 'ACTIVE' }],
  });
  assert.ok(getDiscoverySession(sessionId, 'user_a', 'meta'));
  assert.equal(getDiscoverySession(sessionId, 'user_b', 'meta'), null);
  assert.equal(getDiscoverySession(sessionId, 'user_a', 'google'), null);
  deleteDiscoverySession(sessionId);
  assert.equal(getDiscoverySession(sessionId, 'user_a', 'meta'), null);

  storeAccountTokenInVault({
    uid: 'user_a',
    provider: 'google',
    accountId: '1234567890',
    tokenBundle: { accessToken: 'g_tok', refreshToken: 'g_ref' },
    tokenExpiresAt: Date.now() + 3600_000,
    loginCustomerId: '9998887776',
  });
  const stored = getAccountTokenFromVault<{ accessToken: string }>({
    uid: 'user_a',
    provider: 'google',
    accountId: '1234567890',
  });
  assert.equal(stored?.tokenBundle.accessToken, 'g_tok');
  assert.equal(stored?.loginCustomerId, '9998887776');
  assert.equal(
    getAccountTokenFromVault({ uid: 'user_b', provider: 'google', accountId: '1234567890' }),
    null
  );

  const statusA = getUserVaultStatus('user_a');
  assert.equal(statusA.google['1234567890']?.active, true);
  removeAccountTokenFromVault({ uid: 'user_a', provider: 'google', accountId: '1234567890' });
  assert.equal(
    getAccountTokenFromVault({ uid: 'user_a', provider: 'google', accountId: '1234567890' }),
    null
  );
});

test('ISO 3166-1 country recognition, strict validation without US fallback, and multi-country resolution', () => {
  assert.ok(ISO_COUNTRIES.length >= 240);

  assert.equal(resolveCountryIso2('Nigeria'), 'NG');
  assert.equal(resolveCountryIso2('Ghana'), 'GH');
  assert.equal(resolveCountryIso2('United Kingdom'), 'GB');
  assert.equal(resolveCountryIso2('uk'), 'GB');
  assert.equal(resolveCountryIso2('United States'), 'US');
  assert.equal(resolveCountryIso2('Japan'), 'JP');
  assert.equal(resolveCountryIso2('Germany'), 'DE');
  assert.equal(resolveCountryIso2('Brazil'), 'BR');
  assert.equal(resolveCountryIso2('Canada'), 'CA');

  // Unknown, invalid, and missing inputs MUST NEVER fall back to 'US'
  assert.equal(resolveCountryIso2(undefined), null);
  assert.equal(resolveCountryIso2(''), null);
  assert.equal(resolveCountryIso2('Wakanda'), null);
  assert.equal(resolveCountryIso2('Atlantis'), null);
  assert.equal(resolveCountryIso2('XX'), null);
  assert.equal(resolveCountry('ZZ'), null);

  assert.throws(() => resolveCountryIso2Strict(''));
  assert.throws(() => resolveCountryIso2Strict('UnknownLand'));
  assert.throws(() => resolveCountryIso2Strict('ZZ'));

  const multi = resolveCountriesList(['Nigeria', 'GH', 'United Kingdom', 'Wakanda', 'XX']);
  assert.deepEqual(multi.validCodes, ['NG', 'GH', 'GB']);
  assert.deepEqual(multi.invalidEntries, ['Wakanda', 'XX']);

  // EU/EEA Digital Services Act detection
  assert.deepEqual(getEuRegulatedCountries(['NG', 'GB', 'DE', 'FR']), ['DE', 'FR']);
  assert.deepEqual(getEuRegulatedCountries(['NG', 'GH', 'US', 'CA']), []);
});

test('Global currency math and Meta/Google publish validation', () => {
  assert.equal(isValidCurrencyCode('NGN'), true);
  assert.equal(isValidCurrencyCode('USD'), true);
  assert.equal(isValidCurrencyCode('GBP'), true);
  assert.equal(isValidCurrencyCode('EUR'), true);
  assert.equal(isValidCurrencyCode('JPY'), true);
  assert.equal(isValidCurrencyCode('UNKNOWN'), false);
  assert.equal(isValidCurrencyCode(''), false);

  assert.equal(toMetaBudgetMinorUnits(15000, 'NGN'), 1500000);
  assert.equal(toMetaBudgetMinorUnits(50, 'USD'), 5000);
  assert.equal(toMetaBudgetMinorUnits(40, 'GBP'), 4000);
  assert.equal(toMetaBudgetMinorUnits(60, 'EUR'), 6000);
  assert.equal(toMetaBudgetMinorUnits(5000, 'JPY'), 5000);
  assert.throws(() => toMetaBudgetMinorUnits(50, 'UNKNOWN'));

  assert.equal(mapMetaCtaType('Shop Now'), 'SHOP_NOW');
  assert.equal(mapMetaCtaType('Book a Demo'), 'GET_QUOTE');
  assert.equal(mapMetaCtaType('Unknown Action'), 'LEARN_MORE');

  // Meta publish rejects missing targetCountries or missing pageId or UNKNOWN currency
  const metaMissingCountry = publishMetaSchema.safeParse({
    adAccountId: 'act_123',
    currency: 'NGN',
    pageId: 'page_456',
    targetingCountries: [],
    campaignName: 'Test',
    objective: 'Leads',
    dailyBudget: 10000,
    website: 'https://example.com',
    adSetName: 'AdSet 1',
    headline: 'Headline',
    primaryText: 'Primary text',
    cta: 'LEARN_MORE',
    imageHash: 'hash_abc',
  });
  assert.equal(metaMissingCountry.success, false);

  const metaUnknownCurrency = publishMetaSchema.safeParse({
    adAccountId: 'act_123',
    currency: 'UNKNOWN',
    pageId: 'page_456',
    targetingCountries: ['NG'],
    campaignName: 'Test',
    objective: 'Leads',
    dailyBudget: 10000,
    website: 'https://example.com',
    adSetName: 'AdSet 1',
    headline: 'Headline',
    primaryText: 'Primary text',
    cta: 'LEARN_MORE',
    imageHash: 'hash_abc',
  });
  assert.equal(metaUnknownCurrency.success, false);

  const metaValidNigeriaAndMulti = publishMetaSchema.safeParse({
    adAccountId: 'act_123',
    currency: 'NGN',
    pageId: 'page_456',
    targetingCountries: ['Nigeria', 'GH', 'GB'],
    campaignName: 'Lagos Expansion Leads',
    objective: 'Leads',
    dailyBudget: 15000,
    publishMode: 'PAUSED',
    website: 'https://example.com',
    adSetName: 'AdSet West Africa + UK',
    headline: 'Grow Pipeline Faster',
    primaryText: 'Automate your ad launches in minutes.',
    cta: 'SIGN_UP',
    imageHash: 'hash_abc',
  });
  assert.equal(metaValidNigeriaAndMulti.success, true);

  // Google publish MUST fail when no geographic targeting is attached
  const googleMissingGeo = publishGoogleSchema.safeParse({
    customerId: '1234567890',
    campaignType: 'SEARCH',
    currency: 'NGN',
    targetingCountries: [],
    geoTargets: [],
    campaignName: 'Search Leads',
    dailyBudget: 12000,
    publishMode: 'PAUSED',
    website: 'https://example.com',
    adGroupName: 'Core Keywords',
    keywords: [{ text: 'ad campaign software', matchType: 'PHRASE' }],
    negativeKeywords: ['free'],
    headlines: ['Launch Ads Faster', 'AI Ad Strategy', 'Meta & Google Ads'],
    descriptions: [
      'Generate full campaign structures and ad copy in under 10 minutes.',
      'Publish paused Search campaigns directly to Google Ads.',
    ],
  });
  assert.equal(googleMissingGeo.success, false);

  const googleValidWithGeo = publishGoogleSchema.safeParse({
    customerId: '1234567890',
    loginCustomerId: '9998887776',
    campaignType: 'SEARCH',
    currency: 'NGN',
    targetingCountries: ['Nigeria', 'GB'],
    excludedCountries: ['GH'],
    positiveGeoTargetType: 'PRESENCE',
    campaignName: 'Search Leads NG & UK',
    dailyBudget: 12000,
    publishMode: 'PAUSED',
    website: 'https://example.com',
    adGroupName: 'Core Keywords',
    keywords: [{ text: 'ad campaign software', matchType: 'PHRASE' }],
    negativeKeywords: ['free', 'jobs'],
    headlines: ['Launch Ads Faster', 'AI Ad Strategy', 'Meta & Google Ads'],
    descriptions: [
      'Generate full campaign structures and ad copy in under 10 minutes.',
      'Publish paused Search campaigns directly to Google Ads.',
    ],
  });
  assert.equal(googleValidWithGeo.success, true);
});

test('Google Ads GeoTargetConstant resolution and CampaignCriterion LocationInfo builder', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          geoTargetConstantSuggestions: [
            {
              geoTargetConstant: {
                resourceName: 'geoTargetConstants/2566',
                id: '2566',
                name: 'Nigeria',
                canonicalName: 'Nigeria',
                countryCode: 'NG',
                targetType: 'Country',
                status: 'ENABLED',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const resolved = await resolveGoogleGeoTargetConstant({
      countryInput: 'Nigeria',
      accessToken: 'test_token',
      devToken: 'test_dev_token',
    });
    assert.equal(resolved.resourceName, 'geoTargetConstants/2566');
    assert.equal(resolved.countryCode, 'NG');
    assert.equal(resolved.targetType, 'Country');

    // Invalid country throws before hitting API
    await assert.rejects(() =>
      resolveGoogleGeoTargetConstant({
        countryInput: 'InvalidCountryXYZ',
        accessToken: 'test_token',
        devToken: 'test_dev_token',
      })
    );

    const ops = buildGoogleGeoCriteriaOperations({
      campaignResourceName: 'customers/1234567890/campaigns/999',
      positiveGeoResourceNames: ['geoTargetConstants/2566', 'geoTargetConstants/2826'],
      negativeGeoResourceNames: ['geoTargetConstants/2288', 'geoTargetConstants/2566'],
    });
    assert.equal(ops.length, 3);
    assert.deepEqual(ops[0], {
      create: {
        campaign: 'customers/1234567890/campaigns/999',
        negative: false,
        location: { geoTargetConstant: 'geoTargetConstants/2566' },
      },
    });
    assert.deepEqual(ops[2], {
      create: {
        campaign: 'customers/1234567890/campaigns/999',
        negative: true,
        location: { geoTargetConstant: 'geoTargetConstants/2288' },
      },
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Plan quota defaults, period bounds, and admin allowlist', () => {
  assert.equal(getPlanDefaults('starter').campaignsPerMonth, 5);
  assert.equal(getPlanDefaults('pro').campaignsPerMonth, 25);
  assert.equal(getPlanDefaults('agency').campaignsPerMonth, 100);
  assert.equal(getPlanDefaults('enterprise').campaignsPerMonth, 500);

  const sampleDate = new Date('2026-11-15T12:00:00Z');
  assert.equal(getCurrentPeriodKey(sampleDate), '2026-11');
  const bounds = getPeriodBounds(sampleDate);
  assert.equal(bounds.periodStart, '2026-11-01T00:00:00.000Z');
  assert.equal(bounds.periodEnd, '2026-11-30T23:59:59.999Z');

  assert.equal(isUserAdminEmail('fuadsal80@gmail.com'), true);
  assert.equal(isUserAdminEmail('FUADSAL80@GMAIL.COM'), true);
  assert.equal(isUserAdminEmail('random@example.com'), false);
});
