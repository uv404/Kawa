/**
 * Tonicode airgap: the remote host cannot download the t3 runtime archive, so the desktop copies the
 * archive it ships over SSH, and the remote runner installs it from that local copy.
 */
import type { DesktopSshEnvironmentTarget } from "@t3tools/contracts";
import { cliArchiveFileName, type CliArchivePlatformKey } from "@t3tools/shared/cliRelease";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import type * as SshAuth from "./auth.ts";
import { runSshCommand, shellSingleQuote } from "./command.ts";
import { SshLaunchError } from "./errors.ts";
import type { RemoteT3RunnerOptions } from "./tunnel.ts";

export interface OfflineRuntimeArchive {
  /** A `t3-<version>-<platformKey>.tar.gz` release archive on this machine. */
  readonly archivePath: string;
  /** Its SHA-256 sits next to it in `<archivePath>.sha256`, as the desktop's WSL runtime does. */
  readonly platformKey: CliArchivePlatformKey;
}

/** Remote layout `cliReleaseAssetUrl` expects: `<base>/v<version>/{SHA256SUMS,<archive>}`. */
const OFFLINE_DIR = ".t3/runtime/offline";
const PROBE_MARKER = "T3_OFFLINE";
const UPLOAD_TIMEOUT_MS = 600_000;

export interface OfflineProbeResult {
  readonly status: "ready" | "staged" | "need";
  readonly platformKey: string;
  readonly home: string;
}

export function buildOfflineProbeScript(input: {
  readonly version: string;
  readonly archiveFileName: string;
  readonly sha256: string;
}): string {
  return `set -eu
V=${shellSingleQuote(input.version)}
A=${shellSingleQuote(input.archiveFileName)}
S=${shellSingleQuote(input.sha256)}
# Keep aligned with the runner script in tunnel.ts.
case "$(uname -s) $(uname -m)" in
  "Darwin arm64") K="darwin-arm64" ;;
  "Linux arm64" | "Linux aarch64") K="linux-arm64" ;;
  "Linux x86_64" | "Linux amd64") K="linux-x64" ;;
  *) K="unknown" ;;
esac
R="$HOME/.t3/runtime/versions/$V"
D="$HOME/${OFFLINE_DIR}/v$V"
T="$(command -v t3 2>/dev/null || true)"
if { [ -x "$R/t3" ] && [ "$(cat "$R/.install-complete" 2>/dev/null)" = "$V" ]; } ||
  { [ -n "$T" ] && [ "$("$T" --version 2>/dev/null || true)" = "t3 v$V" ]; }; then
  STATUS=ready
elif [ -f "$D/$A" ] && [ "$( (sha256sum < "$D/$A" 2>/dev/null || shasum -a 256 < "$D/$A") | cut -d' ' -f1)" = "$S" ]; then
  STATUS=staged
else
  STATUS=need
fi
printf '${PROBE_MARKER} %s %s %s\\n' "$STATUS" "$K" "$HOME"
`;
}

export function parseOfflineProbeOutput(stdout: string): OfflineProbeResult | null {
  const line = stdout
    .split(/\r?\n/u)
    .findLast((candidate) => candidate.startsWith(`${PROBE_MARKER} `));
  const match = line && /^\S+ (ready|staged|need) (\S+) (.+)$/u.exec(line);
  if (!match) return null;
  return {
    status: match[1] as OfflineProbeResult["status"],
    platformKey: match[2]!,
    home: match[3]!,
  };
}

/** Writes through a `.part` file so an interrupted copy never looks staged. */
export function buildOfflineUploadCommand(input: {
  readonly version: string;
  readonly archiveFileName: string;
  readonly sha256: string;
}): string {
  const dir = `"$HOME/${OFFLINE_DIR}/v"${shellSingleQuote(input.version)}`;
  const file = `${dir}/${shellSingleQuote(input.archiveFileName)}`;
  return [
    "set -eu",
    `mkdir -p ${dir}`,
    `cat > ${file}.part`,
    `printf '%s  %s\\n' ${shellSingleQuote(input.sha256)} ${shellSingleQuote(input.archiveFileName)} > ${dir}/SHA256SUMS`,
    `mv -f ${file}.part ${file}`,
  ].join("; ");
}

const launchError = (message: string, stdout = "") => new SshLaunchError({ message, stdout });

/**
 * Leaves the runner alone unless it carries an offline archive. Otherwise copies the archive to the
 * remote when its runtime is missing, and points the runner's downloads at that copy, so setup never
 * reaches the internet and fails at once with a clear message when it cannot proceed.
 */
export const stageOfflineRuntime = Effect.fn("ssh/offlineRuntime.stage")(function* (
  target: DesktopSshEnvironmentTarget,
  auth: SshAuth.SshAuthOptions,
  runner: RemoteT3RunnerOptions | undefined,
) {
  const offline = runner?.offlineArchive;
  const version = runner?.archiveVersion?.trim();
  if (!offline || !version || runner?.nodeScriptPath?.trim()) return runner;

  const fs = yield* FileSystem.FileSystem;
  const archiveFileName = cliArchiveFileName(version, offline.platformKey);
  const sha256 = yield* fs.readFileString(`${offline.archivePath}.sha256`).pipe(
    Effect.map((text) => /^[0-9a-f]{64}/iu.exec(text.trim())?.[0]?.toLowerCase()),
    Effect.orElseSucceed(() => undefined),
  );
  const authArgs = {
    ...(auth.authSecret === undefined ? {} : { authSecret: auth.authSecret }),
    ...(auth.batchMode === undefined ? {} : { batchMode: auth.batchMode }),
    ...(auth.interactiveAuth === undefined ? {} : { interactiveAuth: auth.interactiveAuth }),
  };
  const scriptInput = { version, archiveFileName, sha256: sha256 ?? "" };

  const probeResult = yield* runSshCommand(target, {
    remoteCommandArgs: ["sh", "-s"],
    stdin: buildOfflineProbeScript(scriptInput),
    timeoutMs: 60_000,
    ...authArgs,
  });
  const probe = parseOfflineProbeOutput(probeResult.stdout);
  if (probe === null) {
    return yield* launchError(
      "Could not check the t3 runtime on the remote host. It needs a POSIX sh.",
      probeResult.stdout,
    );
  }
  const offlineRunner = { ...runner, releaseBaseUrl: `file://${probe.home}/${OFFLINE_DIR}` };
  if (probe.status !== "need") return offlineRunner;

  const installHint = `Install t3 ${version} on the remote host yourself, so \`t3 --version\` prints "t3 v${version}", or extract ${archiveFileName} from the offline package into ~/.t3/runtime/versions/${version}.`;
  if (probe.platformKey !== offline.platformKey) {
    return yield* launchError(
      `This offline build only carries the t3 runtime for ${offline.platformKey}, and the remote host is ${probe.platformKey}. ${installHint}`,
    );
  }
  if (
    sha256 === undefined ||
    !(yield* fs.exists(offline.archivePath).pipe(Effect.orElseSucceed(() => false)))
  ) {
    return yield* launchError(
      `This offline build has no t3 runtime to copy to the remote host (${offline.archivePath} is missing). Rebuild the package with the runtime archive, or: ${installHint}`,
    );
  }

  yield* Effect.logInfo("ssh.offlineRuntime.upload", { archiveFileName });
  yield* runSshCommand(target, {
    remoteCommandArgs: ["sh", "-c", shellSingleQuote(buildOfflineUploadCommand(scriptInput))],
    stdinFile: offline.archivePath,
    timeoutMs: UPLOAD_TIMEOUT_MS,
    ...authArgs,
  });
  return offlineRunner;
});
