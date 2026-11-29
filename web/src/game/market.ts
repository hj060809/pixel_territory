// 사막 상단의 교환 미리보기: 서버 sim/caravan_market.py quote와 같은 식 (값은 서버가 청할 때 다시 매긴다).
// 창고 (pool)는 서버의 'market' 메시지, 나라들의 자원은 상태 메시지 (nations)에서.

import type { GameState } from './state.ts';

export const RES_NAMES = ['식량', '목재', '석재', '유황'];
const K = 4;

function values(pool: number[], hold: number[][], vmax: number): number[] {
  const T = pool.map((p, k) => p + hold.reduce((s, h) => s + h[k], 0));
  const mean = T.reduce((a, b) => a + b, 0) / K;
  if (mean <= 0) return [1, 1, 1, 1];
  return T.map((t) => Math.min(mean / Math.max(t, 1e-9), vmax));
}

const goals = (hold: number[][]) => [0, 1, 2, 3].map((k) => hold.reduce((s, h) => s + h[k], 0) / Math.max(hold.length, 1));

function cost(poolR: number, goalR: number, vR: number, a: number): number {
  if (a <= 0) return 0;
  const g = Math.max(goalR, poolR, 1e-9);
  return vR * Math.sqrt(g) * 2 * (Math.sqrt(poolR) - Math.sqrt(Math.max(poolR - a, 0)));
}

function payFor(value: number, mine: number[], v: number[], r: number): number[] {
  const m = mine.slice();
  m[r] = 0;
  const tot = m.reduce((a, b) => a + b, 0);
  if (tot <= 0 || value <= 0) return [0, 0, 0, 0];
  return m.map((x, k) => (value * x) / tot / v[k]);
}

/** 자원 r을 a만큼 청할 때 [받을 양, 낼 양 4]. 창고의 max_frac, 받을 자리, 낼 수 있는 만큼으로 줄인다. */
export function quote(st: GameState, r: number, a: number): [number, number[]] {
  const pool = st.market?.pool, C = st.info.rules.caravan;
  const me = st.nations[st.info.me];
  if (!pool || !C || !me) return [0, [0, 0, 0, 0]];
  const hold = st.nations.filter((n) => n.alive).map((n) => [n.res[0], n.res[1], n.res[2], n.sulfur]);
  const mine = [me.res[0], me.res[1], me.res[2], me.sulfur];
  const v = values(pool, hold, C.vmax), g = goals(hold);
  const room = Math.max((me.caps?.[r] ?? Infinity) - mine[r], 0);
  a = Math.min(a, pool[r] * C.max_frac, room);
  if (a <= 0) return [0, [0, 0, 0, 0]];
  const ok = (x: number) => {
    const p = payFor(cost(pool[r], g[r], v[r], x), mine, v, r);
    return p.every((q, k) => q <= mine[k] + 1e-6) && (x <= 0 || p.some((q) => q > 0));
  };
  if (!ok(a)) {
    let lo = 0, hi = a;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; }
    a = Math.floor(lo);
  }
  a = Math.floor(a);
  if (a <= 0) return [0, [0, 0, 0, 0]];
  return [a, payFor(cost(pool[r], g[r], v[r], a), mine, v, r)];
}
