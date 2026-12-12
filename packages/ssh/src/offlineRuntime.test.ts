// oxlint-disable effecttsgo/node-builtin-import -- Runs the generated scripts in a real shell.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";

import {
  buildOfflineProbeScript,
  buildOfflineUploadCommand,
  parseOfflineProbeOutput,
} from "./offlineRuntime.ts";
import { buildRemoteT3RunnerScript } from "./tunnel.ts";

const VERSION = "1.2.3";
const ARCHIVE = `t3-${VERSION}-linux-x64.tar.gz`;

describe("offline runtime", () => {
  it("parses the probe line after login-shell noise", () => {
    assert.deepStrictEqual(parseOfflineProbeOutput("motd\nT3_OFFLINE need linux-x64 /home/a b\n"), {
      status: "need",
      platformKey: "linux-x64",
      home: "/home/a b",
    });
    assert.isNull(parseOfflineProbeOutput("T3_OFFLINE maybe linux-x64 /home/a"));
  });

  it("copies the archive, then installs it without downloading", () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ssh-offline-"));
    try {
      const home = NodePath.join(root, "home dir");
      const bin = NodePath.join(root, "bin");
      const release = NodePath.join(root, "release");
      NodeFS.mkdirSync(home);
      NodeFS.mkdirSync(bin);
      NodeFS.mkdirSync(NodePath.join(release, "t3"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(release, "t3", "t3"), "#!/bin/sh\necho offline-ok\n", {
        mode: 0o755,
      });
      NodeChildProcess.execFileSync("tar", ["-czf", ARCHIVE, "t3"], { cwd: release });
      const archivePath = NodePath.join(release, ARCHIVE);
      const sha256 = NodeCrypto.createHash("sha256")
        .update(NodeFS.readFileSync(archivePath))
        .digest("hex");
      NodeFS.writeFileSync(
        NodePath.join(bin, "uname"),
        '#!/bin/sh\ncase "$1" in -s) echo Linux ;; -m) echo x86_64 ;; esac\n',
        { mode: 0o755 },
      );
      for (const tool of ["curl", "wget"]) {
        NodeFS.writeFileSync(
          NodePath.join(bin, tool),
          "#!/bin/sh\necho network-used >&2\nexit 9\n",
          { mode: 0o755 },
        );
      }
      const env = { HOME: home, PATH: `${bin}:${process.env.PATH ?? ""}` };
      const input = { version: VERSION, archiveFileName: ARCHIVE, sha256 };
      const probe = () =>
        parseOfflineProbeOutput(
          NodeChildProcess.execFileSync("sh", ["-s"], {
            input: buildOfflineProbeScript(input),
            encoding: "utf8",
            env,
          }),
        );

      assert.deepStrictEqual(probe(), { status: "need", platformKey: "linux-x64", home });

      NodeChildProcess.execFileSync("sh", ["-c", buildOfflineUploadCommand(input)], {
        input: NodeFS.readFileSync(archivePath),
        env,
      });
      assert.strictEqual(probe()?.status, "staged");

      const runner = NodePath.join(root, "run-t3.sh");
      NodeFS.writeFileSync(
        runner,
        buildRemoteT3RunnerScript({
          archiveVersion: VERSION,
          releaseBaseUrl: `file://${home}/.t3/runtime/offline`,
        }),
      );
      const result = NodeChildProcess.spawnSync("sh", [runner, "--version"], {
        encoding: "utf8",
        env,
      });
      assert.strictEqual(result.stderr, "");
      assert.strictEqual(result.stdout.trim(), "offline-ok");
      assert.strictEqual(probe()?.status, "ready");
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });
});
