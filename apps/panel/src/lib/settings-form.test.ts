import type { AdapterManifest } from '@gamewarden/contracts';
import { describe, expect, it } from 'vitest';

import fakeGameJson from '../../../../adapters/fake-game/adapter.json';
import palworldJson from '../../../../adapters/palworld/adapter.json';
import { createTranslator } from '../i18n/index.ts';
import {
  formModel,
  initialSettingValues,
  INSTANCE_NAME_PATTERN,
  isValidSecret,
  issuesToFieldErrors,
  manualSecrets,
  matchPortConflict,
  parseLeftoverResource,
  parsePortConflict,
  parsePortValue,
  publishedPorts,
  toPortRequestValues,
  toRequestValues,
  validateInstanceName,
  validateSettingValues,
} from './settings-form.ts';

const palworld = palworldJson as unknown as AdapterManifest;
const fakeGame = fakeGameJson as unknown as AdapterManifest;

const synthetic: AdapterManifest = {
  schemaVersion: 2,
  id: 'synthetic',
  name: 'Synthetic',
  supportLevel: 'L3',
  image: { repository: 'example/synthetic', version: '1.0.0' },
  ports: [
    { name: 'game', container: 9000, protocol: 'udp', default: 9000, publish: true },
    { name: 'admin', container: 9001, protocol: 'tcp', default: 9001, publish: false },
  ],
  volumes: [{ name: 'data', mountPath: '/data', purpose: 'data' }],
  settings: [
    {
      key: 'mode',
      type: 'enum',
      env: 'MODE',
      default: 'survival',
      label: { en: 'Mode', vi: 'Chế độ' },
      options: [
        { value: 'survival', label: { en: 'Survival', vi: 'Sinh tồn' } },
        { value: 'creative', label: { en: 'Creative', vi: 'Sáng tạo' } },
      ],
    },
    {
      key: 'apiKeyName',
      type: 'string',
      env: 'API_KEY_NAME',
      required: true,
      label: { en: 'API key name', vi: 'Tên khóa API' },
      help: { en: 'Shown to clients.', vi: 'Hiển thị cho máy khách.' },
    },
    {
      key: 'ratio',
      type: 'number',
      env: 'RATIO',
      default: 0.5,
      min: 0,
      max: 1,
      label: { en: 'Ratio', vi: 'Tỉ lệ' },
    },
    {
      key: 'announceJoins',
      type: 'boolean',
      env: 'ANNOUNCE_JOINS',
      label: { en: 'Announce joins', vi: 'Thông báo tham gia' },
    },
  ],
  secrets: [
    { key: 'joinPassword', env: 'JOIN_PASSWORD' },
    { key: 'adminPassword', env: 'ADMIN_PASSWORD', generate: { length: 16 } },
  ],
  stop: { timeoutSeconds: 10 },
  readiness: { timeoutSeconds: 60 },
  console: { stdin: false },
};

