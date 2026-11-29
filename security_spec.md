# AdPilot AI Security Specification

## 1. Data Invariants
1. Every user-scoped document (`users`, `clients`, `campaigns`, `generated_assets`, `meta_accounts`, `google_accounts`, `usage_periods`, `usage_transactions`, `payment_records`) belongs strictly to an authenticated, email-verified user (`request.auth.uid`) or an authorized platform administrator (`isAdmin()`).
2. `users/{uid}.plan`, `billingStatus`, `billingCadence`, `paymentProvider`, and `nextBillingDate` can ONLY be modified by `isAdmin()`. Users cannot self-upgrade their own plan.
3. `usage_periods/{periodId}` enforces plan allowances dynamically against `users/{uid}.plan` on creation, forbids users from increasing `campaignLimit`, `regenerationLimit`, or `bonusCredits`, and restricts updates to strict `+1` / `-1` reservation, commit, release, or regeneration transitions bounded by remaining quota.
4. `meta_accounts` and `google_accounts` never store OAuth access tokens, refresh tokens, or encrypted token payloads in new writes. Tokens remain exclusively in the backend memory vault.
5. `payment_records` cannot be created by non-admins in `provisioned` state (must start at `verified_pending_admin_activation`), and only `isAdmin()` can update or provision records.
6. `plan_configs`, `credit_packages`, and `admins` are writable ONLY by `isAdmin()`.
7. All `createdAt` and `updatedAt` timestamps must match `request.time`, and ownership (`userId`) and `createdAt` are immutable.

## 2. Dirty Dozen Adversarial Payloads
1. Unauthenticated read on `/clients/{id}` -> PERMISSION_DENIED
2. Cross-user read on `/clients/{otherUserClientId}` -> PERMISSION_DENIED
3. Unverified email write on `/clients/{id}` (`email_verified: false`) -> PERMISSION_DENIED
4. Self-upgrade privilege escalation on `/users/{uid}` (`plan: "agency"`) -> PERMISSION_DENIED
5. Usage quota tamper on `/usage_periods/{periodId}` (`bonusCredits: 999` or `campaignLimit: 1000`) -> PERMISSION_DENIED
6. Quota bypass on `/usage_periods/{periodId}` (`campaignsReserved` incremented past `campaignLimit + bonusCredits`) -> PERMISSION_DENIED
7. Orphaned or cross-tenant campaign referencing another user's `clientId` -> PERMISSION_DENIED
8. Client writing `encryptedToken` into `/meta_accounts/{id}` -> PERMISSION_DENIED
9. Non-admin forging `/payment_records/{id}` with `status: "provisioned"` -> PERMISSION_DENIED
10. Non-admin modifying `/plan_configs/pro` pricing -> PERMISSION_DENIED
11. Unverified email spoofing admin email on `/users` list -> PERMISSION_DENIED
12. Shadow field injection on `/clients/{id}` (`{ ...valid, isAdmin: true }`) -> PERMISSION_DENIED
