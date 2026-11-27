/**
 * Payload-First Security TDD specification for AdPilot AI Firestore rules.
 * Designed for verification against Firebase Rules Emulator when running security tests.
 */
export const dirtyDozenPayloads = [
  { name: 'unauthenticated_read_clients', collection: 'clients', expected: 'PERMISSION_DENIED' },
  { name: 'cross_user_read_clients', collection: 'clients', expected: 'PERMISSION_DENIED' },
  { name: 'unverified_email_create_client', collection: 'clients', expected: 'PERMISSION_DENIED' },
  { name: 'identity_spoof_create_campaign', collection: 'campaigns', expected: 'PERMISSION_DENIED' },
  { name: 'orphaned_campaign_missing_client', collection: 'campaigns', expected: 'PERMISSION_DENIED' },
  { name: 'cross_tenant_campaign_client', collection: 'campaigns', expected: 'PERMISSION_DENIED' },
  { name: 'shadow_field_injection_client', collection: 'clients', expected: 'PERMISSION_DENIED' },
  { name: 'oversized_id_poisoning', collection: 'clients', expected: 'PERMISSION_DENIED' },
  { name: 'timestamp_spoof_create', collection: 'clients', expected: 'PERMISSION_DENIED' },
  { name: 'immutable_userid_mutation', collection: 'campaigns', expected: 'PERMISSION_DENIED' },
  { name: 'blanket_list_without_owner_filter', collection: 'campaigns', expected: 'PERMISSION_DENIED' },
  { name: 'invalid_campaign_status_enum', collection: 'campaigns', expected: 'PERMISSION_DENIED' },
] as const;