describe('formModel', () => {
  it('maps the Palworld settings to fields with types, defaults and bounds', () => {
    const fields = formModel(palworld, 'en');

    expect(fields.map((field) => field.key)).toEqual([
      'serverName',
      'serverDescription',
      'maxPlayers',
      'crossplayPlatforms',
      'backupSaveData',
    ]);
    expect(fields.find((field) => field.key === 'serverName')).toMatchObject({
      kind: 'text',
      label: 'Server name',
      default: 'GameWarden Palworld',
      maxLength: 64,
      required: false,
    });
    expect(fields.find((field) => field.key === 'maxPlayers')).toMatchObject({
      kind: 'number',
      integer: true,
      min: 1,
      max: 32,
      default: 8,
    });
    expect(fields.find((field) => field.key === 'backupSaveData')).toMatchObject({
      kind: 'switch',
      default: true,
      help: 'The game keeps rolling copies of the world inside the data volume.',
    });
  });

  it('uses Vietnamese labels and help when lang is vi', () => {
    const fields = formModel(palworld, 'vi');

    expect(fields.find((field) => field.key === 'serverName')?.label).toBe('Tên server');
    expect(fields.find((field) => field.key === 'maxPlayers')?.label).toBe('Số người chơi tối đa');
    expect(fields.find((field) => field.key === 'backupSaveData')?.help).toBe(
      'Game tự giữ các bản sao luân phiên của thế giới trong volume dữ liệu.',
    );
  });

  it('maps the fake-game settings with their range and defaults', () => {
    const fields = formModel(fakeGame, 'en');

    expect(fields).toHaveLength(4);
    expect(fields.find((field) => field.key === 'world')).toMatchObject({
      kind: 'text',
      label: 'World name',
      default: 'world',
    });
    expect(fields.find((field) => field.key === 'readyDelay')).toMatchObject({
      kind: 'number',
      integer: true,
      min: 0,
      max: 600,
      default: 2,
    });
    expect(fields.find((field) => field.key === 'tick')).toMatchObject({
      kind: 'number',
      integer: true,
      min: 1,
      max: 3600,
      default: 10,
    });
    expect(formModel(fakeGame, 'vi').find((field) => field.key === 'world')?.label).toBe('Tên thế giới');
  });

  it('maps enum options, required fields, non-integers, manual secrets and published ports', () => {
    const fields = formModel(synthetic, 'en');
    const mode = fields.find((field) => field.key === 'mode');
    const required = fields.find((field) => field.key === 'apiKeyName');
    const ratio = fields.find((field) => field.key === 'ratio');
    const announceJoins = fields.find((field) => field.key === 'announceJoins');

    expect(mode).toMatchObject({ kind: 'select', label: 'Mode', default: 'survival', required: false });
    expect(mode?.options).toEqual([
      { value: 'survival', label: 'Survival' },
      { value: 'creative', label: 'Creative' },
    ]);
    expect(required).toMatchObject({
      kind: 'text',
      label: 'API key name',
      help: 'Shown to clients.',
      default: undefined,
      required: true,
    });
    expect(ratio).toMatchObject({ kind: 'number', integer: false, min: 0, max: 1, default: 0.5 });
    expect(announceJoins).toMatchObject({ kind: 'switch', default: undefined, required: false });
    expect(formModel(synthetic, 'vi').find((field) => field.key === 'mode')?.options).toEqual([
      { value: 'survival', label: 'Sinh tồn' },
      { value: 'creative', label: 'Sáng tạo' },
    ]);
    expect(manualSecrets(synthetic).map((secret) => secret.key)).toEqual(['joinPassword']);
    expect(publishedPorts(synthetic).map((port) => port.name)).toEqual(['game']);
  });
});

describe('initialSettingValues', () => {
  it('starts from defaults and uses empty values for settings without a default', () => {
    const values = initialSettingValues(formModel(synthetic, 'en'));

    expect(values).toMatchObject({ mode: 'survival', apiKeyName: '', ratio: 0.5 });
    expect(values.announceJoins).toBeUndefined();
  });
});

describe('toRequestValues', () => {
  it('turns number-kind strings into finite numbers and leaves text strings alone', () => {
    const palworldFields = formModel(palworld, 'en');
    const syntheticFields = formModel(synthetic, 'en');

    expect(toRequestValues(palworldFields, { maxPlayers: '08', serverName: '08' })).toEqual({
      settings: { maxPlayers: 8, serverName: '08' },
      invalid: [],
    });
    expect(toRequestValues(syntheticFields, { ratio: '0.50' })).toEqual({
      settings: { ratio: 0.5 },
      invalid: [],
    });
    expect(toRequestValues(syntheticFields, { ratio: '1.' })).toEqual({
      settings: { ratio: 1 },
      invalid: [],
    });
  });

  it('reports non-finite number input as invalid instead of sending it', () => {
    const fields = formModel(palworld, 'en');

    for (const bad of ['-', 'abc', 'Infinity']) {
      expect(toRequestValues(fields, { maxPlayers: bad, serverName: 'world' })).toEqual({
        settings: { serverName: 'world' },
        invalid: ['maxPlayers'],
      });
    }
  });

  it('keeps zero and false while leaving out empty optional values', () => {
    const fields = formModel(synthetic, 'en');

    expect(
      toRequestValues(fields, {
        mode: '',
        ratio: 0,
        announceJoins: false,
        apiKeyName: undefined,
      }),
    ).toEqual({
      settings: { ratio: 0, announceJoins: false },
      invalid: [],
    });
    expect(toRequestValues(fields, { mode: '' })).toEqual({ settings: {}, invalid: [] });
  });

  it('leaves a boolean with no default out until the Operator changes it', () => {
    const fields = formModel(synthetic, 'en');
    const values = initialSettingValues(fields);

    expect(toRequestValues(fields, values).settings).not.toHaveProperty('announceJoins');
    expect(toRequestValues(fields, { ...values, announceJoins: false }).settings).toMatchObject({
      announceJoins: false,
    });
    expect(toRequestValues(fields, { ...values, announceJoins: true }).settings).toMatchObject({
      announceJoins: true,
    });
  });
});

