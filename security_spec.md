# AdPilot AI Security Specification

## 1. Data Invariants
1. Every document in `users`, `clients`, `campaigns`, `generated_assets`, `meta_accounts`, and `google_accounts` belongs strictly to an authenticated, email-verified user (`request.auth.uid`).
2. `clients` cannot be created or listed by any user other than `userId == request.auth.uid`.
3. `campaigns` must reference an existing `clientId` owned by `request.auth.uid`.
4. `generated_assets` must reference an existing `campaignId` owned by `request.auth.uid`, and `assetType` must be one of `business_analysis`, `personas_strategy`, `ad_copy`, `creative_concepts`.
5. `meta_accounts` and `google_accounts` can only be read, created, or deleted by `userId == request.auth.uid`.
6. All `createdAt` and `updatedAt` timestamps must match `request.time`, and ownership (`userId`) and `createdAt` are immutable after creation.
7. Shadow/extra keys and oversized strings are rejected via strict `hasOnly` and `.size()` checks.

## 2. Dirty Dozen Adversarial Payloads
1. Unauthenticated read on `/clients/{id}` -> PERMISSION_DENIED
2. Cross-user read on `/clients/{otherUserClientId}` -> PERMISSION_DENIED
3. Unverified email write on `/clients/{id}` (`email_verified: false`) -> PERMISSION_DENIED
4. Identity spoofing on `/campaigns/{id}` (`userId: "victim_uid"`) -> PERMISSION_DENIED
5. Orphaned campaign referencing non-existent `clientId` -> PERMISSION_DENIED
6. Cross-tenant campaign referencing another user's `clientId` -> PERMISSION_DENIED
7. Shadow field injection on `/clients/{id}` (`{ ...valid, isAdmin: true }`) -> PERMISSION_DENIED
8. Resource poisoning on document ID (`id` > 128 chars or invalid chars) -> PERMISSION_DENIED
9. Timestamp spoofing on create (`createdAt: pastDate != request.time`) -> PERMISSION_DENIED
10. Immutable owner mutation on update (`userId` changed) -> PERMISSION_DENIED
11. Blanket list query without `userId == request.auth.uid` filter -> PERMISSION_DENIED
12. Invalid enum status injection on `/campaigns/{id}` (`status: "hacked"`) -> PERMISSION_DENIED
