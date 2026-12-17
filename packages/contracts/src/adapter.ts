import { z } from 'zod';

const ADAPTER_ID_PATTERN = /^[a-z][a-z0-9-]{1,30}$/;
const ENV_NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/;
const VOLUME_NAME_PATTERN = /^[a-z][a-z0-9-]*$/;
const MEMORY_LIMIT_PATTERN = /^\d+[mg]$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const LocalizedTextSchema = z.strictObject({
  en: z.string().min(1),
  vi: z.string().min(1),
});

const AdapterImageSchema = z
  .strictObject({
    repository: z.string().min(1),
    version: z.string().min(1).optional(),
    digest: z.string().min(1).optional(),
  })
  .refine((image) => (image.version !== undefined) !== (image.digest !== undefined), {
    message: 'exactly one of version or digest is required',
    path: ['version'],
  });

const AdapterPortSchema = z.strictObject({
  name: z.string().min(1),
  container: z.number().int().min(1).max(65535),
  protocol: z.enum(['tcp', 'udp']),
  default: z.number().int().min(1024).max(65535),
  publish: z.boolean(),
});

const AdapterVolumeSchema = z.strictObject({
  name: z.string().regex(VOLUME_NAME_PATTERN, 'must match ^[a-z][a-z0-9-]*$'),
  mountPath: z.string().min(1),
  purpose: z.enum(['server', 'data']),
});

const SettingOptionSchema = z.strictObject({
  value: z.string(),
  label: LocalizedTextSchema,
});

const AdapterSettingSchema = z.strictObject({
  key: z.string().min(1),
  type: z.enum(['string', 'integer', 'number', 'boolean', 'enum']),
  env: z.string().regex(ENV_NAME_PATTERN, 'must match ^[A-Z][A-Z0-9_]*$'),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  required: z.boolean().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  maxLength: z.number().int().min(0).optional(),
  options: z.array(SettingOptionSchema).optional(),
  label: LocalizedTextSchema,
  help: LocalizedTextSchema.optional(),
});

const AdapterSecretSchema = z.strictObject({
  key: z.string().min(1),
  env: z.string().regex(ENV_NAME_PATTERN, 'must match ^[A-Z][A-Z0-9_]*$'),
  generate: z
    .strictObject({
      length: z.number().int().min(8).max(64),
    })
    .optional(),
});

const AdapterStopSchema = z.strictObject({
  timeoutSeconds: z.number().int().min(1).max(600),
});

const AdapterReadinessSchema = z.strictObject({
  timeoutSeconds: z.number().int().min(10).max(3600),
});

const AdapterConsoleSchema = z.strictObject({
  stdin: z.boolean(),
});

const AdapterResourcesSchema = z.strictObject({
  minMemoryMb: z.number().int().min(0).optional(),
  recommendedMemoryMb: z.number().int().min(0).optional(),
  memoryLimit: z.string().regex(MEMORY_LIMIT_PATTERN, 'must match ^\\d+[mg]$').optional(),
});

const AdapterBackupsSchema = z.strictObject({
  gameBackupPaths: z.array(z.string().min(1)),
  savePaths: z.array(z.string().min(1)),
});

const AdapterSchedulesSchema = z.strictObject({
  restart: z
    .strictObject({
      recommendedTime: z.string().regex(TIME_PATTERN, 'must be a 24-hour HH:MM time'),
    })
    .optional(),
  updateCheck: z
    .strictObject({
      intervalMinutes: z.number().int().min(15).max(1440),
    })
    .optional(),
});

const ArgvSchema = z.array(z.string().min(1)).min(1);

const AdapterCommandsSchema = z.strictObject({
  updateCheck: ArgvSchema.optional(),
  players: ArgvSchema.optional(),
  announce: ArgvSchema.optional(),
});

export const AdapterManifest = z
  .strictObject({
    schemaVersion: z.literal(2),
    id: z.string().regex(ADAPTER_ID_PATTERN, 'must match ^[a-z][a-z0-9-]{1,30}$'),
    name: z.string().min(1),
    supportLevel: z.enum(['L0', 'L1', 'L2', 'L3']),
    image: AdapterImageSchema,
    env: z.record(z.string().regex(ENV_NAME_PATTERN, 'must match ^[A-Z][A-Z0-9_]*$'), z.string()).optional(),
    ports: z.array(AdapterPortSchema),
    volumes: z.array(AdapterVolumeSchema),
    settings: z.array(AdapterSettingSchema),
    secrets: z.array(AdapterSecretSchema),
    stop: AdapterStopSchema,
    readiness: AdapterReadinessSchema,
    console: AdapterConsoleSchema,
    resources: AdapterResourcesSchema.optional(),
    backups: AdapterBackupsSchema.optional(),
    schedules: AdapterSchedulesSchema.optional(),
    commands: AdapterCommandsSchema.optional(),
  })
  .superRefine((manifest, context) => {
    if (!manifest.volumes.some((volume) => volume.purpose === 'data')) {
      context.addIssue({
        code: 'custom',
        message: 'at least one volume with purpose "data" is required',
        path: ['volumes'],
      });
    }

    const envNames = new Map<string, string>();
    for (const name of Object.keys(manifest.env ?? {})) {
      envNames.set(name, `env.${name}`);
    }

    const settingKeys = new Set<string>();
    manifest.settings.forEach((setting, index) => {
      if (settingKeys.has(setting.key)) {
        context.addIssue({
          code: 'custom',
          message: `duplicate setting key "${setting.key}"`,
          path: ['settings', index, 'key'],
        });
      }
      settingKeys.add(setting.key);

      const usedBy = envNames.get(setting.env);
      if (usedBy !== undefined) {
        context.addIssue({
          code: 'custom',
          message: `environment variable "${setting.env}" is already used by ${usedBy}`,
          path: ['settings', index, 'env'],
        });
      } else {
        envNames.set(setting.env, `settings.${index}.env`);
      }
    });

    const secretKeys = new Set<string>();
    manifest.secrets.forEach((secret, index) => {
      if (secretKeys.has(secret.key)) {
        context.addIssue({
          code: 'custom',
          message: `duplicate secret key "${secret.key}"`,
          path: ['secrets', index, 'key'],
        });
      }
      secretKeys.add(secret.key);

      const usedBy = envNames.get(secret.env);
      if (usedBy !== undefined) {
        context.addIssue({
          code: 'custom',
          message: `environment variable "${secret.env}" is already used by ${usedBy}`,
          path: ['secrets', index, 'env'],
        });
      } else {
        envNames.set(secret.env, `secrets.${index}.env`);
      }
    });
  });

export type AdapterManifest = z.infer<typeof AdapterManifest>;

export const AdapterManifestSchema = AdapterManifest;
