import { describe, expect, it } from "vitest";
import { runDoctor, type DoctorDeps } from "../src/doctor.js";
import { hookFile, planInstall } from "../src/install.js";

// cloudpin doctor and the Antigravity hook's Windows form (#110). The rest of doctor is in doctor.test.ts.
const USER = "C:\\Users\\me";
const REPO = "C:\\work\\app";
const ENV = { USERPROFILE: USER, SystemRoot: "C:\\Windows", Path: "C:\\Windows\\System32;C:\\npm" };
const FILE = hookFile("antigravity", "user", REPO, ENV);

function deps(platform: NodeJS.Platform, content: string): DoctorDeps {
  return {
    guard: { providers: [], exec: async () => ({ code: 0, stdout: "", stderr: "" }), findConfig: () => null },
    env: ENV,
    cwd: REPO,
    platform,
    version: "0.3.0",
    node: "22.17.0",
    self: "C:\\npm\\node_modules\\cloudpin\\dist\\cli.js",
    install: "npm",
    realpath: (p) => p,
    read: (p) => (p === FILE ? content : null),
    writable: () => true,
    onPath: () => null,
    latest: async () => null,
  };
}

const hook = async (platform: NodeJS.Platform, content: string) => {
  const found = (await runDoctor(deps(platform, content))).filter((c) => c.id === "hook");
  expect(found).toHaveLength(1);
  return found[0]!;
};

describe("doctor and the Antigravity hook on Windows (#110)", () => {
  const bare = planInstall("antigravity", null).content;
  const prefixed = planInstall("antigravity", null, null, true).content;

  it("calls a bare hook out of date on Windows, naming the planted cloudpin.cmd, and current elsewhere", async () => {
    const check = await hook("win32", bare);
    expect(check.level).toBe("warn");
    expect(check.fix).toBe("cloudpin install-hook antigravity --user");
    expect(check.detail?.join("\n")).toMatch(/cloudpin\.cmd/);
    expect(check.detail?.join("\n")).not.toMatch(/PowerShell/);
    expect((await hook("linux", bare)).level).toBe("ok");
  });

  it("calls the prefixed hook current on Windows and elsewhere", async () => {
    expect(prefixed).toContain("NoDefaultCurrentDirectoryInExePath"); // control: this is the prefixed form
    expect((await hook("win32", prefixed)).level).toBe("ok");
    expect((await hook("linux", prefixed)).level).toBe("ok");
  });
});
