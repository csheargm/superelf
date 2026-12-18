// A seeded random integer for property tests, so a failure repeats. mulberry32: 32-bit integer steps, every bit exact.
// Not `seed = (seed * 1103515245 + 12345) % 2147483648; seed % n`: in floats that product passes 2^53 and loses its low
// bits, so `% 6` gave only 0, 2 and 4 and whole branches of a property test never ran (found 2026-12-18).
export function seeded(seed) {
  let s = seed | 0;
  return (n) => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}
