import { z } from 'zod';
import { CBP_LIMITS } from '../../src/lib/cbp';

export const cbpValidateRequestSchema = z.object({
  rawPackage: z
    .string()
    .min(1, 'rawPackage must not be empty.')
    .max(CBP_LIMITS.MAX_PACKAGE_BYTES, 'Package exceeds maximum allowed size.'),
});

export const changePlanMetadataSchema = z.object({
  bundleId: z.string().min(3).max(100),
  projectId: z.string().min(2).max(80),
  projectName: z.string().min(1).max(120),
  repository: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/),
  branch: z.string().min(1).max(120),
  fileCount: z.number().int().min(1).max(CBP_LIMITS.MAX_FILES),
  publishRequested: z.boolean(),
  status: z.enum(['PREPARED', 'APPROVED', 'CANCELLED']),
});

export const userSettingsUpdateSchema = z.object({
  defaultBranch: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/),
  requireExplicitConfirm: z.boolean(),
});
