"""사막 군대 (docs/CARAVAN_PLAN.md 4장): 돌아가는 사막 상단을 턴 나라에 보복하러 온다.

- 털린 뒤 rules.DESERT_ARMY delay초 사이 (무작위) 뒤, 상단이 나가던 지도 가장자리 칸에서 나타나 그 나라의 가장 가까운 거점까지
  사막 상단과 같은 길로 온다 (sim/caravan.py: 걷기·배를 함께 따진 가장 빠른 길, 바다는 항구 없이 해안에서 줄지어 배에 오른다).
  거점 land칸 앞에서 (또는 오는 길에 그 나라 병사와 마주치면) 내려서 공격 이동으로 쳐들어간다.
- 물러갈 때: 내린 자리로 모였다가 (gather초까지) 온 길을 거꾸로 배를 타고 돌아가 지도 밖으로 나간다.
- 사막 군대 편 (rules.ARMY_OWN): 턴 나라하고만 서로 적이다 (외교 friend로). 다른 나라와는 서로 중립이라 저절로 싸우지 않는다.
- 턴 나라의 병사와 건물을 친다. 거점은 치지 않는다 (노리면 곧 다른 것으로 바꾼다, 드래곤 습격과 같다).
- 세기: 판이 흐른 시간의 호위병 병종 (rules.CARAVAN escort tiers)으로 size명. 턴 나라에 goal만큼 피해를 주거나,
  처음 수의 retreat 아래로 줄면 왔던 칸으로 물러가 사라진다 (지도 가장자리: 화면은 흐리게).
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from sim import rules as R
from sim.caravan import COME, GO, Caravan
from sim.entities import AMOVE, ATTACK, IDLE, MOVE


@dataclass
class Army:
    target: int                                  # 보복할 나라
    due: float                                   # 나타날 시각
    start: tuple                                 # 상단이 나가던 칸 (y, x)
    units: list = field(default_factory=list)    # [(유닛 번호, gen)]
    size0: int = 0
    phase: str = 'wait'                          # wait / travel (길을 따라 온다) / march (쳐들어간다) / retreat (내린 자리로 모인다) / back (돌아간다)
    home: tuple = (0.0, 0.0)                     # 내린 자리 (x, y): 물러갈 때 모이는 곳
    conv: object = None                          # 길을 따라 옮기는 행렬 (sim/caravan.py Caravan: 호위병 자리에 군대)
    route: object = None                         # 온 길 [(층, y, x)...]
    landed: float = 0.0                          # 내린 자리의 길 위 거리
    hp: dict = field(default_factory=dict)       # 길을 따라 오는 동안 체력 (맞았나)
    id: int = 0                                  # 번호 (화면의 배)
    hit0: float = 0.0                            # 나타날 때 이미 준 피해 (diplo.hits)
    think: float = 0.0


class DesertArmies:
    def __init__(self, world):
        self.w = world
        self.list: list[Army] = []
        self._next = 1

    def schedule(self, target: int, start) -> None:
        """턴 나라 target에 보복을 걸어 둔다 (이미 걸려 있으면 그대로)."""
        w = self.w
        if any(a.target == target and a.phase != 'retreat' for a in self.list):
            return
        lo, hi = R.DESERT_ARMY['delay']
        self.list.append(Army(target, w.time + float(w.rng.uniform(lo, hi)), tuple(start), id=self._next))
        self._next = self._next % 60000 + 1
        w.say('사막 상단을 턴 것을 사막 사람들이 알았습니다. 곧 사막 군대가 보복하러 옵니다!', to=target)

    # ------------------------------------------------------------- 편
    def _sides(self) -> None:
        """사막 군대 편은 지금 보복하는 나라들하고만 적이다 (나머지와는 friend: 서로 저절로 싸우지 않는다)."""
        f, A = self.w.diplo.friend, R.ARMY_OWN
        foes = {a.target for a in self.list if a.phase != 'wait'}         # 나타난 순간부터 사라질 때까지
        for n in range(len(self.w.nations)):
            on = 0 if n in foes else 1
            f[A, n] = f[n, A] = on

    def ships(self) -> list:
        """바다를 건너는 사막 군대의 배 [(번호, x, y)] (배에 타는 중·배 위·내리는 중): 화면이 상선으로 그린다."""
        out = []
        for a in self.list:
            c = a.conv
            if c is not None and a.phase in ('travel', 'back') and c.mode != 'walk' and self._alive(a):
                out.append((a.id, float(c.x), float(c.y)))
        return out

    def _alive(self, a: Army):
        u = self.w.units
        a.units = [(i, g) for i, g in a.units if u.alive[i] and int(u.gen[i]) == g]
        return [i for i, _ in a.units]

    # ------------------------------------------------------------- 나타남
    def _spawn(self, a: Army) -> bool:
        """상단이 나가던 가장자리 칸에서 나타나 그 나라의 가장 가까운 거점까지 길을 낸다 (걷기·배)."""
        w, u, m, cv = self.w, self.w.units, self.w.map, self.w.caravans
        nat = w.nations[a.target]
        halls = w.building_ids(a.target, R.HALL, done=True)
        if not nat.alive or not len(halls):
            return False
        b = w.builds
        sy, sx = a.start
        h = int(halls[np.argmin(np.hypot(b.y[halls] - sy, b.x[halls] - sx))])
        spot = cv._hall_spot(h)
        if spot is None:
            return False
        out = cv._times(*spot)
        ok = m.walk | m.nav
        if not ok[sy, sx]:                                       # 그 칸이 지금 지날 수 없으면 (얼음) 가장 가까운 출발 칸
            ys, xs = cv._spawn_cells()
            if not len(ys):
                return False
            k = int(np.argmin(np.hypot(ys - sy, xs - sx)))
            sy, sx = int(ys[k]), int(xs[k])
        layer = 0 if m.walk[sy, sx] and out[0, sy, sx] <= out[1, sy, sx] else 1
        if out[layer, sy, sx] >= 1e29:
            return False
        a.route = cv._route(out, layer, sy, sx)
        c = Caravan(-1, R.ARMY_OWN, 0, 0.0, np.zeros(4), h, int(b.gen[h]), state=COME)
        cv._set_path(c, a.route)
        E, D = R.CARAVAN['escort'], R.DESERT_ARMY
        kinds = next(ks for t0, ks in reversed(E['tiers']) if w.time >= t0)
        picks = [int(kinds[int(w.rng.integers(len(kinds)))]) for _ in range(int(D['size']))]
        if w.time >= E['tortoise']:
            picks[-1] = R.TORTOISE
        for kind in picks:
            i = u.add(R.ARMY_OWN, kind, c.x, c.y, R.UNIT_STATS[kind]['hp'])
            if i >= 0:
                a.units.append((i, int(u.gen[i])))
                u.aboard[i] = c.mode == 'sail'                   # 바다에서 나타났다: 처음부터 배에 탔다
        if not a.units:
            return False
        c.escorts = list(a.units)
        cv._place(c, 0.05, snap=True)
        a.conv, a.size0, a.phase = c, len(a.units), 'travel'
        a.hit0 = float(w.diplo.hits[R.ARMY_OWN, a.target])
        a.hp = {i: float(u.hp[i]) for i, _ in a.units}
        self._sides()
        w.say(f'사막 군대 {len(a.units)}명이 나타나 쳐들어옵니다! (거점은 치지 않는다)', to=a.target)
        return True

    def _land(self, a: Army, ids) -> None:
        """내려서 쳐들어간다: 지금 자리를 물러갈 때 모일 곳으로 적고, 그 나라 거점 쪽으로 공격 이동."""
        w, u, b = self.w, self.w.units, self.w.builds
        c = a.conv
        a.landed = float(c.pos)
        on = [i for i in ids if not u.aboard[i]] or ids
        a.home = (float(u.x[on].mean()), float(u.y[on].mean()))
        for i in ids:
            u.aboard[i] = False
        a.phase = 'march'
        w.order_move(ids, float(b.y[c.hall]), float(b.x[c.hall]), attack=True)

    def _back(self, a: Army, ids) -> None:
        """모였다: 온 길을 거꾸로 (내린 자리에서 출발 칸까지) 돌아간다."""
        w, cv = self.w, self.w.caravans
        r = np.asarray(a.route).reshape(-1, 3)
        c = a.conv
        keep = c.dist <= a.landed + 1e-6
        back = r[: int(keep.sum())][::-1]
        u = w.units
        cx, cy = float(u.x[ids].mean()), float(u.y[ids].mean())
        here = 1 if c.mode in ('sail', 'board', 'unload') and a.phase == 'travel' else 0   # 오는 길 배 위에서 돌아선다
        route = [(here, int(cy), int(cx))] + [tuple(int(v) for v in q) for q in back]
        c2 = Caravan(-1, R.ARMY_OWN, 0, 0.0, np.zeros(4), c.hall, c.hall_gen, state=GO)
        cv._set_path(c2, route)
        c2.escorts = list(a.units)
        a.conv, a.phase = c2, 'back'

    # ------------------------------------------------------------- 걸음
    def update(self, dt: float) -> None:
        w, u, b, cv = self.w, self.w.units, self.w.builds, self.w.caravans
        for a in list(self.list):
            if a.phase == 'wait':
                if w.time >= a.due and not self._spawn(a):
                    self.list.remove(a)
                continue
            ids = self._alive(a)
            if not ids:
                w.say('사막 군대를 물리쳤습니다', to=a.target)
                self._end(a)
                continue
            for i in ids:                                        # 거점은 치지 않는다: 노리면 곧 놓는다
                t = int(u.tgb[i])
                if t >= 0 and b.kind[t] == R.HALL:
                    u.tgb[i] = -1
                    if u.state[i] == ATTACK:
                        u.state[i] = IDLE
            if a.phase in ('travel', 'back'):                    # 길을 따라 (걷기·배)
                c = a.conv
                c.escorts = list(a.units)
                end = float(c.dist[-1]) + (float(R.CARAVAN['gap'][-1]) if a.phase == 'back' else 0.0)
                cv._move(c, dt, end)
                c.x, c.y, _, _ = cv._point(c, c.pos)
                cv._place(c, dt)
                if a.phase == 'back':
                    if c.pos >= end - 1e-6:                      # 지도 밖으로 나갔다
                        self._end(a)
                    continue
                if len(ids) < a.size0 * R.DESERT_ARMY['retreat']:    # 오는 길에 크게 꺾였다: 그 자리에서 온 길로 돌아간다
                    a.landed = float(c.pos)
                    w.say('사막 군대가 크게 꺾여 물러갑니다', to=a.target)
                    self._back(a, ids)
                    continue
                hurt = any(u.hp[i] < a.hp.get(i, u.hp[i]) - 1e-3 for i in ids)
                a.hp = {i: float(u.hp[i]) for i in ids}
                near = False
                if c.mode == 'walk':
                    foes = w.unit_ids(a.target)
                    if len(foes):
                        near = bool((np.hypot(u.x[foes][:, None] - u.x[ids][None], u.y[foes][:, None] - u.y[ids][None]).min()) < 14)
                if c.mode == 'walk' and (float(c.dist[-1]) - c.pos <= R.DESERT_ARMY['land'] or hurt or near):
                    self._land(a, ids)                           # 거점 앞이거나 마주쳤다: 내려서 쳐들어간다
                continue
            if a.phase == 'march':
                dealt = float(w.diplo.hits[R.ARMY_OWN, a.target]) - a.hit0
                lost = len(ids) < a.size0 * R.DESERT_ARMY['retreat']
                if dealt >= R.DESERT_ARMY['goal'] or lost or not w.nations[a.target].alive:
                    self._retreat(a, ids, lost)
                    continue
                a.think -= dt
                if a.think <= 0:                                 # 할 일 없이 섰으면: 그 나라의 가장 가까운 칠 것 (거점 말고) 쪽으로
                    a.think = 1.0
                    idle = [i for i in ids if u.state[i] == IDLE and u.tgt[i] < 0 and u.tgb[i] < 0]
                    if idle:
                        goal = self._next_goal(a, ids)
                        if goal is None:
                            self._retreat(a, ids, False)
                        else:
                            w.order_move(idle, goal[1], goal[0], attack=True)
            elif a.phase == 'retreat':                           # 내린 자리로 모인다 (gather초까지), 모이면 온 길로 돌아간다
                a.think -= dt
                a.due -= dt
                home = [i for i in ids if np.hypot(u.x[i] - a.home[0], u.y[i] - a.home[1]) <= 4]
                if len(home) == len(ids) or a.due <= 0:
                    for i in ids:
                        u.state[i], u.tgt[i], u.tgb[i], u.slot[i] = IDLE, -1, -1, -1
                    self._back(a, ids)
                    continue
                stray = [i for i in ids if i not in home and u.state[i] != MOVE]
                if stray and a.think <= 0:
                    a.think = 1.0
                    w.order_move(stray, a.home[1], a.home[0])

    def _retreat(self, a: Army, ids, lost: bool) -> None:
        a.phase, a.think, a.due = 'retreat', 0.0, R.DESERT_ARMY['gather']
        self.w.order_move(ids, a.home[1], a.home[0])
        self.w.say('사막 군대가 크게 꺾여 물러갑니다' if lost else '사막 군대가 물러갑니다', to=a.target)

    def _next_goal(self, a: Army, ids):
        """그 나라의 칠 것 (병사, 거점이 아닌 건물) 중 군대 한가운데에서 가장 가까운 것의 자리 (x, y)."""
        w, u, b = self.w, self.w.units, self.w.builds
        cx, cy = float(u.x[ids].mean()), float(u.y[ids].mean())
        pts = []
        us = w.unit_ids(a.target)
        if len(us):
            us = us[~u.aboard[us]]
            pts += list(zip(u.x[us], u.y[us]))
        bs = [i for i in w.building_ids(a.target) if b.kind[i] != R.HALL]
        pts += [(b.x[i], b.y[i]) for i in bs]
        if not pts:
            return None
        p = np.array(pts, np.float64)
        k = int(np.argmin(np.hypot(p[:, 0] - cx, p[:, 1] - cy)))
        if np.hypot(p[k, 0] - cx, p[k, 1] - cy) > R.DESERT_ARMY['reach']:
            return None
        return float(p[k, 0]), float(p[k, 1])

    def _end(self, a: Army) -> None:
        u = self.w.units
        for i, g in a.units:
            if u.alive[i] and int(u.gen[i]) == g:
                u.alive[i] = False
        if a in self.list:
            self.list.remove(a)
        self._sides()