describe('validateSettingValues', () => {
  const tEn = createTranslator('en');
  const tVi = createTranslator('vi');

  it('checks raw number strings before blur and reports numeric, integer and range errors', () => {
    const fields = formModel(palworld, 'en');

    expect(validateSettingValues(fields, { maxPlayers: '-' }, tEn)).toEqual({
      'settings.maxPlayers': tEn('create.numberInvalid'),
    });
    expect(validateSettingValues(fields, { maxPlayers: '0.50' }, tEn)).toEqual({
      'settings.maxPlayers': tEn('create.numberInteger'),
    });
    expect(validateSettingValues(fields, { maxPlayers: '0' }, tEn)).toEqual({
      'settings.maxPlayers': tEn('create.numberMin', { min: 1 }),
    });
    expect(validateSettingValues(fields, { maxPlayers: '33' }, tEn)).toEqual({
      'settings.maxPlayers': tEn('create.numberMax', { max: 32 }),
    });
    expect(validateSettingValues(fields, { maxPlayers: '08' }, tEn)).toEqual({});
    expect(validateSettingValues(fields, { maxPlayers: '1.' }, tEn)).toEqual({});
    expect(validateSettingValues(fields, { maxPlayers: '-' }, tVi)).toEqual({
      'settings.maxPlayers': tVi('create.numberInvalid'),
    });
  });

  it('checks fractional numbers against min and max', () => {
    const fields = formModel(synthetic, 'en');

    expect(validateSettingValues(fields, { apiKeyName: 'key', ratio: '-0.5' }, tEn)).toEqual({
      'settings.ratio': tEn('create.numberMin', { min: 0 }),
    });
    expect(validateSettingValues(fields, { apiKeyName: 'key', ratio: '1.5' }, tEn)).toEqual({
      'settings.ratio': tEn('create.numberMax', { max: 1 }),
    });
    expect(validateSettingValues(fields, { apiKeyName: 'key', ratio: '0.50' }, tEn)).toEqual({});
  });

  it('requires required fields and ignores empty optional number fields', () => {
    const fields = formModel(synthetic, 'en');

    expect(validateSettingValues(fields, { apiKeyName: '   ' }, tEn)).toEqual({
      'settings.apiKeyName': tEn('create.required'),
    });
    expect(validateSettingValues(fields, { apiKeyName: 'key', ratio: '' }, tEn)).toEqual({});
  });
});

describe('issuesToFieldErrors', () => {
  const knownPaths = ['name', 'settings.maxPlayers', 'settings.backupSaveData', 'ports.game', 'secrets.joinPassword'];

  it('maps known nested settings, ports and secrets paths to field error keys', () => {
    expect(
      issuesToFieldErrors(
        [
          { path: 'name', message: 'reserved' },
          { path: 'settings.maxPlayers', message: 'too big' },
          { path: 'settings.backupSaveData', message: 'must be a boolean' },
          { path: 'ports.game', message: 'unknown port' },
          { path: 'secrets.joinPassword', message: 'must be at least 8 characters' },
        ],
        knownPaths,
      ),
    ).toEqual({
      fields: {
        name: 'reserved',
        'settings.maxPlayers': 'too big',
        'settings.backupSaveData': 'must be a boolean',
        'ports.game': 'unknown port',
        'secrets.joinPassword': 'must be at least 8 characters',
      },
      form: [],
    });
  });

  it('keeps unknown and empty paths in form, even when other issues have fields', () => {
    expect(
      issuesToFieldErrors(
        [
          { path: 'memoryLimit', message: 'bad memory' },
          { path: 'name', message: 'reserved' },
          { path: 'adapterId', message: 'unknown adapter' },
          { path: 'settings.unknown', message: 'unknown setting' },
          { path: '', message: 'root problem' },
          { path: 'ports.game', message: 'unknown port' },
        ],
        new Set(knownPaths),
      ),
    ).toEqual({
      fields: { name: 'reserved', 'ports.game': 'unknown port' },
      form: ['bad memory', 'unknown adapter', 'unknown setting', 'root problem'],
    });
  });

  it('never drops an empty path when it is the only issue', () => {
    expect(issuesToFieldErrors([{ path: '', message: 'Invalid request' }], knownPaths)).toEqual({
      fields: {},
      form: ['Invalid request'],
    });
  });
});

