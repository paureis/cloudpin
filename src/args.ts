import { isDynamic } from "./word-expansion.js";

/**
 * Reads a flag's value from an argument list, supporting `--flag value`,
 * `--flag=value`, `-f value` and, when `shortEquals` is on, `-f=value`. The
 * last occurrence wins, matching how most CLIs parse repeated flags.
 *
 * `shortEquals` is off by default because not every CLI accepts a short flag
 * joined with `=`: Vercel's argument parser rejects `-T=acme` instead of
 * reading it as a team. Only turn it on for a CLI whose parser does accept it.
 */
export interface FlagValueOptions {
  shortEquals?: boolean;
}

export function flagValue(
  args: string[],
  names: string[],
  options: FlagValueOptions = {},
): string | undefined {
  let found: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--") break;
    for (const name of names) {
      if (arg === name && i + 1 < args.length) {
        found = args[i + 1];
      } else if (arg.startsWith(`${name}=`) && (name.startsWith("--") || options.shortEquals)) {
        found = arg.slice(name.length + 1);
      }
    }
  }
  return found;
}

/** Positional words before the first flag, e.g. ["auth", "switch"]. */
export function leadingWords(args: string[]): string[] {
  const words: string[] = [];
  for (const arg of args) {
    if (arg.startsWith("-")) break;
    words.push(arg);
  }
  return words;
}

/**
 * The command's words with flags left out, and with the values of `valueFlags`
 * (global flags that take a separate value) skipped, e.g. ["sso", "login"] for
 * `aws --profile prod sso login`. `--flag=value` needs no entry. Stops at "--".
 */
export function commandWords(args: string[], valueFlags: ReadonlySet<string>): string[] {
  const words: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--") break;
    if (arg.startsWith("-")) {
      if (valueFlags.has(arg)) i++;
      continue;
    }
    words.push(arg);
  }
  return words;
}

/**
 * Whether one of `names` is a word of its own before "--". Use it where a flag grants an
 * exemption (help, version, --dry-run): every CLI reads the words after "--" as operands, and
 * cobra and yargs read `--help=false` as "no help" (#146).
 */
export function hasBareFlag(args: string[], names: string[]): boolean {
  for (const arg of args) {
    if (arg === "--") return false;
    if (names.includes(arg)) return true;
  }
  return false;
}

/**
 * hasBareFlag for CLIs that parse with spf13/pflag (gh, kubectl, helm): pflag gives a flag that
 * takes a value the next word, whatever it is (flag.go parseLongArg, parseSingleShortArg), so
 * `gh secret set X --body --help` sets the body to "--help" and runs. Which flags take a value
 * depends on the command, so an occurrence right after any `-x` or `--x` word without "=" doesn't
 * count (#153). That checks `... --web --help` too, a help request that only costs a check.
 */
export function hasPflagHelp(args: string[], names: string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--") return false;
    const prev = args[i - 1];
    const mayTakeIt = prev !== undefined && prev.length > 1 && prev.startsWith("-") && !prev.includes("=");
    if (names.includes(arg) && !mayTakeIt) return true;
  }
  return false;
}

export function hasAnyFlag(args: string[], names: string[]): boolean {
  return args.some((a) => names.includes(a) || names.some((n) => a.startsWith(`${n}=`)));
}

/**
 * Whether yargs turns help on (#153). Wrangler declares `.help("help").alias("h", "help")`, a boolean
 * (packages/wrangler/src/index.ts). yargs-parser 21.1.1 (yargs 17.7.2) takes a "true" or "false" right
 * after a boolean flag as its value, reads `--no-help` as off, and keeps the last one. Any other way
 * of writing it (`--help=true`, `-xh`) counts as off here: the command is then checked, the safe side.
 */
export function yargsHelp(args: string[]): boolean {
  let on = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--") break;
    if (arg === "--help" || arg === "-h") {
      const next = args[i + 1];
      on = next !== "false";
      if (next === "true" || next === "false") i++;
    } else if (/^--(no-)?h(elp)?(=|$)/.test(arg) || /^-[^-=]*h/.test(arg)) {
      on = false;
    }
  }
  return on;
}

/**
 * Whether a command's words name the CLI's own switch command (#180), from `groups`: each group's word and the
 * subcommands under it that don't switch, or null for a word that switches on its own (`supabase link`). Under a
 * group any other subcommand counts, so a word read wrong never passes as exempt (guard asks only for an exempt
 * command, and checks the account of any other); the group alone is its help. A
 * subcommand known only when the command runs counts too. A group word known only then doesn't: the command is
 * checked like any other, and a folder word there is can't tell (#147). Help flags are the caller's.
 */
export function switchWords(words: string[], groups: Record<string, ReadonlySet<string> | null>): boolean {
  const [group, sub] = words;
  if (group === undefined) return false;
  const safe = Object.hasOwn(groups, group) ? groups[group] : undefined;
  if (safe === undefined) return false;
  return safe === null || (sub !== undefined && (isDynamic(sub) || !safe.has(sub)));
}
