import { z } from 'zod';

const ADAPTER_ID_PATTERN = /^[a-z][a-z0-9-]{1,30}$/;
const ENV_NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/;
const VOLUME_NAME_PATTERN = /^[a-z][a-z0-9-]*$/;
const MEMORY_LIMIT_PATTERN = /^\d+[mg]$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const LocalizedTextSchema = z.strictObject({
  en: z.string().min(1).meta({ description: 'English text.' }),
  vi: z.string().min(1).meta({ description: 'Vietnamese text.' }),
});

const RepositorySchema = z.string().min(1).meta({ description: 'Image repository.' });

const AdapterImageSchema = z
  .union([
    z.strictObject({
      repository: RepositorySchema,
      version: z.string().min(1).meta({ description: 'Pinned image version.' }),
    }),
    z.strictObject({
      repository: RepositorySchema,
      digest: z.string().min(1).meta({ description: 'Pinned image digest.' }),
    }),
  ])
  .meta({ description: 'Container image repository and pinned version or digest.' });

const AdapterPortSchema = z
  .strictObject({
    name: z.string().min(1).meta({ description: 'Port name used by instance settings.' }),
    container: z.number().int().min(1).max(65535).meta({ description: 'Port inside the container.' }),
    protocol: z.enum(['tcp', 'udp']).meta({ description: 'Transport protocol of the port.' }),
    default: z.number().int().min(1024).max(65535).meta({ description: 'Default host port.' }),
    publish: z.boolean().meta({ description: 'Whether the host port is published.' }),
  })
  .meta({ description: 'A port the game server exposes.' });

const AdapterVolumeSchema = z
  .strictObject({
    name: z.string().regex(VOLUME_NAME_PATTERN, 'must match ^[a-z][a-z0-9-]*$').meta({
      description: 'Volume name.',
    }),
    mountPath: z.string().min(1).meta({ description: 'Path inside the container where the volume is mounted.' }),
    purpose: z.enum(['server', 'data']).meta({ description: 'What the volume holds.' }),
  })
  .meta({ description: 'A volume mounted into the game container.' });

const SettingOptionSchema = z
  .strictObject({
    value: z.string().meta({ description: 'Stored value of the option.' }),
    label: LocalizedTextSchema.meta({ description: 'Option label shown to users.' }),
  })
  .meta({ description: 'A choice of an enum setting.' });

const AdapterSettingSchema = z
  .strictObject({
    key: z.string().min(1).meta({ description: 'Stable setting key.' }),
    type: z
      .enum(['string', 'integer', 'number', 'boolean', 'enum'])
      .meta({ description: 'Kind of value the setting accepts.' }),
    env: z
      .string()
      .regex(ENV_NAME_PATTERN, 'must match ^[A-Z][A-Z0-9_]*$')
      .meta({ description: 'Environment variable the setting sets.' }),
    default: z
      .union([z.string(), z.number(), z.boolean()])
      .meta({ description: 'Value when the setting is not set.' })
      .optional(),
    required: z.boolean().meta({ description: 'Whether the setting must be set.' }).optional(),
    min: z.number().meta({ description: 'Lowest allowed value.' }).optional(),
    max: z.number().meta({ description: 'Highest allowed value.' }).optional(),
    maxLength: z.number().int().min(0).meta({ description: 'Longest allowed text.' }).optional(),
    options: z.array(SettingOptionSchema).meta({ description: 'Choices of an enum setting.' }).optional(),
    label: LocalizedTextSchema.meta({ description: 'Setting label shown to users.' }),
    help: LocalizedTextSchema.meta({ description: 'Help text shown to users.' }).optional(),
  })
  .superRefine((setting, context) => {
    if (setting.type === 'enum' && (setting.options === undefined || setting.options.length === 0)) {
      context.addIssue({
        code: 'custom',
        message: 'enum settings require at least one option',
        path: ['options'],
      });
    }

    if (setting.default !== undefined) {
      let defaultMatchesType: boolean;
      switch (setting.type) {
        case 'integer':
          defaultMatchesType = typeof setting.default === 'number' && Number.isInteger(setting.default);
          break;
        case 'number':
          defaultMatchesType = typeof setting.default === 'number';
          break;
        case 'boolean':
          defaultMatchesType = typeof setting.default === 'boolean';
          break;
        case 'string':
          defaultMatchesType = typeof setting.default === 'string';
          break;
        case 'enum':
          defaultMatchesType =
            typeof setting.default === 'string' &&
            (setting.options ?? []).some((option) => option.value === setting.default);
          break;
      }

      if (!defaultMatchesType) {
        context.addIssue({
          code: 'custom',
          message: `default must match type "${setting.type}"`,
          path: ['default'],
        });
      }

      if (typeof setting.default === 'number') {
        if (setting.min !== undefined && setting.default < setting.min) {
          context.addIssue({
            code: 'custom',
            message: `default must be at least ${setting.min}`,
            path: ['default'],
          });
        }
        if (setting.max !== undefined && setting.default > setting.max) {
          context.addIssue({
            code: 'custom',
            message: `default must be at most ${setting.max}`,
            path: ['default'],
          });
        }
      }
    }
  })
  .meta({ description: 'A setting the Operator can change for an instance.' });

