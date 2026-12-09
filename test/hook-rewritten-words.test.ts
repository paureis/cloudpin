import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FoundConfig } from "../src/config.js";
import type { GuardDeps } from "../src/guard.js";
import { AGENTS, runHook } from "../src/hooks/agents.js";
import { providers } from "../src/providers/index.js";
import type { Exec } from "../src/types.js";
import { tempDir } from "./tmp.js";

// #163, the rewritten-words family: bash rewrites an unquoted brace list or glob before the CLI sees it
// (bash(1), EXPANSION: Brace Expansion, Pathname Expansion), so `vercel deploy su*` deploys `sub` and
// `az ... {--subscription,other}` passes a flag. Through the real hook with real providers and a fake Exec: a brace
// list in a guarded call, or a glob in a word that picks the account or Vercel's folder, is "can't tell"; a glob
// in any other argument, and text bash doesn't rewrite, still pass. Expected expansions checked with printf in
// real Git Bash.

const PINNED = "11111111-0000-0000-0000-000000000001";
const OTHER = "22222222-0000-0000-0000-000000000002";
const SUBSCRIPTIONS: Record<string, string> = { pinned: PINNED, other: OTHER };
const TEAMS = JSON.stringify({ teams: [{ id: "team_main", slug: "acme", current: true }], pagination: {} });

const sent: string[][] = [];
const exec: Exec = async (bin, args) => {
  sent.push([bin, ...args]);
  const value = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  if (bin === "az") {
    const id = SUBSCRIPTIONS[value("--subscription") ?? "pinned"];
    if (!id) return { code: 1, stdout: "", stderr: "ERROR: Subscription not found." };
    return { code: 0, stdout: JSON.stringify({ id, tenantId: PINNED, name: "x" }), stderr: "" };
  }
  if (bin === "aws") {
    const account = value("--profile") === "other" ? "222222222222" : "111111111111";
    return { code: 0, stdout: JSON.stringify({ Account: account, Arn: "arn" }), stderr: "" };
  }
  if (bin === "gh") return value("--hostname") === "github.com" ? { code: 0, stdout: "me\n", stderr: "" } : { code: 4, stdout: "", stderr: "" };
  if (bin === "vercel" && args[0] === "teams") return { code: 0, stdout: TEAMS, stderr: "" };
  return { code: 1, stdout: "", stderr: "unexpected call" };
};

const kubeDir = tempDir("cloudpin-163-kube-");
writeFileSync(
  join(kubeDir, "config"),
  `apiVersion: v1
kind: Config
current-context: pinned
clusters:
- name: pinned
  cluster:
    server: https://pinned.example.com
- name: other
  cluster:
    server: https://other.example.com
contexts:
- name: pinned
  context:
    cluster: pinned
- name: other
  context:
    cluster: other
`,
);

const config: FoundConfig = {
  path: "/repo/.cloudpin.yml",
  pins: {
    azure: { subscription: PINNED },
    aws: { account: "111111111111" },
    github: { user: "me" },
    vercel: { team: "team_main" },
    kubernetes: { server: "https://pinned.example.com" },
  },
};
const deps: GuardDeps = { providers, exec, findConfig: () => config };
const env = { VERCEL_TOKEN: "example-env-token", KUBECONFIG: join(kubeDir, "config"), KUBERC: "off" };

async function decision(command: string): Promise<{ decision: string; reason: string }> {
  const input = JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: tempDir("cloudpin-163-") });
  const out = await runHook(AGENTS.claude, input, deps, env);
  const hook = out ? JSON.parse(out).hookSpecificOutput : undefined;
  return { decision: hook?.permissionDecision ?? "allow", reason: hook?.permissionDecisionReason ?? "" };
}

