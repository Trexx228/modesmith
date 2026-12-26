/**
 * Resolve strict mode for `bb modesmith connect`.
 * With no flags the current plugin setting wins (strict by default); explicit
 * --strict/--no-strict overrides it; combining both is rejected.
 * @param {string[]} argv
 * @param {boolean | undefined} currentStrict
 * @returns {boolean}
 */
export function resolveConnectStrict(argv, currentStrict = true) {
  const args = Array.isArray(argv) ? argv : [];
  const wantsStrict = args.includes("--strict");
  const wantsNoStrict = args.includes("--no-strict");
  if (wantsStrict && wantsNoStrict) {
    throw new Error("Use either --strict or --no-strict, not both");
  }
  if (wantsNoStrict) return false;
  if (wantsStrict) return true;
  return typeof currentStrict === "boolean" ? currentStrict : true;
}
