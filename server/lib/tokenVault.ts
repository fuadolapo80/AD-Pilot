import crypto from 'node:crypto';
import { decryptSecret, encryptSecret } from './crypto.ts';

export interface MetaPageSummary {
  pageId: string;
  pageName: string;
  instagramActorId?: string;
  instagramUsername?: string;
}

export interface DiscoveredMetaAccount {
  accountId: string;
  accountName: string;
  currency: string;
  accountStatus: string;
  businessName?: string;
}

export interface DiscoveredGoogleAccount {
  accountId: string;
  accountName: string;
  currency: string;
  isManager: boolean;
  loginCustomerId?: string;
}

interface DiscoverySession {
  id: string;
  uid: string;
  provider: 'meta' | 'google';
  encryptedTokenBundle: string;
  expiresAt: number;
  metaAccounts?: DiscoveredMetaAccount[];
  metaPages?: MetaPageSummary[];
  googleAccounts?: DiscoveredGoogleAccount[];
  tokenExpiresAt?: number;
}

interface VaultEntry {
  uid: string;
  provider: 'meta' | 'google';
  accountId: string;
  encryptedTokenBundle: string;
  tokenExpiresAt?: number;
  loginCustomerId?: string;
  updatedAt: number;
}

const discoverySessions = new Map<string, DiscoverySession>();
const accountVault = new Map<string, VaultEntry>();

function vaultKey(uid: string, provider: 'meta' | 'google', accountId: string): string {
  return `${uid}::${provider}::${accountId}`;
}

function purgeExpiredDiscoverySessions(): void {
  const now = Date.now();
  for (const [id, session] of discoverySessions.entries()) {
    if (session.expiresAt <= now) {
      discoverySessions.delete(id);
    }
  }
}

export function createDiscoverySession(params: {
  uid: string;
  provider: 'meta' | 'google';
  tokenBundle: Record<string, unknown>;
  tokenExpiresAt?: number;
  metaAccounts?: DiscoveredMetaAccount[];
  metaPages?: MetaPageSummary[];
  googleAccounts?: DiscoveredGoogleAccount[];
}): string {
  purgeExpiredDiscoverySessions();
  const id = crypto.randomBytes(24).toString('base64url');
  discoverySessions.set(id, {
    id,
    uid: params.uid,
    provider: params.provider,
    encryptedTokenBundle: encryptSecret(JSON.stringify(params.tokenBundle)),
    expiresAt: Date.now() + 10 * 60 * 1000,
    tokenExpiresAt: params.tokenExpiresAt,
    metaAccounts: params.metaAccounts,
    metaPages: params.metaPages,
    googleAccounts: params.googleAccounts,
  });
  return id;
}

export function getDiscoverySession(
  id: string,
  uid: string,
  provider: 'meta' | 'google'
): DiscoverySession | null {
  purgeExpiredDiscoverySessions();
  const session = discoverySessions.get(id);
  if (!session || session.uid !== uid || session.provider !== provider) {
    return null;
  }
  return session;
}

export function deleteDiscoverySession(id: string): void {
  discoverySessions.delete(id);
}

export function storeAccountTokenInVault(params: {
  uid: string;
  provider: 'meta' | 'google';
  accountId: string;
  tokenBundle: Record<string, unknown>;
  tokenExpiresAt?: number;
  loginCustomerId?: string;
}): void {
  accountVault.set(vaultKey(params.uid, params.provider, params.accountId), {
    uid: params.uid,
    provider: params.provider,
    accountId: params.accountId,
    encryptedTokenBundle: encryptSecret(JSON.stringify(params.tokenBundle)),
    tokenExpiresAt: params.tokenExpiresAt,
    loginCustomerId: params.loginCustomerId,
    updatedAt: Date.now(),
  });
}

export function getAccountTokenFromVault<T = Record<string, unknown>>(params: {
  uid: string;
  provider: 'meta' | 'google';
  accountId: string;
}): { tokenBundle: T; tokenExpiresAt?: number; loginCustomerId?: string } | null {
  const entry = accountVault.get(vaultKey(params.uid, params.provider, params.accountId));
  if (!entry) return null;
  const parsed = JSON.parse(decryptSecret(entry.encryptedTokenBundle)) as T;
  return {
    tokenBundle: parsed,
    tokenExpiresAt: entry.tokenExpiresAt,
    loginCustomerId: entry.loginCustomerId,
  };
}

export function removeAccountTokenFromVault(params: {
  uid: string;
  provider: 'meta' | 'google';
  accountId: string;
}): void {
  accountVault.delete(vaultKey(params.uid, params.provider, params.accountId));
}

export function getUserVaultStatus(uid: string): {
  meta: Record<string, { active: boolean; tokenExpiresAt?: number; expired: boolean }>;
  google: Record<string, { active: boolean; tokenExpiresAt?: number; expired: boolean }>;
} {
  const now = Date.now();
  const meta: Record<string, { active: boolean; tokenExpiresAt?: number; expired: boolean }> = {};
  const google: Record<string, { active: boolean; tokenExpiresAt?: number; expired: boolean }> = {};

  for (const entry of accountVault.values()) {
    if (entry.uid !== uid) continue;
    const expired = Boolean(entry.tokenExpiresAt && entry.tokenExpiresAt <= now);
    const info = {
      active: true,
      tokenExpiresAt: entry.tokenExpiresAt,
      expired,
    };
    if (entry.provider === 'meta') {
      meta[entry.accountId] = info;
    } else {
      google[entry.accountId] = info;
    }
  }
  return { meta, google };
}

export function readSessionTokenBundle<T = Record<string, unknown>>(session: DiscoverySession): T {
  return JSON.parse(decryptSecret(session.encryptedTokenBundle)) as T;
}
