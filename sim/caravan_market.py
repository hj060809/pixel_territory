"""사막 상단의 교환 규칙 (docs/CARAVAN_PLAN.md 1장). 계산은 모두 여기 (수치는 rules.CARAVAN).

자원 네 가지: 식량, 목재, 석재, 유황 (K = 4).
- 상단 창고 pool[k]: 판 하나에 하나, 모든 나라가 함께 쓴다.
- 목표 goal[k] = 살아 있는 나라들이 가진 양의 합 / 나라 수 (한 나라의 평균). 창고가 목표보다 적으면 1초에 목표의 refill만큼 채운다.
  목표보다 많으면 그대로 둔다 (누가 판 자원은 남는다).
- 귀중도 v[k] = (판 전체 양 T의 평균) / T[k], T = 창고 + 모든 나라. 드문 자원일수록 비싸다 (vmax까지).
- 사는 값: 창고가 줄어들수록 비싸진다. 창고가 P일 때 한 개의 값 = v[r] × (goal[r] / P)^½.
  a개를 사면 P에서 P − a까지 그 값을 더한다 (적분): v × √goal × 2 (√P − √(P − a)). 한 번에 창고의 max_frac까지만.
- 치르기: r을 뺀 내 자원에서, 내가 가진 비율대로 값을 나눠 내고, 자원마다 낼 양 = 몫 / 그 자원의 귀중도.
  가진 것보다 많이 내야 하면 살 수 있는 만큼으로 줄인다. 받을 자원의 한도 (빈자리)도 넘지 않는다.
"""
from __future__ import annotations

import numpy as np

from sim import rules as R

K = 4
NAMES = ('식량', '목재', '석재', '유황')


def values(pool, holdings) -> np.ndarray:
    """귀중도 v[k]. holdings: (나라 수, K) 살아 있는 나라들이 가진 양."""
    T = np.asarray(pool, np.float64) + np.asarray(holdings, np.float64).sum(axis=0)
    mean = T.mean()
    if mean <= 0:
        return np.ones(K)
    return np.minimum(mean / np.maximum(T, 1e-9), R.CARAVAN['vmax'])


def goals(holdings) -> np.ndarray:
    h = np.asarray(holdings, np.float64)
    return h.sum(axis=0) / max(len(h), 1)


def cost(pool_r: float, goal_r: float, v_r: float, a: float) -> float:
    """창고가 pool_r인 자원 a개의 값 (사는 동안 비싸지는 몫까지)."""
    if a <= 0:
        return 0.0
    g = max(goal_r, pool_r, 1e-9)                         # 목표가 창고보다 작으면 (판 자원이 넘칠 때) 창고 기준
    return v_r * np.sqrt(g) * 2.0 * (np.sqrt(pool_r) - np.sqrt(max(pool_r - a, 0.0)))


def pay_for(value: float, mine, v, r: int) -> np.ndarray:
    """값 value를 r을 뺀 내 자원에서 가진 비율대로 나눠 낼 양 (자원마다)."""
    m = np.asarray(mine, np.float64).copy()
    m[r] = 0.0
    tot = m.sum()
    if tot <= 0 or value <= 0:
        return np.zeros(K)
    return value * (m / tot) / np.asarray(v, np.float64)


def quote(pool, holdings, mine, r: int, a: float, room: float = float('inf')):
    """자원 r을 a만큼 청할 때: (받을 양, 낼 양[K], 값). 창고의 max_frac, 받을 자리 room, 낼 수 있는 만큼으로 줄인다."""
    pool = np.asarray(pool, np.float64)
    v, g = values(pool, holdings), goals(holdings)
    a = float(min(a, pool[r] * R.CARAVAN['max_frac'], max(room, 0.0)))
    if a <= 0:
        return 0.0, np.zeros(K), 0.0
    mine = np.asarray(mine, np.float64)

    def ok(x):
        p = pay_for(cost(pool[r], g[r], v[r], x), mine, v, r)
        return bool(np.all(p <= mine + 1e-6)) and (x <= 0 or p.sum() > 0)

    if not ok(a):                                         # 낼 수 있는 만큼으로 줄인다 (이분 탐색)
        lo, hi = 0.0, a
        for _ in range(40):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if ok(mid) else (lo, mid)
        a = float(np.floor(lo))
    if a <= 0:
        return 0.0, np.zeros(K), 0.0
    val = cost(pool[r], g[r], v[r], a)
    return a, pay_for(val, mine, v, r), float(val)


def refill(pool, goal, dt: float) -> np.ndarray:
    """목표보다 적은 자원만 천천히 채운다 (목표보다 많으면 그대로)."""
    pool = np.asarray(pool, np.float64).copy()
    goal = np.asarray(goal, np.float64)
    low = pool < goal
    pool[low] = np.minimum(goal[low], pool[low] + goal[low] * R.CARAVAN['refill'] * dt)
    return pool


class Market:
    """판의 상단 창고 (world.market). 처음엔 목표만큼 들고 시작한다."""

    def __init__(self, world):
        self.w = world
        self.pool = goals(self.holdings())
        self._t = 0.0

    def holdings(self) -> np.ndarray:
        """살아 있는 나라들이 가진 양 (나라 수, K): 식량·목재·석재·유황."""
        rows = [list(n.res[:3]) + [n.sulfur] for n in self.w.nations if n.alive]
        return np.array(rows, np.float64) if rows else np.zeros((0, K))

    @staticmethod
    def mine(nat) -> np.ndarray:
        return np.array(list(nat.res[:3]) + [nat.sulfur], np.float64)

    @staticmethod
    def room(nat, r: int) -> float:
        """나라가 자원 r을 더 받을 수 있는 자리 (자원 한도, sim/storage.py)."""
        have = nat.sulfur if r == 3 else nat.res[r]
        return max(float(nat.caps[r]) - float(have), 0.0)

    def update(self, dt: float) -> None:
        self._t += dt
        if self._t >= 0.5:
            h = self.holdings()
            if len(h):
                self.pool = refill(self.pool, goals(h), self._t)
            self._t = 0.0

    def quote(self, nid: int, r: int, a: float):
        nat = self.w.nations[nid]
        return quote(self.pool, self.holdings(), self.mine(nat), r, a, self.room(nat, r))

    def trade(self, nid: int, r: int, a: float, give=None, pay=None) -> float:
        """교환을 마친다: 나라가 pay를 내고 r을 give만큼 받는다 (없으면 지금 값으로 매긴다). 반환: 받은 양.
        상단이 오가는 동안 (2단계) 값은 청할 때 정한 것을 쓰고, 그사이 모자라게 됐으면 가진 만큼만 낸 비율로 줄인다."""
        nat = self.w.nations[nid]
        if give is None or pay is None:
            give, pay, _ = self.quote(nid, r, a)
        pay = np.asarray(pay, np.float64)
        mine = self.mine(nat)
        f = 1.0
        need = pay > 1e-9
        if need.any():
            f = float(min(1.0, np.min(mine[need] / pay[need])))
        give, pay = float(min(give * f, self.pool[r], self.room(nat, r))), pay * f
        if give <= 0:
            return 0.0
        for k in range(3):
            nat.res[k] = float(nat.res[k] - pay[k])
        nat.sulfur = float(nat.sulfur - pay[3])
        if r == 3:
            nat.sulfur += give
        else:
            nat.res[r] += give
        self.pool = self.pool + pay
        self.pool[r] -= give
        return give
