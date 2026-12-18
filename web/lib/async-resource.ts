// Pure helpers behind `useAsyncResource` (see use-async-resource.ts). They live
// in their own module so the stale-response and error-message rules can be unit
// tested without rendering React.

/**
 * Hands out numbered tickets for loads. Only the most recent ticket is
 * "current", so a slow response from an earlier load (or from before an
 * unmount or a dependency change) is recognised and dropped.
 *
 * Typical usage inside an async load:
 *
 *   const ticket = guard.next();
 *   const data = await fetchThing();
 *   if (!guard.isCurrent(ticket)) return; // a newer load or an unmount won
 *   setState(data);
 */
export type LatestGuard = {
  /** Start a new load. Every earlier ticket stops being current. */
  next(): number;
  /** Whether this ticket is still the latest one. */
  isCurrent(ticket: number): boolean;
  /** Make every outstanding ticket stale, e.g. on unmount. */
  cancel(): void;
};

/**
 * Creates an independent guard. Each call has its own counter, so separate
 * hooks or components never invalidate each other's loads.
 */
export function createLatestGuard(): LatestGuard {
  // Counter of the most recently issued ticket. A ticket is current only
  // while it still equals this value.
  let latest = 0;
  return {
    // Pre-increment so the first ticket is 1 and every ticket is unique.
    next: () => ++latest,
    // Strict equality: any newer ticket (or a cancel) makes older ones false.
    isCurrent: (ticket) => ticket === latest,
    // Bump the counter without handing out a ticket. Nothing issued so far
    // can match it, so all in-flight loads are treated as stale. The guard
    // stays usable afterwards: a later next() simply issues a fresh ticket,
    // which matters when an effect is cleaned up and re-run (e.g. React
    // Strict Mode in development).
    cancel: () => {
      latest += 1;
    },
  };
}

/**
 * Returns the text to show for a failed load: the error's own message when
 * it has a usable one, otherwise the caller's fallback.
 *
 * Accepts `unknown` because anything can be thrown in JavaScript (an Error,
 * a plain object, a string, undefined...).
 *
 * @param cause - Whatever was caught or rejected with.
 * @param fallback - Generic message used when `cause` has no readable message.
 */
export function errorMessage(cause: unknown, fallback: string): string {
  // Only objects can carry a `message`. This also screens out null and
  // undefined. Thrown primitives (e.g. `throw "oops"`) fall through to the
  // fallback rather than being shown raw.
  // `in` also finds inherited properties, so real Error instances match even
  // though `message` lives on the prototype chain.
  if (cause && typeof cause === "object" && "message" in cause) {
    const message = (cause as { message?: unknown }).message;
    // Require a non-empty string: a numeric or empty message would give the
    // user nothing useful, so those also use the fallback.
    if (typeof message === "string" && message.length > 0) return message;
  }
  return fallback;
}
