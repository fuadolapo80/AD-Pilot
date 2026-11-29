import crypto from 'node:crypto';
import { signOAuthState, verifyOAuthState } from './crypto.ts';

interface RunSession {
  runId: string;
  uid: string;
  createdAt: number;
  stagesCompleted: Set<'analyze' | 'strategy' | 'copy'>;
}

const activeRuns = new Map<string, RunSession>();

function purgeOldRuns(): void {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, run] of activeRuns.entries()) {
    if (run.createdAt < cutoff) {
      activeRuns.delete(id);
    }
  }
}

export function issueCampaignRunToken(uid: string): { runId: string; runToken: string } {
  purgeOldRuns();
  const runId = crypto.randomBytes(16).toString('base64url');
  activeRuns.set(runId, {
    runId,
    uid,
    createdAt: Date.now(),
    stagesCompleted: new Set(),
  });
  const runToken = signOAuthState({ runId, uid, ts: Date.now() });
  return { runId, runToken };
}

export function validateCampaignRunToken(
  runToken: string | undefined,
  uid: string,
  stage: 'analyze' | 'strategy' | 'copy'
): { valid: boolean; reason?: string } {
  if (!runToken) {
    // Allow direct API invocation if no run token passed, while still authenticating UID
    return { valid: true };
  }
  try {
    const payload = verifyOAuthState<{ runId: string; uid: string; ts: number }>(runToken);
    if (payload.uid !== uid || Date.now() - payload.ts > 30 * 60 * 1000) {
      return { valid: false, reason: 'Campaign generation run token expired or invalid.' };
    }
    const session = activeRuns.get(payload.runId);
    if (session) {
      session.stagesCompleted.add(stage);
      if (stage === 'copy') {
        activeRuns.delete(payload.runId);
      }
    }
    return { valid: true };
  } catch {
    return { valid: false, reason: 'Invalid campaign generation run token signature.' };
  }
}