describe("bash: a brace list in a guarded call (#163)", () => {
  it.each([
    "vercel deploy {sub,}",
    "vercel deploy app{,2}",
    "az group list {--subscription,other}",
    "az group list --subscription {pinned,other}",
    "az group list --subscription={pinned,other}",
    "az group list -o table {--subscription,other}",
    "aws s3 ls --profile {default,other}",
    "kubectl get pods --context {pinned,other}",
    "kubectl get pods {-n,x}",
    "gh pr list {--hostname,example.com}",
    "az group list --subscription other{1..3}",
    "az group list --subscription x{a..c}",
    'az group list {"--subscription",other}',
    "az group list {--subscription,$S}",
    "az group list --query [].{n:name,i:id}",
  ])("can't tell for %j", async (cmd) => {
    sent.length = 0;
    const { decision: d, reason } = await decision(cmd);
    expect(d).toBe("deny");
    expect(reason).toContain("a brace list");
    expect(reason).toContain("can't tell");
    expect(sent.filter((call) => call.some((a) => a.includes("{") || a.includes("<cloudpin")))).toEqual([]);
  });
});

describe("bash: a glob in a word that picks the account or Vercel's folder (#163)", () => {
  it.each([
    "vercel deploy su*",
    "vercel deploy *",
    "vercel deploy app?",
    "vercel deploy ap[p]",
    "vercel --cwd su* deploy",
    "vercel deploy --cwd=su*",
    "az group list --subscription oth*",
    "az group list --subscription=oth*",
    "az group list --sub*ion other",
    "aws s3 ls --profile oth*",
    "aws s3 ls --profile=oth?r",
    "gh --hostname=gh* pr list",
    "kubectl get pods --context oth*",
    "kubectl get pods --context=[o]ther",
    // A variable set on the line is globbed when bash splits it (bash(1), Pathname Expansion).
    "D='su*'; vercel deploy $D",
    "P='oth*'; aws s3 ls --profile $P",
    // A glob as the command runs a file only bash finds, like a bare $c.
    "*; az group list",
  ])("can't tell for %j", async (cmd) => {
    sent.length = 0;
    const { decision: d, reason } = await decision(cmd);
    expect(d).toBe("deny");
    expect(reason).toContain("can't tell");
    expect(sent.filter((call) => call.some((a) => /[*?[]/.test(a) || a.includes("<cloudpin")))).toEqual([]);
  });
});

describe("bash: braces and globs that pick no account still pass (controls)", () => {
  it.each([
    // A glob in an argument that picks nothing.
    "kubectl apply -f *.yaml",
    "gh release upload v1 dist/*",
    "gh api repos/o/r/issues?state=all",
    "az group list --query [0].id -o tsv",
    "kubectl get pods -o jsonpath={.items[*].metadata.name}",
    "kubectl get pods -ojsonpath={.items[*].metadata.name}",
    "aws s3 cp s3://bucket/* . --profile default",
    // Braces bash leaves alone: no comma or sequence, quoted, escaped, a group, `{}`, `${ }`.
    "gh api repos/{owner}/{repo}/pulls",
    "kubectl get pods -o jsonpath={..image}",
    'az group list --query "[].{n:name,i:id}"',
    "az group list --query '[].{n:name,i:id}'",
    "az group list --query \\{a,b\\}",
    "{ az group list; }",
    "find . -name x -exec az group show -n {} \\;",
    "S=pinned; az group list --subscription ${S}",
    "git log @{u} && az group list",
    // Text bash doesn't rewrite: an assignment's value, a redirection target, a case pattern, another command.
    "X={a,b} az group list",
    "AWS_PROFILE=default aws s3 ls > out-*.json",
    "case $x in *) az group list;; esac",
    "ls *.json {a,b} && az group list --subscription pinned",
    "az group list --subscription pinned",
    "vercel deploy",
    "S='pinned'; az group list --subscription \"$S\"",
  ])("allows %j", async (cmd) => {
    expect(await decision(cmd)).toEqual({ decision: "allow", reason: "" });
  });
});
