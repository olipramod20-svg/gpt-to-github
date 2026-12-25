import { z } from 'zod';
import { CBP_LIMITS, CBP_OPERATIONS, CBP_PROTOCOL, CBP_SUPPORTED_VERSIONS } from './types';

const BUNDLE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const PROJECT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const REPOSITORY_PATTERN =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

export const cbpOperationSchema = z.enum(CBP_OPERATIONS);

export const cbpHeaderSchema = z.object({
  protocol: z.literal(CBP_PROTOCOL, {
    errorMap: () => ({ message: `PROTOCOL must be "${CBP_PROTOCOL}".` }),
  }),
  protocolVersion: z.enum(CBP_SUPPORTED_VERSIONS, {
    errorMap: () => ({
      message: `Unsupported PROTOCOL_VERSION. Supported versions: ${CBP_SUPPORTED_VERSIONS.join(', ')}.`,
    }),
  }),
  bundleId: z
    .string()
    .min(
      CBP_LIMITS.MIN_BUNDLE_ID_LENGTH,
      `BUNDLE_ID must be at least ${CBP_LIMITS.MIN_BUNDLE_ID_LENGTH} characters.`
    )
    .max(
      CBP_LIMITS.MAX_BUNDLE_ID_LENGTH,
      `BUNDLE_ID must be at most ${CBP_LIMITS.MAX_BUNDLE_ID_LENGTH} characters.`
    )
    .regex(
      BUNDLE_ID_PATTERN,
      'BUNDLE_ID must start with an alphanumeric character and contain only letters, numbers, dots, underscores, or hyphens.'
    ),
  projectId: z
    .string()
    .min(
      CBP_LIMITS.MIN_PROJECT_ID_LENGTH,
      `PROJECT_ID must be at least ${CBP_LIMITS.MIN_PROJECT_ID_LENGTH} characters.`
    )
    .max(
      CBP_LIMITS.MAX_PROJECT_ID_LENGTH,
      `PROJECT_ID must be at most ${CBP_LIMITS.MAX_PROJECT_ID_LENGTH} characters.`
    )
    .regex(
      PROJECT_ID_PATTERN,
      'PROJECT_ID must start with an alphanumeric character and contain only letters, numbers, dots, underscores, or hyphens.'
    ),
  projectName: z
    .string()
    .min(CBP_LIMITS.MIN_PROJECT_NAME_LENGTH, 'PROJECT_NAME must not be empty.')
    .max(
      CBP_LIMITS.MAX_PROJECT_NAME_LENGTH,
      `PROJECT_NAME must be at most ${CBP_LIMITS.MAX_PROJECT_NAME_LENGTH} characters.`
    )
    .refine(
      (val) => !/[\x00-\x1f\x7f]/.test(val),
      'PROJECT_NAME contains invalid control characters.'
    ),
  repository: z
    .string()
    .max(
      CBP_LIMITS.MAX_REPO_LENGTH,
      `REPOSITORY must be at most ${CBP_LIMITS.MAX_REPO_LENGTH} characters.`
    )
    .regex(
      REPOSITORY_PATTERN,
      'REPOSITORY must follow the "owner/repository" format.'
    )
    .refine(
      (val) => {
        const [, repo] = val.split('/');
        return repo !== '.' && repo !== '..' && !repo.endsWith('.git');
      },
      'REPOSITORY contains an invalid repository name.'
    ),
  branch: z
    .string()
    .min(1, 'BRANCH must not be empty.')
    .max(
      CBP_LIMITS.MAX_BRANCH_LENGTH,
      `BRANCH must be at most ${CBP_LIMITS.MAX_BRANCH_LENGTH} characters.`
    )
    .regex(
      BRANCH_PATTERN,
      'BRANCH must contain only letters, numbers, dots, underscores, hyphens, or slashes.'
    )
    .refine(
      (val) =>
        !val.includes('..') &&
        !val.includes('//') &&
        !val.endsWith('/') &&
        !val.endsWith('.') &&
        !val.endsWith('.lock'),
      'BRANCH format is invalid for Git references.'
    ),
  publish: z.boolean({
    errorMap: () => ({ message: 'PUBLISH must be "true" or "false".' }),
  }),
});

export const cbpPatchInstructionSchema = z.object({
  match: z.string().min(1, 'PATCH match block must not be empty.'),
  replace: z.string(),
});

export const cbpFileEntrySchema = z
  .object({
    path: z.string().min(1, 'PATH must not be empty.'),
    operation: cbpOperationSchema,
    content: z.string().optional(),
    patch: cbpPatchInstructionSchema.optional(),
    contentBytes: z
      .number()
      .int()
      .nonnegative()
      .max(
        CBP_LIMITS.MAX_FILE_CONTENT_BYTES,
        `File content exceeds maximum size of ${CBP_LIMITS.MAX_FILE_CONTENT_BYTES} bytes.`
      ),
  })
  .superRefine((file, ctx) => {
    if (file.operation === 'DELETE') {
      if (file.content !== undefined || file.patch !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'DELETE operations must not include a content block.',
        });
      }
      return;
    }

    if (file.operation === 'PATCH') {
      if (!file.patch) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'PATCH operations require explicit match and replace instructions.',
        });
      }
      return;
    }

    if (file.content === undefined || file.content.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${file.operation} operations require non-empty content.`,
      });
    }
  });

export const cbpPackageSchema = cbpHeaderSchema.extend({
  files: z
    .array(cbpFileEntrySchema)
    .min(1, 'Package must contain at least one file entry.')
    .max(
      CBP_LIMITS.MAX_FILES,
      `Package exceeds maximum of ${CBP_LIMITS.MAX_FILES} files.`
    ),
  totalBytes: z
    .number()
    .int()
    .nonnegative()
    .max(
      CBP_LIMITS.MAX_PACKAGE_BYTES,
      `Package exceeds maximum size of ${CBP_LIMITS.MAX_PACKAGE_BYTES} bytes.`
    ),
});
