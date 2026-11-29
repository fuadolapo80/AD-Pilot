/**
 * Payload-First Security TDD specification for AdPilot AI Firestore rules.
 * Designed for verification against Firebase Rules Emulator when running security tests.
 */
export const dirtyDozenPayloads = [
  { name: 'unauthenticated_read_clients', collection: 'clients', expected: 'PERMISSION_DENIED' },
  { name: 'cross_user_read_clients', collection: 'clients', expected: 'PERMISSION_DENIED' },
  { name: 'unverified_email_create_client', collection: 'clients', expected: 'PERMISSION_DENIED' },
  { name: 'self_upgrade_user_plan', collection: 'users', expected: 'PERMISSION_DENIED' },
  { name: 'usage_bonus_credits_tamper', collection: 'usage_periods', expected: 'PERMISSION_DENIED' },
  { name: 'usage_reserve_over_quota', collection: 'usage_periods', expected: 'PERMISSION_DENIED' },
  { name: 'cross_tenant_campaign_client', collection: 'campaigns', expected: 'PERMISSION_DENIED' },
  { name: 'token_field_injection_meta_account', collection: 'meta_accounts', expected: 'PERMISSION_DENIED' },
  { name: 'forged_provisioned_payment_record', collection: 'payment_records', expected: 'PERMISSION_DENIED' },
  { name: 'non_admin_update_plan_config', collection: 'plan_configs', expected: 'PERMISSION_DENIED' },
  { name: 'unverified_admin_email_spoof', collection: 'users', expected: 'PERMISSION_DENIED' },
  { name: 'shadow_field_injection_client', collection: 'clients', expected: 'PERMISSION_DENIED' },
] as const;
