# Problem 4 — Three ways to sum to n

Three implementations of `sum_to_n(n: number): number`, plus the complexity of each.

- [`sumToN.ts`](./sumToN.ts) — the implementations.
- [`sumToN.test.ts`](./sumToN.test.ts) — 27 Vitest cases.

## The three

| Function     | Paradigm               | Time     | Space    | Cost                                                  |
| ------------ | ---------------------- | -------- | -------- | ----------------------------------------------------- |
| `sum_to_n_a` | imperative loop        | **O(n)** | **O(1)** | Nothing clever. Nothing to get wrong.                 |
| `sum_to_n_b` | functional fold        | **O(n)** | **O(n)** | Allocates the whole `[1..n]` range before folding it. |
| `sum_to_n_c` | closed form `n(n+1)/2` | **O(1)** | **O(1)** | Exact only while `n ≤ 94_906`.                        |

Three paradigms, not three loops. Two `for` variants would satisfy the letter of "3 unique implementations" and say nothing. Imperative / functional / mathematical gives the trade-off something to be about.

All three return `0` for `n ≤ 0`. The brief says "any integer" but never says what a negative summand means, so an empty range sums to zero.

## Trade-offs

- `n ≤ 1_000`: all three are instant. Pick on clarity.
- `n` in 10⁴–10⁶: loop and formula tie. The fold is measurably slower — the array is real memory.
- `n` near the safe-integer ceiling: only the formula stays O(1). The others stay correct, just linear.
- The formula is the easiest to read _if you know the identity_ and the hardest if you don't. Readability is reader-relative.
- The fold is the only one that extends. `.filter()` before `.reduce()` and you have "sum of a filtered range". The other two need rewriting.

### Why not recursion

A tail-recursive version was the first draft. V8 does not implement tail-call optimisation, so it blows the stack around n = 10_000 — exactly where the test matrix tops out. Capping the test at n = 1_000 to protect the implementation is backwards. Swapped it for the fold, which survives the full input range and contrasts better anyway.

## Running

```bash
pnpm install
pnpm test src/problem4     # 27 cases, ~5ms
pnpm typecheck
```

7 inputs × 3 implementations = 21 cases, plus 6 that assert all three agree. The consistency block is the one that matters: it catches an off-by-one in the loop or a sign flip in the formula that a per-function test would let through.
