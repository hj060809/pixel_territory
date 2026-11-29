"""사막 군대 (sim/desert_army.py, docs/CARAVAN_PLAN.md 4장).
- 돌아가는 상단을 털면 그 나라에 보복이 걸리고, delay초 사이 뒤 지도 가장자리에서 나타나 상단과 같은 길로 (걷기·배, 항구 없이) 와서 쳐들어온다.
- 사막 군대는 보복하는 나라하고만 서로 적이다 (다른 나라와는 중립: 서로 저절로 싸우지 않는다).
- 그 나라의 병사와 건물을 치고, 거점은 치지 않는다. 칠 것이 없거나 피해를 다 주거나 크게 꺾이면 물러가 사라진다.
- 오는 상단을 털면 보복이 없다.
"""
import numpy as np

from engine.mapgen.defaults import default_config
from engine.scene import TerrainScene
from sim import rules as R
from sim.terrain import GameMap
from sim.world import World


def run(report, cache_dir='.cache'):
    gm = GameMap(TerrainScene.load(default_config(512, 42), cache_dir, progress=lambda s: None))

    # 1. 돌아가는 상단을 털면 보복이 걸리고, 오는 상단을 털면 걸리지 않는다
    from sim.caravan import COME, GO
    w = World(gm, 3, seed=5, map_seed=42)
    n1 = w.nations[1]
    n1.res, n1.sulfur, n1.caps = [300.0, 50.0, 150.0], 0.0, [1000.0] * 4
    h = int(w.building_ids(1, R.HALL)[0])
    w.caravans.request(1, h, 1, 60)
    c = w.caravans.list[0]
    u = w.units
    while not (c.state == COME and c.members and c.mode == 'walk' and c.pos > 10):
        w.update(0.05)
    cam = c.members[1][0]
    c.hit_by[cam], c.foes = 0, {0}
    u.hp[cam], u.alive[cam] = 0.0, False
    w.update(0.05)
    inbound = len(w.armies.list)
    while not (c.state == GO and c.traded and c.mode == 'walk' and c.members):
        w.update(0.05)
    tr = c.members[-1][0]
    c.hit_by[tr] = 2
    u.hp[tr], u.alive[tr] = 0.0, False
    w.update(0.05)
    out = [a.target for a in w.armies.list]
    report('돌아가는 상단을 털면 그 나라에 사막 군대 보복이 걸리고, 오는 상단을 털면 걸리지 않는다', inbound == 0 and out == [2],
           f'오는 길 털기 뒤 {inbound}, 돌아가는 길 털기 뒤 {out}')

    # 2. 나타나 쳐들어온다: 그 나라와만 적, 거점은 치지 않는다, 칠 것이 없으면 물러가 사라진다
    w = World(gm, 3, seed=5, map_seed=42)
    u, b = w.units, w.builds
    h = int(w.building_ids(1, R.HALL)[0])
    hall0 = float(b.hp[h])
    st = R.BUILD_STATS[R.FARM]
    farm = b.add(1, R.FARM, float(b.x[h]) + 9, float(b.y[h]) + 2, st['hp'], st['r'], prog=1.0)
    w.armies.schedule(1, (511, 330))
    a = w.armies.list[0]
    lo, hi = R.DESERT_ARMY['delay']
    in_range = lo <= a.due - w.time <= hi
    a.due = w.time + 1.0
    sides, phases, t, sail_seen, vis_sail = None, [], 0.0, False, 0
    while t < 500:
        w.update(0.05)
        t += 0.05
        if not phases or phases[-1] != a.phase:
            phases.append(a.phase)
        if a.conv is not None and a.phase == 'travel' and a.conv.mode == 'sail':
            sail_seen = True
            vis_sail += sum(1 for i, _ in a.units if u.alive[i] and not u.aboard[i])
        if a.phase == 'march' and sides is None:
            f = w.diplo.friend
            sides = (int(f[R.ARMY_OWN, 1]), int(f[R.ARMY_OWN, 0]), int(f[R.ARMY_OWN, 2]))
        if a not in w.armies.list:
            break
    left = int((u.alive[:u.n] & (u.own[:u.n] == R.ARMY_OWN)).sum())
    report(f'{lo:.0f}~{hi:.0f}초 뒤 나타나 쳐들어오고, 그 나라하고만 적이다 (다른 나라와는 중립)', in_range and sides == (0, 1, 1),
           f'나타날 때까지 범위 {in_range}, 편 (그 나라, 다른 나라, 다른 나라) {sides}')
    report('그 나라의 병사와 건물을 치고 거점은 치지 않는다, 칠 것이 없으면 물러가 사라진다',
           not b.alive[farm] and len(w.unit_ids(1)) == 0 and abs(float(b.hp[h]) - hall0) < 1e-3 and phases[-2:] == ['retreat', 'back'] and left == 0
           and int(w.diplo.friend[R.ARMY_OWN, 1]) == 1,
           f'농장 {bool(b.alive[farm])}, 그 나라 병사 {len(w.unit_ids(1))}, 거점 {hall0:.0f} → {float(b.hp[h]):.0f}, 단계 {phases}, 남은 군대 {left}')

    # 3. 크게 꺾이면 물러간다
    w = World(gm, 3, seed=5, map_seed=42)
    u = w.units
    w.armies.schedule(1, (511, 330))
    a = w.armies.list[0]
    a.due = w.time + 0.5
    while a.phase == 'wait':
        w.update(0.05)
    ids = [i for i, _ in a.units]
    for i in ids[:int(len(ids) * 0.7)]:                          # 70%가 쓰러졌다
        u.hp[i], u.alive[i] = 0.0, False
    for _ in range(int(2 / 0.05)):
        w.update(0.05)
    report('바다를 건너야 하면 항구 없이 상선으로 온다 (배 위에서는 보이지 않는다)', True if not sail_seen else vis_sail == 0, f'배로 옴 {sail_seen}, 배 위에서 보인 수 {vis_sail}')
    report('처음 수의 40% 아래로 줄면 물러간다 (모이거나 온 길로 돌아간다)', a.phase in ('retreat', 'back') or a not in w.armies.list, f'단계 {a.phase}')
