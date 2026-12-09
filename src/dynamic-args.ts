import { DYNAMIC_WORD, DYNAMIC_WORDS } from "./types.js";

const CANT_TELL = "so cloudpin can't tell which account this command would use";

/** Why, when an argument known only when the command runs names the folder whose link picks the account (#147). */
export const DYNAMIC_FOLDER = {
  problem: `the folder this command acts on is only known when the command runs ($(...), backticks, a glob or a variable not set earlier in the line), ${CANT_TELL}`,
  fix: "give the folder a literal value, or run the command yourself",
};

/** Why, when the line moved to a folder cloudpin can't read, so neither the pin file nor a link can be found (#163). */
export const UNKNOWN_CWD = {
  problem: `the folder this command runs in is only known when the command runs (a cd to $(...), a glob or a variable cloudpin can't read, or inside a block), ${CANT_TELL}`,
  fix: "change to a literal folder first, or run the command yourself",
};

/** Why, when the line ran something that can set any variable, so the identity can't be read (#163). */
export const UNKNOWN_ENV = {
  problem: `an earlier part of the line can set environment variables cloudpin can't read (. or source, or a name only known when it runs, as in export $(...)), ${CANT_TELL}`,
  fix: "set the variables with literal values on the line, or run the command yourself",
};

/** Why, when cmd.exe would act on part of the command line of a .cmd or .bat CLI (#168). `what` is a class of character, never a value. */
export const cmdReread = (what: string) => ({
  problem: `on Windows this command goes through cmd.exe (a .cmd or .bat file), which acts on ${what} in the arguments itself: it can start another command, lose the flags after it or change a flag, ${CANT_TELL}`,
  fix: `write the value so cmd.exe reads it as text (in PowerShell, with double quotes inside the single ones; a %NAME% has no such form), or run the command yourself`,
});

/**
 * Why cloudpin can't tell the account when an argument is known only when the command runs (#160), or
 * undefined when none could pick it. Each reason names a flag, never a value:
 * - the value of one of `targetFlags` (`--context <x>`, `--context=<x>`, `-itn <x>`);
 * - a flag name completed at run time (`"--sub$(...)"`);
 * - an unquoted variable, or "$@", that bash may split into several words, flags included; also the words
 *   xargs adds, and a call behind a wrapper flag or a command string cloudpin can't read (#162).
 * A `$(...)` or quoted value anywhere else is a value cloudpin doesn't need, unless a provider reads a
 * folder from it (DYNAMIC_FOLDER). Words after "--" are operands.
 */
export function dynamicTarget(args: readonly string[], targetFlags: readonly string[]): { problem: string; fix: string } | undefined {
  const value = (flag: string) => ({
    problem: `the value of ${flag} is only known when the command runs ($(...), backticks, a glob or a variable not set earlier in the line), ${CANT_TELL}`,
    fix: `give ${flag} a literal value, or run the command yourself`,
  });
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--") break;
    if (arg.includes(DYNAMIC_WORDS)) {
      return {
        problem: `the command has words only known when it runs (an unquoted variable not set earlier in the line, "$@", a brace list such as {a,b}, input xargs adds, or a wrapper, alias, pipe into a shell or command string cloudpin can't read), which could be flags that pick the account, ${CANT_TELL}`,
        fix: "quote a variable if it is one value, give it a literal value, write the call out, or run the command yourself",
      };
    }
    const at = arg.indexOf(DYNAMIC_WORD);
    if (at === -1) continue;
    if (arg.startsWith("-")) {
      const eq = arg.indexOf("=");
      if (eq !== -1 && eq < at) {
        if (targetFlags.includes(arg.slice(0, eq))) return value(arg.slice(0, eq));
        continue;
      }
      // Only the flag's first letter after a single dash: the rest may be a value (`-pVALUE`).
      const start = arg.startsWith("--") ? arg.slice(0, at) : arg.slice(0, 2);
      return {
        problem: `a flag starting with ${start} is completed by something only known when the command runs, ${CANT_TELL}`,
        fix: "write the flag out, or run the command yourself",
      };
    }
    const prev = args[i - 1] ?? "";
    if (targetFlags.includes(prev)) return value(prev);
    // A group of one-letter flags whose last one takes this value (`-itn <x>`).
    if (/^-[A-Za-z]{2,}$/.test(prev) && targetFlags.includes(`-${prev.at(-1)}`)) return value(`-${prev.at(-1)}`);
  }
  return undefined;
}
