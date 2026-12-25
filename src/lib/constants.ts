export const APP_NAME = 'ChatGPT Code-to-Cloud Bridge' as const;
export const APP_SHORT_NAME = 'CBP Bridge' as const;
export const APP_VERSION = '1.0.0' as const;

export const PROTOCOL_NAME = 'Code Bridge Package' as const;
export const PROTOCOL_CODE = 'CBP' as const;
export const PROTOCOL_VERSION = '1.0' as const;

export const CURRENT_PHASE = {
  number: 8,
  total: 8,
  name: 'Final Integration, Security Audit & Release',
  status: 'Release Candidate',
  nextPhase: 'Production Deployment & Live Verification',
} as const;

export const PLANNED_OPERATIONS = [
  'CREATE',
  'REPLACE',
  'PATCH',
  'APPEND',
  'DELETE',
] as const;

export type PlannedOperation = (typeof PLANNED_OPERATIONS)[number];

export const PIPELINE_STAGES = [
  'ChatGPT',
  'Clipboard',
  'CBP Parser',
  'Validation',
  'File Manager',
  'GitHub',
  'Build/Test',
  'Deployment',
] as const;