describe('validateInstanceName', () => {
  it('accepts names matching the instance pattern', () => {
    expect(validateInstanceName('pal-one')).toBeNull();
    expect(validateInstanceName('a1-')).toBeNull();
    expect(validateInstanceName('a'.repeat(32))).toBeNull();
    expect(INSTANCE_NAME_PATTERN.test('pal-one')).toBe(true);
  });

  it('reports empty, malformed and reserved names', () => {
    expect(validateInstanceName('')).toBe('required');
    expect(validateInstanceName('ab')).toBe('pattern');
    expect(validateInstanceName('Bad-Name')).toBe('pattern');
    expect(validateInstanceName('-bad')).toBe('pattern');
    expect(validateInstanceName('a'.repeat(33))).toBe('pattern');
    expect(validateInstanceName('new')).toBe('reserved');
  });
});

describe('isValidSecret', () => {
  it('allows empty (unset) or at least eight characters', () => {
    expect(isValidSecret('')).toBe(true);
    expect(isValidSecret('1234567')).toBe(false);
    expect(isValidSecret('12345678')).toBe(true);
  });
});

describe('ports', () => {
  it('only sends typed ports that are integers from 1 to 65535', () => {
    expect(toPortRequestValues({ game: '', admin: undefined, other: null })).toEqual({});
    expect(toPortRequestValues({ game: 27900 })).toEqual({ game: 27900 });
    expect(toPortRequestValues({ game: '27901' })).toEqual({ game: 27901 });
    expect(toPortRequestValues({ game: 'abc', other: 0, high: 70000, decimal: 1.5 })).toEqual({});
  });

  it('parses a typed port value or leaves it undefined when empty or out of range', () => {
    expect(parsePortValue('')).toBeUndefined();
    expect(parsePortValue(undefined)).toBeUndefined();
    expect(parsePortValue(27900)).toBe(27900);
    expect(parsePortValue('27901')).toBe(27901);
    expect(parsePortValue(0)).toBeUndefined();
    expect(parsePortValue(65536)).toBeUndefined();
    expect(parsePortValue(1.5)).toBeUndefined();
    expect(parsePortValue('abc')).toBeUndefined();
  });

  it('maps a port-conflict to the published port whose number and protocol match', () => {
    const details = { port: 9002, protocol: 'udp', holder: 'pal-one' };

    expect(matchPortConflict(synthetic, { game: 9002 }, details)).toMatchObject({
      key: 'ports.game',
      name: 'game',
      port: 9002,
      protocol: 'udp',
      holder: 'pal-one',
    });
    expect(matchPortConflict(synthetic, { game: 9002 }, { ...details, protocol: 'tcp' })).toBeUndefined();
    expect(matchPortConflict(synthetic, { game: 9003 }, details)).toBeUndefined();
    expect(
      matchPortConflict(synthetic, { admin: 9001 }, { port: 9001, protocol: 'tcp', holder: 'other' }),
    ).toBeUndefined();
    expect(matchPortConflict(synthetic, { game: 9002 }, null)).toBeUndefined();
    expect(parsePortConflict({ port: 9002, protocol: 'udp', holder: 'pal-one' })).toEqual(details);
    expect(parsePortConflict({ port: '9002', protocol: 'udp', holder: 'pal-one' })).toBeUndefined();
  });
});

describe('parseLeftoverResource', () => {
  it('reads the leftover kind and name of a name-taken error, and nothing else', () => {
    expect(parseLeftoverResource({ kind: 'volume', resource: 'gw-main-pal-data' })).toEqual({
      kind: 'volume',
      resource: 'gw-main-pal-data',
    });
    expect(parseLeftoverResource({ kind: 'network', resource: 'x' })).toBeUndefined();
    expect(parseLeftoverResource({ kind: 'volume' })).toBeUndefined();
    expect(parseLeftoverResource(undefined)).toBeUndefined();
  });
});
