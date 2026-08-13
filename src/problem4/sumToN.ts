/**
 * Three ways to compute 1 + 2 + … + n.
 *
 * The brief guarantees the result fits in Number.MAX_SAFE_INTEGER.
 *
 * n ≤ 0 returns 0. The brief says "any integer" but never defines a negative
 * summand, so an empty range sums to zero. Stated here so it reads as a
 * decision, not an accident.
 */

/**
 * Imperative loop. Time O(n), space O(1).
 *
 * The one you reach for by default. No allocation, no stack risk, no maths a
 * reader has to recognise.
 */
export const sum_to_n_a = (n: number): number => {
  if (n <= 0) return 0;
  let total = 0;
  for (let i = 1; i <= n; i++) total += i;
  return total;
};

/**
 * Functional fold over a materialised range. Time O(n), space O(n).
 *
 * Reads as "the sum of [1..n]". Pays for that with ~8n bytes of array and the
 * GC pressure that follows, which makes it the slowest of the three at scale.
 * Earns its keep when the range and the aggregate belong together — chain a
 * .filter() in and the other two can't follow.
 */
export const sum_to_n_b = (n: number): number =>
  n <= 0 ? 0 : Array.from({ length: n }, (_, i) => i + 1).reduce((acc, v) => acc + v, 0);

/**
 * Closed form, n(n+1)/2. Time O(1), space O(1).
 *
 * Constant time at any n. Exact while n × (n+1) ≤ 2^53 − 1, i.e. n ≤ 94_906;
 * past that IEEE-754 loses precision silently. The brief's guarantee on the
 * result keeps every valid input inside that range.
 *
 * Cheapest to run, most expensive to read — unless you already know Gauss.
 */
export const sum_to_n_c = (n: number): number => (n <= 0 ? 0 : (n * (n + 1)) / 2);
