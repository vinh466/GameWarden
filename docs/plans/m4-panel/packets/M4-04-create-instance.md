# M4-04: Create a server

- **Milestone:** [M4](../plan.md) · **Depends on:** M4-03 · **Size:** M · **Risk:** medium
- **Requirements:** REQ-LC-001, REQ-AD-003
- **Branch:** `feat/m4-04-create-instance`

## Goal

The Operator creates a server from an adapter with a form built from the adapter's settings, sees port conflicts
clearly, and lands on the new server's page watching its install.

## Read first

- [Adapter manifest contract](../../../architecture/contracts/adapter-manifest.md) and
  `packages/contracts/generated/adapter.schema.json`: `settings`, `ports`, `secrets`.
- [API](../../../architecture/contracts/api.md): `GET /adapters/{id}`, `POST /instances`, Errors (`invalid` issues,
  `port-conflict`).

## Paths

`apps/panel/src/routes/_app/instances/new.tsx`, `apps/panel/src/components/{SettingsForm.tsx,PortsField.tsx}`,
`apps/panel/src/lib/settings-form.ts`, i18n files, tests.

## Spec

- Step 1: valid adapters as cards (name, support level). Step 2: the form.
- `lib/settings-form.ts`: `formModel(adapter, lang)` → fields `{ key, kind: 'text'|'number'|'switch'|'select', label,
  help, min, max, maxLength, options, default, required }`; `toRequestValues(values)`; `issuesToFieldErrors(issues)`
  maps `settings.<key>` and `ports.<i>` paths to fields.
- `SettingsForm` renders the model with Mantine (`TextInput`, `NumberInput`, `Switch`, `Select`), help as description.
  Reused by M4-05.
- Name field (`^[a-z0-9][a-z0-9-]{2,31}$`, live hint). Ports: the adapter's ports with default values, editable;
  a `port-conflict` error shows under the port with its holder. Secrets without `generate`: password inputs.
  "Start after install" switch, on by default.
- Submit `POST /instances`; on 201 go to `/instances/<id>`.

## Tests

- `lib/settings-form.test.ts`: the Palworld and fake-game adapter files give the expected fields (types, defaults,
  Vietnamese labels with `lang: 'vi'`); `issuesToFieldErrors` maps nested paths.

## Done when

- `pnpm check` passes; a manual create of a fake-game server in the PR (screenshot of the form at 390 px).

## Preflight additions (2026-12-17)

- `new` is reserved (it would collide with `/instances/new`): Core's create validation refuses it with `400 invalid`
  at `name`. This packet may touch `apps/core/src/app/commands.ts` for that one rule and its test.

## Out of scope

- Editing an existing server (M4-05).
