"""사막 상단의 오가기 (docs/CARAVAN_PLAN.md 2장). 교환 계산은 sim/caravan_market.py.

1. 청하기 (request): 내 다 지은 거점에서 자원 r을 a만큼. 값은 지금 매겨 정해 두고 (청할 때), 상단 창고에서 짐만큼 떼어 둔다.
   한 나라에 한 번에 상단 하나.
2. 나타남: rules.CARAVAN delay초 사이 (모든 부족 같다) 뒤. 출발 자리 = 지도 맨 가장자리 칸 (땅·바다) 중 사막에서 가장 가까운 칸들
   (지도에 사막이 없으면 가장 더운 땅에서 가장 가까운 칸들) — 그중 거점에 가장 빨리 닿는 곳. 가장자리에서 걸어 들어오고 걸어 나간다
   (화면은 가장자리에 가까울수록 흐리게: 지도 밖에서 오가는 것처럼).
3. 오기 (come): 걷기와 배를 함께 따지는 가장 빠른 길 (sim/kernels/route.py: 땅 한 칸 1/speed초, 바다 한 칸 1/sea_speed초,
   배에 타거나 내릴 때마다 hop초). 그래서 타고 내리는 수고가 아까운 짧은 바다는 걸어서 돌아가고, 내렸다 다시 타지 않는다.
   바다 구간은 항구 없이 해안에서 바로 상선을 탄다 (출발 자리가 바다면 처음부터 상선). 배에 탄 것은 보이지 않고 맞지 않는다.
   타기: 앞장선 것이 해안에 닿으면 멈추고, 모두 한 줄로 서서 맨 앞부터 하나씩 배에 오른다 (board_t초가 지나면 남은 것도 태운다).
   내리기: 배가 닿으면 하나씩 (unload_gap초마다) 내려 줄지어 걷고, 다 내리면 배가 사라진다.
   청한 거점이 무너지면 가장 가까운 다른 거점으로, 거점이 없으면 돌아간다.
4. 교환 (trade): 거점에 닿아 trade_t초. 정해 둔 값을 낸다. 그사이 모자라게 됐으면 가진 만큼 낸 비율만큼만 받는다 (받을 한도도).
5. 돌아가기 (go): 왔던 자리로 돌아가 나간다. 나가면 받은 값과 못 판 짐을 창고에 넣는다.
화면 (server/protocol.py caravans): 나라, 자리, 상태 (1 오기, 2 교환, 3 돌아가기), 짐 (자원 번호, 실었나).

호위와 약탈 (3단계, docs/CARAVAN_PLAN.md 3장):
- 상인·낙타 둘·호위병은 병사 (상단 편 rules.CARAVAN_OWN): 저절로 덤비지도, 저절로 맞지도 않는다. 명령해야 친다.
  상인·낙타는 길을 따라 gap칸 간격으로, 호위병은 그 양옆에서 함께 걷는다 (상단이 옮긴다).
- 누가 상단 유닛을 노리거나 체력이 깎이면 호위병이 친 나라의 병사를 행렬 둘레 fight_r칸 안에서 상대한다 (상단은 멈추지 않고 계속 간다,
  호위병은 행렬에서 fight_r × 1.5칸보다 멀어지면 돌아온다, calm초 동안 공격이 없으면 모두 제자리로).
- 상인·낙타가 쓰러지면 그냥 죽는다: 실은 것 (오는 길: 짐, 돌아가는 길: 받은 값)을 남은 수로 나눈 몫을 마지막으로 노린 나라가 가져간다
  (한도 안에서). 남은 상단은 가던 길을 그대로 간다 (오는 길이면 남은 짐만큼만 교환). 모두 쓰러지면 상단은 거기서 끝나고,
  남은 호위병은 싸움이 끝나면 사라진다. 돌아가는 상단을 턴 나라는 raiders에 (4단계 사막 군대).
- 모두 나가면 실은 것은 창고로, 호위병도 함께 사라진다.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from sim import rules as R
from sim.entities import ATTACK
from sim import tribes
from sim.caravan_market import NAMES, K
from sim.kernels.route import INF, descend, times

WAIT, COME, TRADE, GO = 0, 1, 2, 3


class CaravanShip:
    """바다를 건너는 상단의 상선: 전함이 노릴 수 있는 배처럼 (sim/boats.py hunt·_impact가 x, y, alive, own, kind를 본다).
    맞으면 배에 탄 상인·낙타·호위병 중 하나가 다친다 (Caravans.hit_ship). 저절로 노려지지는 않는다 (명령해야)."""
    kind = 'merchant'
    own = R.CARAVAN_OWN

    def __init__(self, caravans, c):
        self.cs, self.c = caravans, c

    @property
    def id(self):
        return -self.c.id

    @property
    def x(self):
        return self.c.x

    @property
    def y(self):
        return self.c.y

    @property
    def alive(self):
        c, u = self.c, self.cs.w.units
        return c in self.cs.list and c.mode == 'sail' and not c.dead \
            and any(u.aboard[i] for i, _ in self.cs._alive(c.members) + self.cs._alive(c.escorts))


@dataclass
class Caravan:
    id: int
    own: int                         # 청한 나라
    r: int                           # 받을 자원
    give: float                      # 짐 (r의 양)
    pay: np.ndarray                  # 청할 때 정한 값 (자원마다 낼 양)
    hall: int                        # 가는 거점 (번호, gen)
    hall_gen: int
    state: int = WAIT
    t: float = 0.0                   # WAIT·TRADE 남은 시간
    path: np.ndarray | None = None   # (N, 2) [y, x] 칸, 지금 가는 길
    dist: np.ndarray | None = None   # 길을 따라 잰 거리 (누적)
    pos: float = 0.0                 # 길 위 거리
    x: float = 0.0
    y: float = 0.0
    start: tuple = (0, 0)            # 나타난 칸 (y, x)
    carry: np.ndarray = field(default_factory=lambda: np.zeros(K))   # 돌아가는 길에 실은 것 (받은 값 + 못 판 짐)
    load: np.ndarray = field(default_factory=lambda: np.zeros(K))    # 지금 실은 것 (오는 길: 짐, 돌아가는 길: 값). 털리면 줄어든다
    members: list = field(default_factory=list)      # 상인·낙타 [(유닛 번호, gen)] (앞장서는 것부터)
    escorts: list = field(default_factory=list)      # 호위병 [(유닛 번호, gen)]
    hp: dict = field(default_factory=dict)           # 지난 걸음의 체력 (깎였나)
    hit_by: dict = field(default_factory=dict)       # 유닛 → 마지막으로 노린 나라
    foes: set = field(default_factory=set)           # 상단을 친 나라들
    fight: float = 0.0                               # 싸우는 중 남은 시간 (공격이 없으면 줄어든다)
    retarget: float = 0.0
    broken: bool = False                             # 털려서 돌아가는 중
    traded: bool = False                             # 교환을 마쳤다
    raiders: set = field(default_factory=set)        # 돌아가는 상단을 턴 나라 (4단계 사막 군대)
    sea: bool = False                                # 상선이 보인다 (타는 중·가는 중·내리는 중)
    mode: str = 'walk'                               # walk 걷기 / board 해안에서 배에 타는 중 / sail 배로 가는 중 / unload 내리는 중
    layer: np.ndarray | None = None                  # 길의 칸마다 0 땅 / 1 배
    legs: list = field(default_factory=list)         # 길의 바다 구간 [(첫 바다 칸 거리, 마지막 바다 칸 거리)]
    tdist: dict = field(default_factory=dict)        # 유닛마다 길 위 목표 거리 (뒤로 가지 않게)
    released: int = 0                                # 내린 수 (unload)
    floor: float = 0.0                               # 뒤따르는 것이 이 거리보다 뒤로 가지 않는다 (막 내린 해안)
    mt: float = 0.0                                  # board·unload 남은 시간
    dead: bool = False                               # 상인·낙타가 모두 쓰러졌다 (상단 끝: 남은 호위병은 싸움이 끝나면 사라진다)
    ship: object = None                              # 전함이 노리는 상선 (CaravanShip, 바다를 건널 때)
    sea_loot: dict = field(default_factory=dict)     # 상선을 친 나라마다 가져간 것 (침몰할 때 한 번에 알린다)
    rechase_at: float = 0.0                          # 쫓는 병사들이 다음에 길을 새로 받을 때
    attackers: dict = field(default_factory=dict)    # 상단을 치라고 명령받은 병사 {유닛: gen}: 노리던 것이 쓰러지면 가까운 다음 것을 친다


class Caravans:
    def __init__(self, world):
        self.w = world
        self.list: list[Caravan] = []
        self._next = 1

    def center(self, c: Caravan):
        """상단이 보이는 자리 (x, y): 살아 있는 상인·낙타의 실제 자리의 가운데 (늘 이어서 움직인다: 화면의 아이콘·말풍선).
        길 위의 앞장 자리 (c.x, c.y)는 내리거나 돌아설 때 건너뛰므로 쓰지 않는다. 상인·낙타가 없으면 앞장 자리."""
        u = self.w.units
        ms = [i for i, _ in self._alive(c.members)]
        if not ms:
            return float(c.x), float(c.y)
        return float(u.x[ms].mean()), float(u.y[ms].mean())

    def hp(self, c: Caravan) -> float:
        """상단 체력 비율: 살아 있는 상인·낙타의 체력 합 / 처음 체력 합 (상선의 체력 막대)."""
        u = self.w.units
        full = sum(R.UNIT_STATS[k]['hp'] for k in (R.TRADER, R.CAMEL, R.CAMEL))
        return float(sum(max(float(u.hp[i]), 0.0) for i, _ in self._alive(c.members)) / full)

    def ship_at(self, y: float, x: float, r: float = 3.0):
        """(y, x)에서 r칸 안의 바다를 건너는 상선 (전함이 노린다), 없으면 None."""
        for c in self.list:
            if c.mode == 'sail' and not c.dead and np.hypot(c.x - x, c.y - y) <= r:
                if c.ship is None:
                    c.ship = CaravanShip(self, c)
                return c.ship if c.ship.alive else None
        return None

    def hit_ship(self, c: Caravan, dmg: float, by: int) -> None:
        """상선이 맞았다: 배에 탄 것 중 하나 (상인·낙타 먼저)가 다친다. 쓰러지면 그 몫은 친 나라에게 (_losses)."""
        w, u = self.w, self.w.units
        on = [i for i, _ in self._alive(c.members) if u.aboard[i]] or [i for i, _ in self._alive(c.escorts) if u.aboard[i]]
        if not on:
            return
        i = on[int(w.rng.integers(len(on)))]
        u.hp[i] -= dmg
        w.diplo.hits[by, R.CARAVAN_OWN] += dmg
        c.hit_by[i] = by
        c.foes.add(by)
        c.fight = R.CARAVAN['escort']['calm']
        if u.hp[i] <= 0:
            u.alive[i] = False

    def of(self, nid: int) -> Caravan | None:
        return next((c for c in self.list if c.own == nid), None)

    # ------------------------------------------------------------- 청하기
    def request(self, nid: int, b: int, r: int, a: float) -> bool:
        w, bl = self.w, self.w.builds
        if not (0 <= r < K) or a <= 0:
            return False
        if not (bl.alive[b] and bl.own[b] == nid and bl.kind[b] == R.HALL and bl.prog[b] >= 1):
            w.say('사막 상단은 다 지은 내 거점에서 부를 수 있습니다', to=nid)
            return False
        if self.of(nid) is not None:
            w.say('이미 사막 상단이 오가고 있습니다 (한 번에 하나)', to=nid)
            return False
        give, pay, _ = w.market.quote(nid, r, a)
        if give < 1:
            w.say(f'사막 상단: {R.josa(NAMES[r], "을", "를")} 살 수 없습니다 (상단 창고가 비었거나, 낼 자원이 없거나, 한도가 찼습니다)', to=nid)
            return False
        give = float(np.floor(give))
        give, pay, _ = w.market.quote(nid, r, give)
        w.market.pool[r] -= give                                 # 짐으로 떼어 둔다
        lo, hi = R.CARAVAN['delay']
        c = Caravan(self._next, nid, r, give, np.asarray(pay, np.float64), int(b), int(bl.gen[b]),
                    t=float(w.rng.uniform(lo, hi)) if hasattr(w, 'rng') else float(np.random.uniform(lo, hi)))
        self._next += 1
        self.list.append(c)
        w.say(f'사막 상단을 불렀습니다: {NAMES[r]} {give:.0f} ← ' + self._fmt(pay), to=nid)
        return True

    @staticmethod
    def _fmt(pay) -> str:
        return ' · '.join(f'{NAMES[k]} {v:.0f}' for k, v in enumerate(pay) if v >= 0.5) or '없음'

    # ------------------------------------------------------------- 길
    def _spawn_cells(self):
        """출발할 수 있는 칸들: 지도 맨 가장자리 칸 중 지금 지날 수 있는 칸 (땅 또는 배가 다니는 물: 계절마다 얼음이 바뀐다) 가운데
        사막에서 가장 가까운 칸들. 사막은 큰 덩어리만 (desert_min칸 이상이고 가장 큰 사막의 desert_frac 이상: 설원 속 모래 몇 칸은 빼고).
        그런 사막이 없으면 가장 더운 땅 (기온 위 5%)에서 가장 가까운 칸들.
        사막까지의 거리는 한 번만 잰다 (지형은 바뀌지 않는다)."""
        from scipy import ndimage
        m = self.w.map
        got = m.__dict__.get('_caravan_ring')
        if got is None:
            ring = np.zeros(m.walk.shape, bool)
            ring[0, :] = ring[-1, :] = ring[:, 0] = ring[:, -1] = True
            ys, xs = np.nonzero(ring)
            src = tribes.zones(m)[1]                             # 사막 지역: 큰 덩어리만 (설원 속 모래 몇 칸은 사막이 아니다)
            lab, n = ndimage.label(src)
            if n:
                size = np.bincount(lab.ravel())[1:]
                big = np.flatnonzero(size >= max(R.CARAVAN['desert_min'], size.max() * R.CARAVAN['desert_frac'])) + 1
                src = np.isin(lab, big)
            if not src.any():                                    # (큰) 사막이 없다: 가장 더운 땅
                scene = getattr(m, 'scene', None)
                if scene is not None and getattr(scene, 'climate', None) is not None and m.land.any():
                    t = np.asarray(scene.climate[0], np.float32)
                    src = m.land & (t >= np.quantile(t[m.land], 0.95))
            d = ndimage.distance_transform_edt(~src)[ys, xs] if src.any() else np.zeros(len(ys))
            got = m.__dict__['_caravan_ring'] = (ys, xs, d)
        ys, xs, d = got
        ok = (m.walk | m.nav)[ys, xs]
        if not ok.any():
            return ys[:0], xs[:0]
        ys, xs, d = ys[ok], xs[ok], d[ok]
        near = d <= d.min() + 6.0
        return ys[near], xs[near]

    def _times(self, ty: int, tx: int) -> np.ndarray:
        """(ty, tx) 땅 칸까지 걸리는 시간 [층, y, x] (걷기와 배, 타고 내리기를 함께)."""
        m, C = self.w.map, R.CARAVAN
        H, W = m.walk.shape
        out = np.empty((2, H, W), np.float32)
        n = 2 * H * W
        land_t = (1.0 / (C['speed'] * np.maximum(m.speed_mul, 0.05))).astype(np.float32)   # 지형마다 걷는 빠르기 (병사와 같다)
        times(m.walk, m.nav, ty, tx, land_t, np.float32(1.0 / C['sea_speed']), np.float32(C['hop']),
              out, np.empty(n * 4, np.float32), np.empty(n * 4, np.int64))
        return out

    def _route(self, out, layer: int, y: int, x: int):
        m = self.w.map
        return descend(m.walk, m.nav, out, layer, y, x)

    def _hall_spot(self, b: int):
        bl = self.w.builds
        spot = self.w.fields.snap(float(bl.y[b]), float(bl.x[b]))
        return (int(spot[0]), int(spot[1])) if spot is not None else None

    def _set_path(self, c: Caravan, route) -> None:
        """길 [(층, y, x)...]을 깐다: 거리, 바다 구간, 시작 모습 (바다에서 시작하면 배에 탄 채)."""
        r = np.asarray(route, np.int64).reshape(-1, 3)
        p = r[:, 1:].astype(np.float64)
        seg = np.hypot(np.diff(p[:, 0]), np.diff(p[:, 1])) if len(p) > 1 else np.zeros(0)
        c.path, c.layer, c.dist, c.pos = p, r[:, 0].copy(), np.concatenate(([0.0], np.cumsum(seg))), 0.0
        c.y, c.x = p[0, 0] + 0.5, p[0, 1] + 0.5
        c.legs, k = [], 0
        while k < len(r):
            if c.layer[k] != 1:
                k += 1
                continue
            j = k
            while j + 1 < len(r) and c.layer[j + 1] == 1:
                j += 1
            c.legs.append((float(c.dist[k]), float(c.dist[j])))
            k = j + 1
        c.floor, c.mt, c.released, c.tdist = 0.0, 0.0, 0, {}
        c.mode = 'sail' if c.layer[0] == 1 else 'walk'          # 바다에서 나타났다: 처음부터 배에 탄 채

    def _route_to_hall(self, c: Caravan, b: int, sy: int, sx: int) -> bool:
        spot = self._hall_spot(b)
        if spot is None:
            return False
        out = self._times(spot[0], spot[1])
        if out[0, sy, sx] >= INF:
            return False
        self._set_path(c, self._route(out, 0, sy, sx))
        return True

    def _spawn(self, c: Caravan) -> bool:
        """나타난다: 지도 가장자리의 출발 칸 중 가장 빨리 닿는 곳을 고르고 거점까지 길을 낸다. 못 하면 False."""
        m = self.w.map
        spot = self._hall_spot(c.hall)
        if spot is None:
            return False
        ys, xs = self._spawn_cells()
        if not len(ys):
            return False
        out = self._times(spot[0], spot[1])
        t = np.minimum(np.where(m.walk[ys, xs], out[0, ys, xs], INF), np.where(m.nav[ys, xs], out[1, ys, xs], INF))
        k = int(np.argmin(t))
        if t[k] >= INF:
            return False
        y, x = int(ys[k]), int(xs[k])
        layer = 0 if m.walk[y, x] and out[0, y, x] <= out[1, y, x] else 1
        c.start = (y, x)
        self._set_path(c, self._route(out, layer, y, x))
        return True

    def _nearest_hall(self, nid: int, y: float, x: float) -> int:
        halls = self.w.building_ids(nid, R.HALL, done=True)
        if not len(halls):
            return -1
        bl = self.w.builds
        return int(halls[np.argmin(np.hypot(bl.x[halls] - x, bl.y[halls] - y))])

    # ------------------------------------------------------------- 상인·낙타·호위병 (3단계)
    def _spawn_units(self, c: Caravan) -> None:
        """상인·낙타 둘과 호위병을 출발 칸에 세운다 (상단 편 rules.CARAVAN_OWN). 호위: 짐 per마다 한 명, 판이 흐른 만큼 센 병종."""
        w, u, E = self.w, self.w.units, R.CARAVAN['escort']
        x, y = c.x, c.y
        c.members = []
        for k in (R.TRADER, R.CAMEL, R.CAMEL):
            i = u.add(R.CARAVAN_OWN, k, x, y, R.UNIT_STATS[k]['hp'])
            if i >= 0:
                c.members.append((i, int(u.gen[i])))
        n = int(np.clip(E['min'] + c.give // E['per'], E['min'], E['max']))
        kinds = next(ks for t0, ks in reversed(E['tiers']) if w.time >= t0)
        pick = [int(kinds[int(w.rng.integers(len(kinds)))]) for _ in range(n)]
        if w.time >= E['tortoise']:
            pick.append(R.TORTOISE)
        c.escorts = []
        for k in pick:
            i = u.add(R.CARAVAN_OWN, k, x, y, R.UNIT_STATS[k]['hp'])
            if i >= 0:
                c.escorts.append((i, int(u.gen[i])))
        c.hp = {i: float(u.hp[i]) for i, _ in c.members + c.escorts}

    def _alive(self, refs):
        u = self.w.units
        return [(i, g) for i, g in refs if u.alive[i] and int(u.gen[i]) == g]

    def _point(self, c: Caravan, d: float):
        """길 위 거리 d (0~끝)의 자리 (x, y)와 방향 (dx, dy)."""
        d = min(max(d, 0.0), float(c.dist[-1]))
        i = int(np.searchsorted(c.dist, d, side='right') - 1)
        i = min(max(i, 0), len(c.path) - 1)
        j = min(i + 1, len(c.path) - 1)
        seg = c.dist[j] - c.dist[i]
        f = (d - c.dist[i]) / seg if seg > 0 else 0.0
        y = c.path[i, 0] + (c.path[j, 0] - c.path[i, 0]) * f + 0.5
        x = c.path[i, 1] + (c.path[j, 1] - c.path[i, 1]) * f + 0.5
        dy, dx = c.path[j, 0] - c.path[i, 0], c.path[j, 1] - c.path[i, 1]
        L = float(np.hypot(dx, dy)) or 1.0
        return x, y, dx / L, dy / L

    def _glide(self, i: int, tx: float, ty: float, speed: float, dt: float, snap: bool = False, aboard: bool = False) -> None:
        """유닛 i를 (tx, ty) 쪽으로 speed로 옮긴다 (상단이 직접 옮기는 유닛: 싸우지 않는 동안)."""
        u = self.w.units
        dx, dy = tx - float(u.x[i]), ty - float(u.y[i])
        d = float(np.hypot(dx, dy))
        step = speed * dt
        if d > 12:                                           # 멀리 떨어졌다 (싸우다 쫓아갔다): 뛰어서 돌아온다 (순간이동하지 않는다)
            step *= 2.5
        if snap or d <= step:
            u.x[i], u.y[i] = tx, ty
        else:
            u.x[i] += dx / d * step
            u.y[i] += dy / d * step
        u.moving[i] = d > 0.05
        u.state[i], u.slot[i], u.tgt[i], u.tgb[i] = 0, -1, -1, -1
        u.aboard[i] = aboard                                   # 배에 탔다 (보이지 않고 맞지 않는다)

    def _order(self, c: Caravan) -> list:
        """줄 차례: 상인·낙타 (앞장선 것부터), 그다음 호위병. 싸우는 호위병은 빼고."""
        u = self.w.units
        return [i for i, _ in self._alive(c.members) + self._alive(c.escorts) if u.state[i] != ATTACK]

    def _to(self, c: Caravan, i: int, d: float) -> float:
        """유닛 i의 길 위 목표 거리: 뒤로 가지 않는다 (이미 앞에 있으면 그 자리)."""
        d = max(d, c.floor, c.tdist.get(i, -1e9))
        c.tdist[i] = d
        return d

    def _place(self, c: Caravan, dt: float, snap: bool = False) -> None:
        """걷기: 상인·낙타는 길을 따라 (gap칸 간격), 호위병은 양옆에. 타기: 한 줄로 서서 맨 앞부터 배에 오른다.
        배: 모두 배 자리에 (보이지 않는다). 내리기: 내린 것부터 줄지어 앞으로. 싸우는 호위병은 그대로 둔다."""
        w, u, m, C = self.w, self.w.units, self.w.map, R.CARAVAN
        sp = C['speed'] * 1.6
        spd = lambda i: max(float(w.k_speed[u.kind[i]]) * 1.2, sp) if u.own[i] == R.CARAVAN_OWN and u.kind[i] < R.TRADER else sp
        sx_, sy_, _, _ = self._point(c, c.pos)
        if c.mode == 'sail':
            for i in self._order(c):
                self._glide(i, sx_, sy_, sp, dt, True, True)
            return
        if c.mode == 'board':                                    # 한 줄로: 탄 것은 배에, 남은 것은 해안에서 뒤로 줄을 선다
            rank = 0
            for i in self._order(c):
                if u.aboard[i]:
                    self._glide(i, sx_, sy_, sp, dt, True, True)
                    continue
                if rank == 0:
                    self._glide(i, sx_, sy_, spd(i), dt)
                    if np.hypot(u.x[i] - sx_, u.y[i] - sy_) < 0.5:
                        u.aboard[i] = True                       # 배에 올랐다
                else:
                    x, y, _, _ = self._point(c, self._to(c, i, c.pos - 0.6 - rank * C['queue']))
                    self._glide(i, x, y, spd(i), dt)
                rank += 1
            return
        if c.mode == 'unload':                                   # 내린 것은 줄지어 앞으로, 아직 안 내린 것은 배에
            q = 0
            for i in self._order(c):
                if q < c.released:
                    if u.aboard[i]:
                        self._glide(i, sx_, sy_, sp, dt, True, False)   # 배 자리에서 내린다
                    x, y, _, _ = self._point(c, self._to(c, i, c.pos + 1.0 + (c.released - 1 - q) * C['queue']))
                    self._glide(i, x, y, spd(i), dt)
                else:
                    self._glide(i, sx_, sy_, sp, dt, True, True)
                q += 1
            return
        gaps = (0.0,) + tuple(C['gap'])
        for k, (i, _) in enumerate(c.members):
            if not u.alive[i]:
                continue
            x, y, _, _ = self._point(c, self._to(c, i, c.pos - gaps[min(k, len(gaps) - 1)]))
            self._glide(i, x, y, sp, dt, snap)
            if c.state == TRADE:
                u.moving[i] = False
        for k, (i, g) in enumerate(c.escorts):
            if not (u.alive[i] and int(u.gen[i]) == g) or u.state[i] == ATTACK:
                continue
            x, y, ex, ey = self._point(c, self._to(c, i, c.pos - 2.0 - (k // 2) * 4.5))
            side = 2.4 if k % 2 else -2.4
            ox, oy = x - ey * side, y + ex * side
            if 0 <= int(oy) < m.H and 0 <= int(ox) < m.W and m.walk[int(oy), int(ox)] and m.walk[int(y), int(x)]:
                x, y = ox, oy
            self._glide(i, x, y, spd(i), dt, snap)

    def _watch(self, c: Caravan) -> None:
        """누가 상단을 치나: 상단 유닛을 노리는 나라의 병사 (마지막으로 노린 나라를 유닛마다 적는다), 깎인 체력."""
        w, u = self.w, self.w.units
        nn = len(w.nations)
        mine = [i for i, _ in self._alive(c.members) + self._alive(c.escorts)]
        if not mine:
            return
        n = u.n
        att = np.flatnonzero(u.alive[:n] & (u.own[:n] < nn) & np.isin(u.tgt[:n], mine))
        for a in att:
            c.hit_by[int(u.tgt[a])] = int(u.own[a])
            c.foes.add(int(u.own[a]))
            c.attackers[int(a)] = int(u.gen[a])
        hurt = any(u.hp[i] < c.hp.get(i, u.hp[i]) - 1e-3 for i in mine)
        for i in mine:
            c.hp[i] = float(u.hp[i])
        if len(att) or hurt:
            c.fight = R.CARAVAN['escort']['calm']

    def _keep_attacking(self, c: Caravan) -> None:
        """상단을 치라고 명령받은 병사: 노리던 것이 쓰러져 쉬게 되면 그 행렬에서 가장 가까운 다음 유닛을 친다.
        다른 명령을 받았으면 (이동·짓기 등) 놓아 준다."""
        w, u = self.w, self.w.units
        targets = [i for i, _ in self._alive(c.members) + self._alive(c.escorts) if not u.aboard[i]]
        tset = set(targets)
        chase: dict = {}
        for a, g in list(c.attackers.items()):
            if not (u.alive[a] and int(u.gen[a]) == g) or u.aboard[a]:
                del c.attackers[a]
                continue
            if u.state[a] == ATTACK and int(u.tgt[a]) in tset:   # 아직 상단 유닛을 치는 중: 시야 밖으로 멀어지면 길을 새로 (아래에서 묶어)
                t1 = int(u.tgt[a])
                if np.hypot(u.x[t1] - u.x[a], u.y[t1] - u.y[a]) > w.k_sight[u.kind[a]] * 0.8:
                    chase.setdefault(t1, []).append(a)
                continue
            if not targets:                                      # 칠 것이 없다 (모두 상선에 탔다): 기다린다
                continue
            t0 = int(u.tgt[a])
            gone = u.state[a] == ATTACK and u.tgb[a] < 0 and (t0 < 0 or not u.alive[t0] or int(u.own[t0]) == R.CARAVAN_OWN)   # 노리던 것이 막 쓰러졌다
            if u.state[a] != 0 and not gone:                     # 쉬는 중 (저절로 다른 적을 노렸어도)도 아니면: 다른 명령을 받았다
                del c.attackers[a]
                continue
            d = np.hypot(u.x[targets] - u.x[a], u.y[targets] - u.y[a])
            k = int(np.argmin(d))
            if d[k] > 30:
                del c.attackers[a]
                continue
            t = targets[k]
            if u.air[t] and not w.k_ranged[u.kind[a]]:
                continue
            w.order_attack([a], unit=t)
            c.attackers[a] = int(u.gen[a])
        if chase and w.time >= c.rechase_at:                     # 멀어진 상단 유닛을 쫓는 병사: 1.5초마다 목표마다 한 번에 길을 새로
            c.rechase_at = w.time + 1.5
            for t1, ids in chase.items():
                w.order_attack(ids, unit=t1)
                for a in ids:
                    c.attackers[a] = int(u.gen[a])

    def _escort_fight(self, c: Caravan, dt: float) -> None:
        """싸우는 동안: 호위병이 친 나라 (foes)의 병사를 상단 둘레 fight_r칸 안에서 상대한다 (0.5초마다 다시 고른다)."""
        w, u, E = self.w, self.w.units, R.CARAVAN['escort']
        c.retarget -= dt
        if c.retarget > 0:
            return
        c.retarget = 0.5
        n = u.n
        foe = np.flatnonzero(u.alive[:n] & ~u.aboard[:n] & np.isin(u.own[:n], list(c.foes))) if c.foes else np.zeros(0, int)
        ours = [i for i, _ in self._alive(c.members) + self._alive(c.escorts) if not u.aboard[i]]
        if len(foe) and ours:                                    # 행렬의 어느 유닛에서든 fight_r칸 안의 적
            d = np.hypot(u.x[foe][:, None] - u.x[ours][None], u.y[foe][:, None] - u.y[ours][None]).min(axis=1)
            foe = foe[d <= E['fight_r']]
        mem = [i for i, _ in self._alive(c.members)] or ours
        for i, _ in self._alive(c.escorts):
            if u.aboard[i]:
                continue
            far = min(float(np.hypot(u.x[j] - u.x[i], u.y[j] - u.y[i])) for j in mem) > E['fight_r'] * 1.5 if mem else False
            if len(foe) and not far:                             # 행렬에서 너무 멀어지면 쫓지 않고 돌아온다
                t = int(foe[np.argmin(np.hypot(u.x[foe] - u.x[i], u.y[foe] - u.y[i]))])
                if not (u.air[t] and not w.k_ranged[u.kind[i]]):
                    u.state[i], u.tgt[i], u.tgb[i], u.slot[i] = ATTACK, t, -1, -1
                    continue
            if u.state[i] == ATTACK:                               # 칠 것이 없다 (또는 너무 멀리 쫓았다): 돌아온다
                u.state[i], u.tgt[i] = 0, -1

    def _losses(self, c: Caravan) -> None:
        """쓰러진 상인·낙타는 그냥 죽는다: 실은 것을 (쓰러지기 전) 남은 수로 나눈 몫을 마지막으로 노린 나라가 가져간다.
        남은 상단은 가던 길을 그대로 간다 (오는 길이면 남은 짐만큼만 교환한다). 모두 쓰러지면 상단은 거기서 끝난다 (dead)."""
        w = self.w
        alive = self._alive(c.members)
        dead = [m for m in c.members if m not in alive]
        if not dead:
            return
        sea = c.mode != 'walk'                                   # 바다 (상선): 쓰러질 때마다 알리지 않고, 가라앉을 때 한 번만
        left = len(c.members)                                    # 쓰러지기 전 수 (한 걸음에 여럿이 쓰러져도 차례로 나눈다)
        for i, _ in dead:
            share = c.load / max(left, 1)
            left -= 1
            c.load = c.load - share
            who = c.hit_by.get(i, next(iter(c.foes), -1))
            if 0 <= who < len(w.nations) and w.nations[who].alive:
                got = np.asarray(self._give(who, share))
                if sea:
                    c.sea_loot[who] = c.sea_loot.get(who, np.zeros(K)) + got
                elif any(v >= 0.5 for v in got):
                    w.say('사막 상단을 털었습니다: ' + self._gain(got), to=who)
            if c.traded and 0 <= who < len(w.nations):           # 돌아가는 상단을 털었다: 사막 군대가 보복하러 온다 (sim/desert_army.py)
                c.raiders.add(who)
                w.armies.schedule(who, c.start)
        c.members = alive
        c.broken = True
        if not alive:
            c.dead = True
            if sea:                                              # 상선이 침몰했다: 한 번에 알린다
                w.say('사막 상단의 상선이 침몰했습니다' + ('' if c.traded else ' (교환하지 못했습니다)'), to=c.own)
                for who, got in c.sea_loot.items():
                    w.say('사막 상단의 상선을 침몰시켰습니다' + (': ' + self._gain(got) if any(v >= 0.5 for v in got) else ''), to=who)
                c.sea_loot = {}
            else:
                w.say('사막 상단이 습격당해 모두 쓰러졌습니다' + ('' if c.traded else ' (교환하지 못했습니다)'), to=c.own)
        elif not sea:
            w.say('사막 상단이 습격당했습니다 (실은 것 일부를 빼앗겼습니다)', to=c.own)

    @staticmethod
    def _gain(got) -> str:
        return ', '.join(f'{NAMES[k]} +{v:.0f}' for k, v in enumerate(got) if v >= 0.5)

    def _give(self, nid: int, vec) -> list:
        """나라 nid에게 자원 vec를 준다 (한도 안에서, 넘치면 버린다). 반환: 받은 양."""
        nat = self.w.nations[nid]
        got = []
        for k, v in enumerate(vec):
            room = self.w.market.room(nat, k)
            g = float(min(max(v, 0.0), room))
            if k == 3:
                nat.sulfur += g
            else:
                nat.res[k] += g
            got.append(g)
        return got

    def _reverse(self, c: Caravan) -> None:
        """돌아간다: 지나온 길을 거꾸로 (땅에서만 부른다). 맨 뒤에 있던 것이 앞장선다 (자리가 튀지 않게)."""
        L = min(c.pos, float(c.dist[-1]))
        keep = c.dist <= L + 1e-9
        x, y, _, _ = self._point(c, L)
        route = [(0, int(y), int(x))] + [(int(l), int(p[0]), int(p[1])) for l, p in zip(c.layer[keep][::-1], c.path[keep][::-1])]
        self._set_path(c, route)
        c.members = c.members[::-1]
        c.escorts = c.escorts[::-1]
        first = c.legs[0][0] if c.legs else float(c.dist[-1])
        c.pos = min(float(R.CARAVAN['gap'][-1]), float(c.dist[-1]), first)
        c.state = GO

    def _vanish(self, c: Caravan) -> None:
        """쓰러진 상단을 지운다 (남은 호위병도). 창고로 돌아가는 것은 없다."""
        u = self.w.units
        for i, g in c.escorts:
            if u.alive[i] and int(u.gen[i]) == g:
                u.alive[i] = False
        self.list.remove(c)

    def _leave(self, c: Caravan) -> None:
        """지도 밖으로 나갔다: 실은 것을 창고에, 상단 유닛을 지운다."""
        u = self.w.units
        self.w.market.pool = self.w.market.pool + c.load
        for i, g in c.members + c.escorts:
            if u.alive[i] and int(u.gen[i]) == g:
                u.alive[i] = False
        self.list.remove(c)

    # ------------------------------------------------------------- 걸음
    def update(self, dt: float) -> None:
        w, bl = self.w, self.w.builds
        for c in list(self.list):
            if c.state == WAIT:
                c.t -= dt
                if c.t <= 0:
                    if not (bl.alive[c.hall] and int(bl.gen[c.hall]) == c.hall_gen):
                        h = self._nearest_hall(c.own, float(bl.y[c.hall]), float(bl.x[c.hall]))
                        if h < 0:
                            self._finish(c, '사막 상단이 오지 않았습니다 (거점이 없습니다)')
                            continue
                        c.hall, c.hall_gen = h, int(bl.gen[h])
                    if not self._spawn(c):
                        self._finish(c, '사막 상단이 올 길이 없습니다 (이 땅의 가장자리에 닿을 수 없습니다)')
                        continue
                    c.state = COME
                    c.load = np.zeros(K)
                    c.load[c.r] = c.give
                    self._spawn_units(c)
                    if c.mode == 'sail':                         # 바다에서 나타났다: 처음부터 배에 탔다
                        for i in self._order(c):
                            w.units.aboard[i] = True
                    self._place(c, dt, snap=True)
                    w.say(f'사막 상단이 출발했습니다 (짐: {NAMES[c.r]} {c.give:.0f})', to=c.own)
                continue
            self._watch(c)
            self._losses(c)
            if c.dead:                                           # 상단 끝: 남은 호위병은 싸우다가, 조용해지면 사라진다 (실은 것은 이미 다 빼앗겼다)
                if c.mode != 'walk':                             # 바다 (배에 타는 중·배 위·내리는 중): 상선이 그 자리에서 가라앉는다
                    self._vanish(c)
                elif c.fight > 0:
                    c.fight -= dt
                    self._escort_fight(c, dt)
                else:
                    self._vanish(c)
                continue
            if c.attackers:
                self._keep_attacking(c)
            if c.fight > 0:                                        # 공격받는 중: 상단은 계속 가고, 호위병이 떨어져 나와 싸운다
                c.fight -= dt
                if c.mode == 'walk':                               # (배에 타는 중·배 위·내리는 중엔 싸우러 나가지 않는다)
                    self._escort_fight(c, dt)
                if c.fight <= 0:
                    for i, _ in self._alive(c.escorts):
                        if w.units.state[i] == ATTACK:
                            w.units.state[i], w.units.tgt[i] = 0, -1
            if c.state == TRADE:
                c.t -= dt
                if c.t <= 0:
                    self._trade(c)
                    self._reverse(c)
                self._place(c, dt)
                continue
            if c.state == COME and c.mode == 'walk' and not (bl.alive[c.hall] and int(bl.gen[c.hall]) == c.hall_gen):   # 가던 거점이 무너졌다
                h = self._nearest_hall(c.own, c.y, c.x)
                if h < 0:
                    w.say('사막 상단이 갈 거점이 없어 돌아갑니다', to=c.own)
                    self._reverse(c)
                else:
                    c.hall, c.hall_gen = h, int(bl.gen[h])
                    if not self._route_to_hall(c, h, int(c.y), int(c.x)):
                        self._reverse(c)
            # 길을 따라 걷는다 (돌아갈 때는 맨 뒤까지 나가야 끝난다)
            end = float(c.dist[-1]) + (float(R.CARAVAN['gap'][-1]) if c.state == GO else 0.0)
            self._move(c, dt, end)
            c.sea = c.mode != 'walk'
            c.x, c.y, _, _ = self._point(c, c.pos)
            self._place(c, dt)
            if c.pos >= end - 1e-6:
                if c.state == COME:
                    c.state, c.t = TRADE, R.CARAVAN['trade_t']
                else:
                    self._leave(c)

    def _move(self, c: Caravan, dt: float, end: float) -> None:
        """길을 따라 간다: 걷다가 바다 구간에 닿으면 멈춰 하나씩 배에 오르고 (board), 배로 가서 (sail), 하나씩 내린다 (unload)."""
        u, C = self.w.units, R.CARAVAN
        leg = next(((a, b) for a, b in c.legs if b > c.pos + 1e-6), None)   # 지금 또는 앞의 바다 구간
        if c.mode == 'walk':
            stop = leg[0] if leg is not None and leg[0] >= c.pos - 1e-6 else end
            m = self.w.map
            mul = float(m.speed_mul[min(max(int(c.y), 0), m.H - 1), min(max(int(c.x), 0), m.W - 1)])   # 지형 (숲·언덕은 느리다)
            c.pos = min(c.pos + C['speed'] * max(mul, 0.05) * dt, stop, end)
            if leg is not None and c.pos >= leg[0] - 1e-6:
                c.pos, c.mode, c.mt = leg[0], 'board', C['board_t']
        elif c.mode == 'board':                                  # 다 탈 때까지 (board_t초가 지나면 남은 것도 태운다)
            c.mt -= dt
            for i, _ in self._alive(c.escorts):                  # 싸우던 호위병도 불러들여 줄에 세운다 (뭍에 남지 않게)
                if u.state[i] == ATTACK:
                    u.state[i], u.tgt[i], u.tgb[i] = 0, -1, -1
            ours = self._order(c)
            if c.mt <= 0:
                for i in ours:
                    u.aboard[i] = True
            if all(u.aboard[i] for i in ours):
                c.mode, c.tdist = 'sail', {}
        elif c.mode == 'sail':
            stop = leg[1] if leg is not None else end
            c.pos = min(c.pos + C['sea_speed'] * dt, stop, end)
            if c.pos >= stop - 1e-6 and c.pos < end - 1e-6:
                c.mode, c.mt, c.released, c.floor, c.tdist = 'unload', 0.0, 0, c.pos + 1.0, {}
                if c.sea_loot:                                   # 상선이 털렸지만 가라앉지 않고 뭍에 닿았다: 한 번만 알린다
                    for who, got in c.sea_loot.items():
                        self.w.say('사막 상단의 상선을 털었습니다' + (': ' + self._gain(got) if any(v >= 0.5 for v in got) else ''), to=who)
                    self.w.say('사막 상단의 상선이 습격당했습니다 (실은 것 일부를 빼앗겼습니다)', to=c.own)
                    c.sea_loot = {}
        elif c.mode == 'unload':                                 # unload_gap초마다 하나씩 내린다, 다 내리면 배가 사라지고 걷는다
            n = len(self._order(c))
            c.mt -= dt
            if c.mt <= 0 and c.released < n:
                c.released += 1
                c.mt = C['unload_gap']
            if c.released >= n and c.mt <= 0:
                c.pos = c.pos + 1.0 + max(n - 1, 0) * C['queue']   # 맨 앞에 내린 것의 자리에서 다시 걷는다
                c.mode = 'walk'

    def _trade(self, c: Caravan) -> None:
        """교환: 정해 둔 값을 낸다 (모자라면 가진 비율만큼, 받을 한도까지). 못 판 짐은 싣고 돌아간다."""
        w = self.w
        nat = w.nations[c.own]
        mine = w.market.mine(nat)
        have = float(c.load[c.r])                                # 털렸으면 남은 짐만큼만
        pay = c.pay * (have / c.give if c.give > 0 else 0.0)
        need = pay > 1e-9
        f = float(min(1.0, np.min(mine[need] / pay[need]))) if need.any() else 1.0
        got = float(min(have * f, w.market.room(nat, c.r)))
        paid = pay * (got / have if have > 0 else 0.0)
        for k in range(3):
            nat.res[k] = float(nat.res[k] - paid[k])
        nat.sulfur = float(nat.sulfur - paid[3])
        if c.r == 3:
            nat.sulfur += got
        else:
            nat.res[c.r] += got
        c.carry = paid.copy()
        c.carry[c.r] += have - got
        c.load = c.carry.copy()
        c.traded = True
        if got >= 0.5:
            w.say(f'사막 상단과 교환했습니다: {NAMES[c.r]} +{got:.0f}, ' + self._fmt(paid) + ' 냄', to=c.own)
        else:
            w.say('사막 상단: 낼 자원이 모자라 교환하지 못했습니다', to=c.own)

    def _finish(self, c: Caravan, msg: str) -> None:
        """오지 못하고 끝: 떼어 둔 짐을 창고로."""
        self.w.market.pool[c.r] += c.give
        self.list.remove(c)
        self.w.say(msg, to=c.own)
