// Words bash rewrites before a command sees them (#163): a brace list (`{a,b}`, `{1..3}`), which may make several words,
// flags included, and a glob (`*`, `?`, `[...]`), which the files present decide (bash(1), EXPANSION: Brace Expansion,
// Pathname Expansion). The tokenizer marks each as a part of the word known only when it runs, so a glob stops a
// call only where `dynamicTarget` or a provider reads the word, and a brace list stops any guarded call.
// Shortcut: nullglob, failglob and extglob are off, as in a non-interactive bash; `!(x)`, `@(x)` are not read.

// Where an unquoted word ends.
const END = new Set([" ", "\t", "\n", "\r", ";", "&", "|", "(", ")", "<", ">"]);
const SEQUENCE = /^(-?\d+\.\.-?\d+|[A-Za-z]\.\.[A-Za-z])(\.\.-?\d+)?$/;

/** The index after a quoted part or an escape starting at `i`, or `i` when there is none. */
function skipQuoted(input: string, i: number): number {
  const c = input[i];
  if (c === "\\") return i + 2;
  if (c === "'") {
    const end = input.indexOf("'", i + 1);
    return end === -1 ? input.length : end + 1;
  }
  if (c === '"') {
    let j = i + 1;
    while (j < input.length && input[j] !== '"') j += input[j] === "\\" ? 2 : 1;
    return j + 1;
  }
  if (c === "$" && input[i + 1] === "(") {
    let depth = 0;
    for (let j = i + 1; j < input.length; j++) {
      if (input[j] === "(") depth++;
      else if (input[j] === ")" && --depth === 0) return j + 1;
    }
    return input.length;
  }
  return i;
}

/**
 * What bash makes of the unquoted character at `i` of `input`: "brace" for the `{` of a brace list (an unquoted comma
 * inside, or a sequence), "glob" for `*`, `?` or a `[` closed later in the word, else undefined.
 */
export function rewrittenAt(input: string, i: number): "brace" | "glob" | undefined {
  const c = input[i];
  if (c === "*" || c === "?") return "glob";
  if (c !== "[" && c !== "{") return undefined;
  let depth = 0;
  let comma = false;
  for (let j = i; j < input.length; ) {
    const after = skipQuoted(input, j);
    if (after > j) {
      j = after;
      continue;
    }
    const d = input[j]!;
    if (END.has(d)) return undefined;
    // `]` right after `[` (or `[!`, `[^`) is a member, not the end (bash(1), Pattern Matching).
    if (c === "[" && d === "]" && j > i + 1 && !(j === i + 2 && "!^".includes(input[i + 1]!))) return "glob";
    if (c === "{") {
      if (d === "{") depth++;
      else if (d === "}" && --depth === 0) return comma || SEQUENCE.test(input.slice(i + 1, j)) ? "brace" : undefined;
      else if (d === "," && depth === 1) comma = true;
    }
    j++;
  }
  return undefined;
}

/** True when bash would glob an unquoted variable's value: it holds `*`, `?` or a closed `[...]`. */
export const globsValue = (value: string): boolean => /[*?]/.test(value) || [...value].some((c, k) => c === "[" && rewrittenAt(value, k) === "glob");
