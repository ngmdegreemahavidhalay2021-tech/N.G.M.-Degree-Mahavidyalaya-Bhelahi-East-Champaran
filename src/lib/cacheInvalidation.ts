export type ErpCacheKey =
  | 'collegeStats'
  | 'practicalMarks'
  | 'memoSelection'
  | 'subjectTypes'
  | 'nepMaster'
  | 'nepRules'
  | 'majorIncharges'
  | 'subjectUpdate'
  | 'ciaMarks';

const registry = new Map<ErpCacheKey, Set<() => void>>();

/**
 * Registers a module's cache invalidation callback without creating circular imports.
 */
export function registerCacheInvalidator(key: ErpCacheKey, fn: () => void): () => void {
  if (!registry.has(key)) {
    registry.set(key, new Set());
  }
  registry.get(key)!.add(fn);
  return () => {
    registry.get(key)?.delete(fn);
  };
}

/**
 * Invalidates registered cross-module caches after Firestore mutations.
 */
export function invalidateCrossModuleCaches(targets?: ErpCacheKey[]): void {
  const keys = targets && targets.length > 0 ? targets : Array.from(registry.keys());
  keys.forEach((key) => {
    const fns = registry.get(key);
    if (!fns) return;
    fns.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore individual invalidator errors
      }
    });
  });
}
