import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  getCurrentPeriodKey,
  getPeriodBounds,
  getPlanDefaults,
  type BillingCadence,
  type BillingStatus,
  type PlanId,
} from '../../shared/plans';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  AdCopyBundle,
  BusinessAnalysis,
  CampaignObjective,
  CampaignRecord,
  CampaignStatus,
  ClientRecord,
  ConnectedAdAccount,
  CreativeConceptsBundle,
  CreditPackageRecord,
  GeneratedAssetRecord,
  GeneratedAssetType,
  MetaPageInfo,
  PaymentRecord,
  PersonasAndStrategy,
  PlanConfigRecord,
  UsagePeriodRecord,
  UsageTransactionRecord,
  UserProfile,
} from '../types/adpilot';

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
}

export function getUsagePeriodDocId(userId: string, periodKey = getCurrentPeriodKey()): string {
  return sanitizeId(`${userId}_${periodKey}`);
}

export async function ensureUserProfile(params: {
  uid: string;
  email: string;
  name: string;
}): Promise<void> {
  const path = `users/${params.uid}`;
  const ref = doc(db, 'users', params.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: params.uid,
        email: params.email.slice(0, 254),
        name: (params.name || 'AdPilot Strategist').slice(0, 120),
        plan: 'starter',
        createdAt: serverTimestamp(),
      });
    } else if (params.name && snap.data().name !== params.name.slice(0, 120)) {
      await updateDoc(ref, {
        name: params.name.slice(0, 120),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeUserProfile(
  userId: string,
  onData: (profile: UserProfile | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = `users/${userId}`;
  return onSnapshot(
    doc(db, 'users', userId),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(snap.data() as UserProfile);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
}

export async function ensureCurrentUsagePeriod(
  userId: string,
  plan: PlanId
): Promise<UsagePeriodRecord> {
  const periodKey = getCurrentPeriodKey();
  const docId = getUsagePeriodDocId(userId, periodKey);
  const ref = doc(db, 'usage_periods', docId);
  const path = `usage_periods/${docId}`;
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return { id: snap.id, ...(snap.data() as Omit<UsagePeriodRecord, 'id'>) };
    }
    const defaults = getPlanDefaults(plan);
    const bounds = getPeriodBounds();
    const payload = {
      userId,
      periodKey,
      periodStart: bounds.periodStart,
      periodEnd: bounds.periodEnd,
      planAtPeriodStart: plan,
      campaignLimit: defaults.campaignsPerMonth,
      campaignsUsed: 0,
      campaignsReserved: 0,
      regenerationLimit: defaults.regenerationsPerMonth,
      regenerationsUsed: 0,
      bonusCredits: 0,
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    const createdSnap = await getDoc(ref);
    return { id: createdSnap.id, ...(createdSnap.data() as Omit<UsagePeriodRecord, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeCurrentUsagePeriod(
  userId: string,
  onData: (period: UsagePeriodRecord | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const periodKey = getCurrentPeriodKey();
  const docId = getUsagePeriodDocId(userId, periodKey);
  const path = `usage_periods/${docId}`;
  return onSnapshot(
    doc(db, 'usage_periods', docId),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData({ id: snap.id, ...(snap.data() as Omit<UsagePeriodRecord, 'id'>) });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
}

export function subscribeUsageTransactions(
  userId: string,
  onData: (items: UsageTransactionRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'usage_transactions';
  const q = query(collection(db, path), where('userId', '==', userId));
  return onSnapshot(
    q,
    (snap) => {
      const items: UsageTransactionRecord[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<UsageTransactionRecord, 'id'>),
      }));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
}

export async function reserveCampaignCredit(params: {
  userId: string;
  plan: PlanId;
  campaignId?: string;
}): Promise<{ periodKey: string }> {
  const periodKey = getCurrentPeriodKey();
  const docId = getUsagePeriodDocId(params.userId, periodKey);
  const periodRef = doc(db, 'usage_periods', docId);
  await ensureCurrentUsagePeriod(params.userId, params.plan);

  const txRef = doc(collection(db, 'usage_transactions'));
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(periodRef);
      if (!snap.exists()) {
        throw new Error('Monthly usage period is not initialized.');
      }
      const data = snap.data() as Omit<UsagePeriodRecord, 'id'>;
      const totalAvailable = data.campaignLimit + data.bonusCredits;
      const occupied = data.campaignsUsed + data.campaignsReserved;
      if (occupied >= totalAvailable) {
        throw new Error(
          `Monthly campaign limit reached (${data.campaignsUsed}/${totalAvailable} used). Upgrade your plan or purchase additional campaign credits.`
        );
      }
      tx.update(periodRef, {
        campaignsReserved: data.campaignsReserved + 1,
        updatedAt: serverTimestamp(),
      });
      tx.set(txRef, {
        userId: params.userId,
        periodKey,
        ...(params.campaignId ? { campaignId: params.campaignId.slice(0, 128) } : {}),
        action: 'campaign_reserve',
        delta: 1,
        note: 'Reserved 1 campaign credit prior to AI pipeline execution.',
        createdAt: serverTimestamp(),
      });
    });
    return { periodKey };
  } catch (error) {
    if (error instanceof Error && error.message.includes('Monthly campaign limit reached')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `usage_periods/${docId}`);
  }
}

export async function commitCampaignCredit(params: {
  userId: string;
  campaignId: string;
}): Promise<void> {
  const periodKey = getCurrentPeriodKey();
  const docId = getUsagePeriodDocId(params.userId, periodKey);
  const periodRef = doc(db, 'usage_periods', docId);
  const txRef = doc(collection(db, 'usage_transactions'));

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(periodRef);
      if (!snap.exists()) return;
      const data = snap.data() as Omit<UsagePeriodRecord, 'id'>;
      if (data.campaignsReserved < 1) return;
      tx.update(periodRef, {
        campaignsReserved: data.campaignsReserved - 1,
        campaignsUsed: data.campaignsUsed + 1,
        updatedAt: serverTimestamp(),
      });
      tx.set(txRef, {
        userId: params.userId,
        periodKey,
        campaignId: params.campaignId.slice(0, 128),
        action: 'campaign_commit',
        delta: 1,
        note: 'Completed full AI campaign blueprint & creative generation.',
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `usage_periods/${docId}`);
  }
}

export async function releaseCampaignCredit(params: {
  userId: string;
  campaignId?: string;
  reason?: string;
}): Promise<void> {
  const periodKey = getCurrentPeriodKey();
  const docId = getUsagePeriodDocId(params.userId, periodKey);
  const periodRef = doc(db, 'usage_periods', docId);
  const txRef = doc(collection(db, 'usage_transactions'));

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(periodRef);
      if (!snap.exists()) return;
      const data = snap.data() as Omit<UsagePeriodRecord, 'id'>;
      if (data.campaignsReserved < 1) return;
      tx.update(periodRef, {
        campaignsReserved: data.campaignsReserved - 1,
        updatedAt: serverTimestamp(),
      });
      tx.set(txRef, {
        userId: params.userId,
        periodKey,
        ...(params.campaignId ? { campaignId: params.campaignId.slice(0, 128) } : {}),
        action: 'campaign_release',
        delta: -1,
        note: (params.reason || 'Released reserved credit after failed AI run.').slice(0, 240),
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `usage_periods/${docId}`);
  }
}

export async function consumeRegenerationCredit(params: {
  userId: string;
  plan: PlanId;
  campaignId: string;
  section: string;
}): Promise<void> {
  const periodKey = getCurrentPeriodKey();
  const docId = getUsagePeriodDocId(params.userId, periodKey);
  const periodRef = doc(db, 'usage_periods', docId);
  await ensureCurrentUsagePeriod(params.userId, params.plan);
  const txRef = doc(collection(db, 'usage_transactions'));

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(periodRef);
      if (!snap.exists()) {
        throw new Error('Monthly usage period is not initialized.');
      }
      const data = snap.data() as Omit<UsagePeriodRecord, 'id'>;
      if (data.regenerationsUsed >= data.regenerationLimit) {
        throw new Error(
          `Monthly regeneration limit reached (${data.regenerationsUsed}/${data.regenerationLimit}). Upgrade your plan for additional regenerations.`
        );
      }
      tx.update(periodRef, {
        regenerationsUsed: data.regenerationsUsed + 1,
        updatedAt: serverTimestamp(),
      });
      tx.set(txRef, {
        userId: params.userId,
        periodKey,
        campaignId: params.campaignId.slice(0, 128),
        action: 'regeneration',
        delta: 1,
        note: `Regenerated ${params.section}`.slice(0, 240),
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('Monthly regeneration limit reached')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `usage_periods/${docId}`);
  }
}

export function subscribeClients(
  userId: string,
  onData: (clients: ClientRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'clients';
  const q = query(collection(db, path), where('userId', '==', userId));
  return onSnapshot(
    q,
    (snap) => {
      const items: ClientRecord[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ClientRecord, 'id'>),
      }));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
}

export async function createClientRecord(params: {
  userId: string;
  businessName: string;
  website: string;
  industry: string;
  country: string;
}): Promise<string> {
  const ref = doc(collection(db, 'clients'));
  const path = `clients/${ref.id}`;
  try {
    await setDoc(ref, {
      userId: params.userId,
      businessName: params.businessName.trim().slice(0, 140),
      website: params.website.trim().slice(0, 500),
      industry: params.industry.trim().slice(0, 100),
      country: params.country.trim().slice(0, 100),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteClientRecord(clientId: string): Promise<void> {
  const path = `clients/${clientId}`;
  try {
    await deleteDoc(doc(db, 'clients', clientId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeCampaigns(
  userId: string,
  onData: (campaigns: CampaignRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'campaigns';
  const q = query(collection(db, path), where('userId', '==', userId));
  return onSnapshot(
    q,
    (snap) => {
      const items: CampaignRecord[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CampaignRecord, 'id'>),
      }));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
}

export async function createCampaignRecord(params: {
  userId: string;
  clientId: string;
  clientName: string;
  website: string;
  objective: CampaignObjective;
  budget: number;
  currency?: string;
  targetCountries?: string[];
  status?: CampaignStatus;
}): Promise<string> {
  const ref = doc(collection(db, 'campaigns'));
  const path = `campaigns/${ref.id}`;
  const cleanCurrency = params.currency?.trim().toUpperCase();
  const cleanCountries = params.targetCountries
    ?.map((c) => c.trim().toUpperCase())
    .filter((c) => /^[A-Z]{2}$/.test(c))
    .slice(0, 25);
  try {
    await setDoc(ref, {
      userId: params.userId,
      clientId: params.clientId,
      clientName: params.clientName.trim().slice(0, 140),
      website: params.website.trim().slice(0, 500),
      objective: params.objective,
      budget: Math.max(1, Math.min(100_000_000, Number(params.budget))),
      ...(cleanCurrency && cleanCurrency.length >= 3 ? { currency: cleanCurrency.slice(0, 16) } : {}),
      ...(cleanCountries && cleanCountries.length > 0 ? { targetCountries: cleanCountries } : {}),
      status: params.status || 'draft',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCampaignRecord(
  campaignId: string,
  updates: Partial<{
    objective: CampaignObjective;
    budget: number;
    currency: string;
    targetCountries: string[];
    status: CampaignStatus;
    metaCampaignId: string;
    metaAdSetId: string;
    metaCreativeId: string;
    metaAdId: string;
    googleCampaignId: string;
    googleAdGroupId: string;
    googleAdId: string;
    googleGeoCriteriaIds: string[];
    lastPublishSummary: string;
  }>
): Promise<void> {
  const path = `campaigns/${campaignId}`;
  try {
    await updateDoc(doc(db, 'campaigns', campaignId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCampaignRecord(campaignId: string): Promise<void> {
  const path = `campaigns/${campaignId}`;
  try {
    await deleteDoc(doc(db, 'campaigns', campaignId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeCampaignAssets(
  userId: string,
  campaignId: string,
  onData: (assets: Record<GeneratedAssetType, GeneratedAssetRecord | undefined>) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'generated_assets';
  const q = query(
    collection(db, path),
    where('userId', '==', userId),
    where('campaignId', '==', campaignId)
  );
  return onSnapshot(
    q,
    (snap) => {
      const map: Record<GeneratedAssetType, GeneratedAssetRecord | undefined> = {
        business_analysis: undefined,
        personas_strategy: undefined,
        ad_copy: undefined,
        creative_concepts: undefined,
      };
      for (const d of snap.docs) {
        const record = {
          id: d.id,
          ...(d.data() as Omit<GeneratedAssetRecord, 'id'>),
        };
        map[record.assetType] = record;
      }
      onData(map);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
}

export async function saveGeneratedAsset(params: {
  userId: string;
  campaignId: string;
  assetType: GeneratedAssetType;
  content: BusinessAnalysis | PersonasAndStrategy | AdCopyBundle | CreativeConceptsBundle;
}): Promise<void> {
  const docId = sanitizeId(`${params.campaignId}_${params.assetType}`);
  const path = `generated_assets/${docId}`;
  const ref = doc(db, 'generated_assets', docId);
  try {
    await setDoc(ref, {
      userId: params.userId,
      campaignId: params.campaignId,
      assetType: params.assetType,
      content: params.content,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeAdAccounts(
  platform: 'meta' | 'google',
  userId: string,
  onData: (accounts: ConnectedAdAccount[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = platform === 'meta' ? 'meta_accounts' : 'google_accounts';
  const q = query(collection(db, path), where('userId', '==', userId));
  return onSnapshot(
    q,
    (snap) => {
      const items: ConnectedAdAccount[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ConnectedAdAccount, 'id'>),
      }));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
}

// Saves ONLY non-sensitive metadata to Firestore. OAuth tokens never enter Firestore!
export async function saveConnectedAdAccount(
  platform: 'meta' | 'google',
  params: {
    userId: string;
    accountId: string;
    accountName: string;
    currency: string;
    accountStatus?: string;
    tokenExpiresAt?: number;
    loginCustomerId?: string;
    pages?: MetaPageInfo[];
  }
): Promise<void> {
  const col = platform === 'meta' ? 'meta_accounts' : 'google_accounts';
  const docId = sanitizeId(`${params.userId}_${params.accountId}`);
  const path = `${col}/${docId}`;
  const ref = doc(db, col, docId);
  try {
    const existing = await getDoc(ref);
    const commonMeta = {
      accountName: params.accountName.slice(0, 160),
      currency: params.currency.slice(0, 16),
      ...(params.accountStatus ? { accountStatus: params.accountStatus.slice(0, 40) } : {}),
      ...(params.tokenExpiresAt ? { tokenExpiresAt: params.tokenExpiresAt } : {}),
      ...(platform === 'meta' && params.pages ? { pages: params.pages.slice(0, 25) } : {}),
      ...(platform === 'google' && params.loginCustomerId
        ? { loginCustomerId: params.loginCustomerId.slice(0, 128) }
        : {}),
      connectedAt: serverTimestamp(),
    };

    if (existing.exists() && !('encryptedToken' in existing.data())) {
      await updateDoc(ref, commonMeta);
    } else {
      // Rewrite legacy doc cleanly without any encryptedToken field
      if (existing.exists()) {
        await deleteDoc(ref);
      }
      await setDoc(ref, {
        userId: params.userId,
        accountId: params.accountId.slice(0, 128),
        ...commonMeta,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function disconnectAdAccount(
  platform: 'meta' | 'google',
  docId: string
): Promise<void> {
  const col = platform === 'meta' ? 'meta_accounts' : 'google_accounts';
  const path = `${col}/${docId}`;
  try {
    await deleteDoc(doc(db, col, docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribePaymentRecords(
  userId: string,
  onData: (items: PaymentRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'payment_records';
  const q = query(collection(db, path), where('userId', '==', userId));
  return onSnapshot(
    q,
    (snap) => {
      const items: PaymentRecord[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<PaymentRecord, 'id'>),
      }));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped as Error);
      }
    }
  );
}

export async function saveVerifiedPaymentReceipt(params: {
  userId: string;
  userEmail: string;
  provider: 'paystack' | 'stripe';
  reference: string;
  receiptToken: string;
  kind: 'subscription' | 'credit_pack';
  planId?: string;
  cadence?: string;
  creditPackId?: string;
  credits?: number;
  amount: number;
  currency: string;
}): Promise<void> {
  const docId = sanitizeId(`${params.userId}_${params.provider}_${params.reference}`);
  const path = `payment_records/${docId}`;
  const ref = doc(db, 'payment_records', docId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) return;
    await setDoc(ref, {
      userId: params.userId,
      userEmail: params.userEmail.slice(0, 254),
      provider: params.provider,
      reference: params.reference.slice(0, 200),
      receiptToken: params.receiptToken.slice(0, 2048),
      kind: params.kind,
      ...(params.planId ? { planId: params.planId.slice(0, 32) } : {}),
      ...(params.cadence ? { cadence: params.cadence.slice(0, 16) } : {}),
      ...(params.creditPackId ? { creditPackId: params.creditPackId.slice(0, 64) } : {}),
      ...(typeof params.credits === 'number' ? { credits: Math.max(0, Math.round(params.credits)) } : {}),
      amount: params.amount,
      currency: params.currency.slice(0, 16),
      status: 'verified_pending_admin_activation',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribePlanConfigs(
  onData: (configs: Record<string, PlanConfigRecord>) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'plan_configs'),
    (snap) => {
      const map: Record<string, PlanConfigRecord> = {};
      for (const d of snap.docs) {
        map[d.id] = d.data() as PlanConfigRecord;
      }
      onData(map);
    },
    (error) => {
      console.warn('Plan config read warning:', error.message);
    }
  );
}

export function subscribeCreditPackages(
  onData: (packs: CreditPackageRecord[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'credit_packages'),
    (snap) => {
      onData(snap.docs.map((d) => d.data() as CreditPackageRecord));
    },
    (error) => {
      console.warn('Credit package read warning:', error.message);
    }
  );
}

// Admin-only operations (enforced by isAdmin() in firestore.rules)
export async function adminFetchWorkspaceOverview(): Promise<{
  users: UserProfile[];
  payments: PaymentRecord[];
  usagePeriods: UsagePeriodRecord[];
}> {
  const [usersSnap, paymentsSnap, usageSnap] = await Promise.all([
    getDocs(collection(db, 'users')),
    getDocs(collection(db, 'payment_records')),
    getDocs(collection(db, 'usage_periods')),
  ]);

  return {
    users: usersSnap.docs.map((d) => d.data() as UserProfile),
    payments: paymentsSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<PaymentRecord, 'id'>),
    })),
    usagePeriods: usageSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<UsagePeriodRecord, 'id'>),
    })),
  };
}

export async function adminUpdateUserSubscription(params: {
  uid: string;
  plan: PlanId;
  billingStatus: BillingStatus;
  billingCadence?: BillingCadence;
  paymentProvider?: 'paystack' | 'stripe' | 'manual';
  nextBillingDate?: string;
}): Promise<void> {
  const userRef = doc(db, 'users', params.uid);
  const path = `users/${params.uid}`;
  try {
    await updateDoc(userRef, {
      plan: params.plan,
      billingStatus: params.billingStatus,
      ...(params.billingCadence ? { billingCadence: params.billingCadence } : {}),
      ...(params.paymentProvider ? { paymentProvider: params.paymentProvider } : {}),
      ...(params.nextBillingDate ? { nextBillingDate: params.nextBillingDate.slice(0, 64) } : {}),
      updatedAt: serverTimestamp(),
    });

    // Also update current usage period allowances if a period doc exists (preserving current period usage!)
    const periodKey = getCurrentPeriodKey();
    const periodRef = doc(db, 'usage_periods', getUsagePeriodDocId(params.uid, periodKey));
    const periodSnap = await getDoc(periodRef);
    const defaults = getPlanDefaults(params.plan);
    if (periodSnap.exists()) {
      await updateDoc(periodRef, {
        planAtPeriodStart: params.plan,
        campaignLimit: defaults.campaignsPerMonth,
        regenerationLimit: defaults.regenerationsPerMonth,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminProvisionPaymentRecord(payment: PaymentRecord): Promise<void> {
  const paymentRef = doc(db, 'payment_records', payment.id);
  const path = `payment_records/${payment.id}`;
  try {
    if (payment.kind === 'subscription' && payment.planId) {
      const planId = (['starter', 'pro', 'agency', 'enterprise'].includes(payment.planId)
        ? payment.planId
        : 'pro') as PlanId;
      const nextDate = new Date();
      nextDate.setMonth(nextDate.getMonth() + (payment.cadence === 'annual' ? 12 : 1));
      await adminUpdateUserSubscription({
        uid: payment.userId,
        plan: planId,
        billingStatus: 'active',
        billingCadence: payment.cadence === 'annual' ? 'annual' : 'monthly',
        paymentProvider: payment.provider,
        nextBillingDate: nextDate.toISOString(),
      });
    } else if (payment.kind === 'credit_pack' && (payment.credits || 0) > 0) {
      const periodKey = getCurrentPeriodKey();
      const periodId = getUsagePeriodDocId(payment.userId, periodKey);
      const periodRef = doc(db, 'usage_periods', periodId);
      const snap = await getDoc(periodRef);
      const added = payment.credits || 0;
      if (snap.exists()) {
        const current = snap.data() as Omit<UsagePeriodRecord, 'id'>;
        await updateDoc(periodRef, {
          bonusCredits: current.bonusCredits + added,
          updatedAt: serverTimestamp(),
        });
      } else {
        const userSnap = await getDoc(doc(db, 'users', payment.userId));
        const userPlan = ((userSnap.data()?.plan as PlanId) || 'starter') as PlanId;
        const defaults = getPlanDefaults(userPlan);
        const bounds = getPeriodBounds();
        await setDoc(periodRef, {
          userId: payment.userId,
          periodKey,
          periodStart: bounds.periodStart,
          periodEnd: bounds.periodEnd,
          planAtPeriodStart: userPlan,
          campaignLimit: defaults.campaignsPerMonth,
          campaignsUsed: 0,
          campaignsReserved: 0,
          regenerationLimit: defaults.regenerationsPerMonth,
          regenerationsUsed: 0,
          bonusCredits: added,
          updatedAt: serverTimestamp(),
        });
      }
      await setDoc(doc(collection(db, 'usage_transactions')), {
        userId: payment.userId,
        periodKey,
        action: 'admin_credit_grant',
        delta: added,
        note: `Provisioned ${payment.provider} credit pack (${payment.reference})`.slice(0, 240),
        createdAt: serverTimestamp(),
      });
    }

    await updateDoc(paymentRef, {
      status: 'provisioned',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adminSavePlanConfig(config: Omit<PlanConfigRecord, 'updatedAt'>): Promise<void> {
  const path = `plan_configs/${config.id}`;
  try {
    await setDoc(doc(db, 'plan_configs', config.id), {
      ...config,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function adminSaveCreditPackage(pack: Omit<CreditPackageRecord, 'updatedAt'>): Promise<void> {
  const docId = sanitizeId(pack.id);
  const path = `credit_packages/${docId}`;
  try {
    await setDoc(doc(db, 'credit_packages', docId), {
      ...pack,
      id: docId,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
