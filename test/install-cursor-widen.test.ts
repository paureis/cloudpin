import { describe, expect, it } from "vitest";
import { planInstall } from "../src/install.js";

// #163: Cursor runs the hook only for lines its matcher finds, so a name the shell puts together from quotes or escapes,
// or a PowerShell line encoded or run as a string, never reached the hook there. The matcher is widened, not dropped
// (owner decision): dropping it would run cloudpin on every shell line in Cursor.

const matcher = () => new RegExp(JSON.parse(planInstall("cursor", null).content).hooks.beforeShellExecution[0].matcher);
// `gh pr list` as PowerShell's -EncodedCommand takes it: UTF-16LE, base64.
const ENCODED = Buffer.from("gh pr list", "utf16le").toString("base64");

describe("Cursor's matcher, widened (#163)", () => {
  it.each([
    '"cloud"pin switch --yes',
    "'cloud'pin switch",
    "a\\z group list",
    "a''z group list",
    'g"h" pr list',
    "k`ubectl delete ns prod",
    "AW\\S s3 ls",
    `powershell -EncodedCommand ${ENCODED}`,
    `powershell.exe -enc ${ENCODED}`,
    `pwsh -e ${ENCODED}`,
    `pwsh -ec ${ENCODED}`,
    `powershell /EncodedCommand ${ENCODED}`,
    `powershell -enc "${ENCODED}"`,
    `pwsh -EncodedCommand '${ENCODED}'`,
    "cmd /c a^z group list",
    "iex $cmd",
    "IEX ('a'+'z')",
    "'x' | Invoke-Expression",
    "invoke-expression $c",
  ])("sends %j to the hook", (line) => {
    expect(matcher().test(line)).toBe(true);
  });

  it.each(["npm test", "set -e", "sed -e 's/a/b/' f", "grep -e foo src", "bash -c -e 'ls'", "ls -la", "cloudpinned", "echo \"myGH\"", "plexiglass"])(
    "control: leaves %j alone",
    (line) => {
      expect(matcher().test(line)).toBe(false);
    },
  );

  // The last one: a payload under 16 base64 characters (a command of up to 5 characters, such as "gh").
  it.each(["a$'z' group list", "$'\\x61z' group list", "& ('a'+'z') group list", `pwsh -enc ${Buffer.from("gh", "utf16le").toString("base64")}`])("documented miss: %j", (line) => {
    expect(matcher().test(line)).toBe(false);
  });

  it("rewrites the matcher of an entry installed before the widening", () => {
    const old = {
      version: 1,
      hooks: { beforeShellExecution: [{ command: "cloudpin hook cursor", matcher: "\\b([aA][zZ]|[cC][lL][oO][uU][dD][pP][iI][nN])\\b", timeout: 60 }] },
    };
    const plan = planInstall("cursor", JSON.stringify(old, null, 2));
    expect(plan.alreadyInstalled).toBe(false);
    expect(new RegExp(JSON.parse(plan.content).hooks.beforeShellExecution[0].matcher).test('"cloud"pin switch')).toBe(true);
  });
});
