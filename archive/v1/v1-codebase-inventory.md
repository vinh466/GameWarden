# Codebase inventory for the Node.js 26 migration research

Measured on the development box on 2026-12-07 at commit `f670ec4` (working tree: `docs/10-build-test-release.md` modified,
`.github/workflows/prune-releases.yml` untracked). Method: `find`, `wc -l` and `grep` over the tracked sources, with
`obj/` and `bin/` excluded, plus reading the files named below.

## 1. Size

| Part | Files | Lines | Note |
|---|---|---|---|
| `src/GameWarden.Core` | 157 | 31,012 | 6,359 of these are generated EF Core files (`*.Designer.cs`, `GameWardenDbModelSnapshot.cs`), so about 24,650 are hand-written |
| `src/GameWarden.Cli` | 3 | 1,758 | HTTP client only; references only `GameWarden.Contracts` |
| `src/GameWarden.Setup` | 9 | 1,320 | `net10.0-windows`; needs administrator rights (manifest) |
| `src/GameWarden.Runner` | 12 | 1,188 | one process per running instance |
| `src/GameWarden.Mcp` | 3 | 502 | stdio MCP server over the official C# SDK |
| `src/GameWarden.Contracts` | 11 | 645 | pipe protocol messages, adapter models, default paths |
| **src total** | 195 | **35,425** | about 29,070 hand-written |
| `tests/GameWarden.Core.Tests` | 46 | 8,844 | |
| `tests/GameWarden.Runner.Tests` | 5 | 563 | |
| `tests/FakeGame` | 1 | 361 | test double for a game server |
| **tests total** | 52 | 9,767 | 294 `[Fact]` / `[Theory]` attributes |

Lines in Core by folder (hand-written and generated together): Data 8,120 (mostly generated), Mods 3,833, Agents 3,137,
Adapters 1,995, Supervision 1,846, AgentHost 1,819, Api 1,347, Integrations 1,234, Notifications 1,157, Access 896,
Isolation 847, Jobs 743, Hosting 636, Updates 620, Observability 539, Checks 454, Secrets 228, Metrics 222, Network 212.

The largest hand-written files: `Mods/ModsService.cs` 1,441, `Supervision/InstanceActor.cs` 1,331, `Cli/Program.cs` 909,
`Api/ApiEndpoints.cs` 713, `Agents/AgentEndpoints.cs` 673, `Notifications/NotificationService.cs` 657.

The web panel (which stays): 34,066 lines of TypeScript and TSX in `panel/src`; React 19.3, Mantine 9.7, TanStack Router
1.170 and Query 5.105, zod 4.6, `@microsoft/signalr` 10.0.11, `@hey-api/openapi-ts` 0.99, TypeScript 7.0 (native compiler),
Vite (vite-plus 1.4), Vitest 5.

Adapters: three built-in adapters (`fakegame`, `valheim`, `palworld`), 3,474 lines of JSON, no PowerShell hook file.

Direct NuGet dependencies (15): xunit.v3 4.0.2, Discord.Net 3.20.2, Microsoft.EntityFrameworkCore.Sqlite and .Design
10.0.14, Microsoft.AspNetCore.Mvc.Testing, SignalR.Client, OpenApi, ApiDescription.Server, Extensions.Hosting (10.0.14),
Extensions.TimeProvider.Testing, ModelContextProtocol 2.3.1, System.Management, System.Security.Cryptography.ProtectedData,
System.ServiceProcess.ServiceController, YamlDotNet 18.1.0.

## 2. Surfaces that must keep their shape

- REST API: 113 endpoint mappings (`ApiEndpoints.cs` 56, `Agents/AgentEndpoints.cs` 49, `Api/AccessEndpoints.cs` 8).
  The OpenAPI 3.1 document `panel/openapi/gamewarden-api.json` is 229 KB with 110 `operationId`s, generated at build
  time by `Microsoft.AspNetCore.OpenApi`; the panel's client is generated from it and CI fails when it is stale.
- Realtime: one SignalR hub (`EventsHub`, `/hubs/events`). Server to client: `InstanceChanged`, `InstanceRemoved`,
  `JobUpdated`, `ActivityAdded`, `MetricsSampled`, `ConsoleLines`, `CoreStatus`. Client to server: `SubscribeConsole`
  and `UnsubscribeConsole`. In the panel, SignalR is used in one file only: `panel/src/api/realtime.ts`.
- Data: one SQLite database, 22 tables, 12 EF Core migrations (900 hand-written lines) and the EF history table
  `__EFMigrationsHistory`. Enum-like columns are stored as strings through `HasConversion<string>()`; two text columns
  use the `NOCASE` collation (`UserRecord.UserName`, `AgentClientRecord.Name`).
- Files under the data root: adapters, per-instance folders, `instance.json` export, secrets (DPAPI), keys, logs.
- Runner pipe protocol: `\\.\pipe\gamewarden.runner.<instanceId>`, newline-delimited JSON messages (`Hello`,
  `Welcome`, `GetStatus`, `WriteStdin`, `SendCtrlC`, `KillGame`, `GetTail`, `AckExit`, `Accepted`, `Rejected`,
  `OutputEvent`, `ExitedEvent`); protocol version 1, and Core accepts its own and the previous version.
- Built-in adapters and settings schemas: data files, not code.

## 3. The Windows-bound code (what cannot be a straight port)

