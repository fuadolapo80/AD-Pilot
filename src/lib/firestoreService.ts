import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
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
  GeneratedAssetRecord,
  GeneratedAssetType,
  PersonasAndStrategy,
} from '../types/adpilot';

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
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
  status?: CampaignStatus;
}): Promise<string> {
  const ref = doc(collection(db, 'campaigns'));
  const path = `campaigns/${ref.id}`;
  try {
    await setDoc(ref, {
      userId: params.userId,
      clientId: params.clientId,
      clientName: params.clientName.trim().slice(0, 140),
      website: params.website.trim().slice(0, 500),
      objective: params.objective,
      budget: Math.max(100, Math.min(10_000_000, Number(params.budget))),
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
    status: CampaignStatus;
    metaCampaignId: string;
    googleCampaignId: string;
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
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        content: params.content,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        userId: params.userId,
        campaignId: params.campaignId,
        assetType: params.assetType,
        content: params.content,
        updatedAt: serverTimestamp(),
      });
    }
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

export async function saveConnectedAdAccount(
  platform: 'meta' | 'google',
  params: {
    userId: string;
    accountId: string;
    accountName: string;
    currency: string;
    encryptedToken: string;
  }
): Promise<void> {
  const col = platform === 'meta' ? 'meta_accounts' : 'google_accounts';
  const docId = sanitizeId(`${params.userId}_${params.accountId}`);
  const path = `${col}/${docId}`;
  const ref = doc(db, col, docId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        accountName: params.accountName.slice(0, 160),
        currency: params.currency.slice(0, 16),
        encryptedToken: params.encryptedToken.slice(0, 4096),
        connectedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        userId: params.userId,
        accountId: params.accountId.slice(0, 128),
        accountName: params.accountName.slice(0, 160),
        currency: params.currency.slice(0, 16),
        encryptedToken: params.encryptedToken.slice(0, 4096),
        connectedAt: serverTimestamp(),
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