const AdapterSecretSchema = z
  .strictObject({
    key: z.string().min(1).meta({ description: 'Stable secret key.' }),
    env: z
      .string()
      .regex(ENV_NAME_PATTERN, 'must match ^[A-Z][A-Z0-9_]*$')
      .meta({ description: 'Environment variable the secret sets.' }),
    generate: z
      .strictObject({
        length: z.number().int().min(8).max(64).meta({ description: 'Length of the generated secret.' }),
      })
      .meta({ description: 'How Core generates the secret.' })
      .optional(),
  })
  .meta({ description: 'A secret generated or entered for an instance.' });

const AdapterStopSchema = z
  .strictObject({
    timeoutSeconds: z
      .number()
      .int()
      .min(1)
      .max(600)
      .meta({ description: 'Grace period before Core kills the container.' }),
  })
  .meta({ description: 'How long the container may take to stop.' });

const AdapterReadinessSchema = z
  .strictObject({
    timeoutSeconds: z.number().int().min(10).max(3600).meta({ description: 'Time allowed to become ready.' }),
  })
  .meta({ description: 'How long starting may last before it fails.' });

const AdapterConsoleSchema = z
  .strictObject({
    stdin: z.boolean().meta({ description: 'Whether the game reads commands from stdin.' }),
  })
  .meta({ description: 'Console behavior of the game server.' });

const AdapterResourcesSchema = z
  .strictObject({
    minMemoryMb: z.number().int().min(0).meta({ description: 'Minimum memory for the game to run.' }).optional(),
    recommendedMemoryMb: z
      .number()
      .int()
      .min(0)
      .meta({ description: 'Memory recommended for a good experience.' })
      .optional(),
    memoryLimit: z
      .string()
      .regex(MEMORY_LIMIT_PATTERN, 'must match ^\\d+[mg]$')
      .meta({ description: 'Default container memory limit.' })
      .optional(),
  })
  .meta({ description: 'Memory guidance and default limit.' });

const AdapterBackupsSchema = z
  .strictObject({
    gameBackupPaths: z
      .array(z.string().min(1))
      .meta({ description: 'Paths of backups the game makes, relative to the data volume.' }),
    savePaths: z.array(z.string().min(1)).meta({ description: 'Paths of world saves, relative to the data volume.' }),
  })
  .meta({ description: 'Where the game stores backups and saves.' });

const AdapterSchedulesSchema = z
  .strictObject({
    restart: z
      .strictObject({
        recommendedTime: z
          .string()
          .regex(TIME_PATTERN, 'must be a 24-hour HH:MM time')
          .meta({ description: 'Suggested daily restart time.' }),
      })
      .meta({ description: 'Recommended daily restart.' })
      .optional(),
    updateCheck: z
      .strictObject({
        intervalMinutes: z
          .number()
          .int()
          .min(15)
          .max(1440)
          .meta({ description: 'Suggested minutes between update checks.' }),
      })
      .meta({ description: 'Recommended update check interval.' })
      .optional(),
  })
  .meta({ description: 'Recommended schedules for the instance.' });

function argv(description: string) {
  return z.array(z.string().min(1)).min(1).meta({ description });
}

const AdapterCommandsSchema = z
  .strictObject({
    updateCheck: argv('Command to check for an update.').optional(),
    players: argv('Command to list online players.').optional(),
    announce: argv('Command to announce a message.').optional(),
  })
  .meta({ description: 'Image commands Core may run with exec.' });

export const AdapterManifestSchema = z
  .strictObject({
    schemaVersion: z.literal(2).meta({ description: 'Manifest format version.' }),
    id: z
      .string()
      .regex(ADAPTER_ID_PATTERN, 'must match ^[a-z][a-z0-9-]{1,30}$')
      .meta({ description: 'Game id, matching its folder or local file name.' }),
    name: z.string().min(1).meta({ description: 'Display name shown to users.' }),
    supportLevel: z.enum(['L0', 'L1', 'L2', 'L3']).meta({ description: 'How far GameWarden supports the game.' }),
    image: AdapterImageSchema,
    env: z
      .record(z.string().regex(ENV_NAME_PATTERN, 'must match ^[A-Z][A-Z0-9_]*$'), z.string())
      .meta({ description: 'Constant environment variables set on every instance.' })
      .optional(),
    ports: z.array(AdapterPortSchema).meta({ description: 'Ports the game server exposes.' }),
    volumes: z.array(AdapterVolumeSchema).meta({ description: 'Volumes mounted into the game container.' }),
    settings: z.array(AdapterSettingSchema).meta({ description: 'Settings the Operator can change for an instance.' }),
    secrets: z.array(AdapterSecretSchema).meta({ description: 'Secrets generated or entered for an instance.' }),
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

    const secretKeys = new Set(manifest.secrets.map((secret) => secret.key));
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

      if (secretKeys.has(setting.key)) {
        context.addIssue({
          code: 'custom',
          message: `setting key "${setting.key}" conflicts with a secret key`,
          path: ['settings', index, 'key'],
        });
      }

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

    const seenSecretKeys = new Set<string>();
    manifest.secrets.forEach((secret, index) => {
      if (seenSecretKeys.has(secret.key)) {
        context.addIssue({
          code: 'custom',
          message: `duplicate secret key "${secret.key}"`,
          path: ['secrets', index, 'key'],
        });
      }
      seenSecretKeys.add(secret.key);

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
  })
  .meta({ description: 'GameWarden adapter manifest.' });

export type AdapterManifest = z.infer<typeof AdapterManifestSchema>;