About 2,330 lines in Core, Runner and Contracts plus 1,320 lines in Setup. There are 57 `LibraryImport` declarations
in `src`. ADR-0016 already puts most of it behind ports (`IMachine`, `IProcessHost`, `ISecretStore`, `IFirewall`,
`IPrerequisiteChecker`, `IRunnerPlatform`), with a Linux development implementation next to it.

| Area | File (lines) | Win32 or .NET-only API used today |
|---|---|---|
| Service host with pre-shutdown (ADR-0014) | `Core/Hosting/WindowsServiceLifetime.cs` (246) | `StartServiceCtrlDispatcherW` on its own thread, `RegisterServiceCtrlHandlerExW`, `SetServiceStatus`; accepts `SERVICE_CONTROL_PRESHUTDOWN` |
| Run-as launch chain (ADR-0008) | `Core/Isolation/Win32.cs` (222), `RunAsAccount.cs` (309), `RunAsUserProcessHost.cs` (84) | `LogonUserW` (batch logon), `LoadUserProfileW`, `CreateEnvironmentBlock`, `AdjustTokenPrivileges`, `CreateProcessAsUserW` with `CREATE_NO_WINDOW`, `GetProcessTimes`; local account through `NetUserAdd` / `NetUserSetInfo`; user rights through `LsaOpenPolicy` / `LsaAddAccountRights` |
| Directory and file ACLs (ADR-0009) | `Core/Isolation/DataRootAcl.cs` (136), `Access/TokenFile.cs` (94), `Setup/Machine.cs` | `System.Security.AccessControl` (`DirectorySecurity`, `FileSecurity`) |
| Secrets | `Core/Secrets/SecretStore.cs` (204) | DPAPI through `System.Security.Cryptography.ProtectedData` |
| Firewall | `Core/Network/Firewall.cs` (141) | COM: `HNetCfg.FwPolicy2` |
| Machine metrics and process list | `Core/Checks/WindowsMachine.cs` (109), `WindowsPrerequisiteChecker.cs` (37) | `GlobalMemoryStatusEx`, `GetSystemTimes`, Toolhelp32 snapshot (`Process32FirstW` / `Process32NextW`) |
| Per-process metrics | `Core/Metrics/MetricsSampler.cs` | `Process.TotalProcessorTime`, `Process.WorkingSet64` |
| Diagnostics | `Core/Agents/AgentDiagnosticsService.cs` | `System.Diagnostics.Eventing.Reader.EventLogReader`, WMI `Win32_Process` (`ManagementObjectSearcher`), `Process.WorkingSet64` |
| Runner console rules | `Runner/ConsoleControl.cs` (83) | `AllocConsole`, `GetConsoleWindow`, `ShowWindow`, `SetConsoleCtrlHandler` (clear the inherited ignore flag, then a handler that returns TRUE), `GenerateConsoleCtrlEvent`, `GetConsoleProcessList` |
| Runner job object | `Runner/JobObject.cs` (168) | `CreateJobObjectW`, `SetInformationJobObject` (KILL_ON_JOB_CLOSE), `AssignProcessToJobObject` on the Runner itself so children join automatically, `QueryInformationJobObject` |
| Runner pipe | `Runner/PipeServer.cs`, `WindowsRunnerPlatform.cs` (65), `Contracts/Runner/PipeServerProcess.cs` (95) | named pipe server with an ACL; `GetNamedPipeServerProcessId` so Core can check who serves the pipe |
| Game process | `Runner/GameHost.cs` (357) | redirected stdin / stdout / stderr, `Process.Kill(entireProcessTree: true)` |
| Service installation and update | `Setup/ServiceControl.cs` (298), `Installer.cs` (469), `Machine.cs` | `OpenSCManagerW`, `CreateServiceW`, `ChangeServiceConfigW`, `ChangeServiceConfig2W` (description, delayed start, failure actions, pre-shutdown timeout of 120 s), `DeleteService`, `ServiceController`, the service's registry `Environment` value, `SendMessageTimeoutW`, `Remove-NetFirewallRule` through PowerShell |

Facts about the current design that a replacement must keep (from `docs/02-architecture.md` and the code):

- Runners are not children of the Core service's job, so stopping the service does not stop games. A Runner that dies
  takes its game with it (job object).
- A service STOP detaches Core from the games; a PRESHUTDOWN stops them gracefully and keeps their desired state.
- CTRL+C reaches the game only because Runner and game share one console. The Runner clears the inherited
  "ignore CTRL+C" flag before starting the game and ignores the event itself.
- Core stores each Runner's PID and start time and checks that the pipe's server process is that PID.

## 4. Build, release and CI

- `build/package.ps1`: `dotnet publish` self-contained for `win-x64` into one flat zip (`GameWarden-<v>-win-x64.zip`),
  then `GameWarden.Setup.exe` as a single-file build with the zip embedded. The target VM has no .NET runtime.
- `.github/workflows/ci.yml`: jobs `docs` and `dotnet-linux` and `panel` on `ubuntu-24.04`, `dotnet`, `e2e` and
  `dev-build` on `windows-2025`.
- Development machine: Node 24.18.0 is the default, Node 26.13.1 is installed through nvm; pnpm is installed.

## 5. Decisions a migration touches

ADR-0002 chose C# / .NET and lists "Node / Python: packaging as a Windows service and Windows interop are weaker" as a
rejected alternative. A move to Node supersedes ADR-0002 and amends ADR-0003 (Runner), ADR-0008 (launch chain),
ADR-0009 (secrets and ACLs), ADR-0013 (Setup and update engine), ADR-0014 (service host), ADR-0016 and ADR-0017
(platform layer and Linux development) and ADR-0030 (Operations Agent inside Core).
