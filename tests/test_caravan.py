"""사막 상단의 교환 규칙 (sim/caravan_market.py, docs/CARAVAN_PLAN.md 1장).
- 계획서의 예: 목재 50 ← 식량 약 69 + 석재 약 14. 같은 것을 또 사면 더 비싸다.
- 한 번에 창고의 80%까지만, 낼 수 있는 만큼으로 줄인다, 받을 자리 (한도)도 넘지 않는다.
- 창고는 목표보다 적으면 천천히 채우고, 많으면 그대로 둔다. 판 (World)에 창고 하나: 교환하면 나라와 창고가 바뀐다.
"""
import numpy as np

from engine.mapgen.defaults import default_config
from engine.scene import TerrainScene
from sim import caravan_market as M
from sim import rules as R
from sim.terrain import GameMap
from sim.world import World


def run(report, cache_dir='.cache'):
    # 1. 계획서의 예 (유황은 모두 0)
    A, B = [300, 100, 100, 0], [200, 200, 200, 0]
    H = np.array([A, B], float)
    pool = M.goals(H)
    v = M.values(pool, H)
    got, pay, val = M.quote(pool, H, A, 1, 50)
    report('계획서의 예: 목재 50 ← 식량 약 69 + 석재 약 14 (식량이 흔해 많이 낸다)',
           got == 50 and abs(pay[0] - 69) < 2 and abs(pay[2] - 14) < 1.5 and pay[1] == 0 and pay[3] == 0,
           f'귀중도 {np.round(v, 2)}, 값 {val:.1f}, 낼 양 {np.round(pay, 1)}')

    # 2. 같은 것을 또 사면 더 비싸다 (창고가 줄었으니)
    pool2 = pool.copy()
    pool2[1] -= 50
    _, _, val2 = M.quote(pool2, H, A, 1, 50)
    report('창고가 줄면 같은 양도 더 비싸다', val2 > val * 1.2, f'첫 번째 {val:.1f}, 두 번째 {val2:.1f}')

    # 3. 한 번에 창고의 80%까지, 낼 수 있는 만큼, 받을 자리까지
    rich = [5000, 0, 5000, 5000]
    g1, _, _ = M.quote(pool, H, rich, 1, 10000)
    poor = [10, 0, 0, 0]
    g2, p2, _ = M.quote(pool, H, poor, 1, 100)
    g3, _, _ = M.quote(pool, H, rich, 1, 100, room=30)
    report('한 번에 창고의 80%까지, 가진 만큼만 내고, 받을 자리까지만',
           abs(g1 - pool[1] * R.CARAVAN['max_frac']) < 1e-6 and 0 < g2 < 100 and np.all(p2 <= np.array(poor) + 1e-6) and g3 == 30,
           f'많이 청함 {g1:.0f} (창고 {pool[1]:.0f}), 가난함 {g2:.0f} (낼 양 {np.round(p2, 1)}), 자리 30 → {g3:.0f}')

    # 4. 낼 것이 없으면 못 산다 (청한 자원만 가졌다)
    g4, _, _ = M.quote(pool, H, [0, 500, 0, 0], 1, 50)
    report('청한 자원 말고 낼 것이 없으면 못 산다', g4 == 0, f'{g4}')

    # 5. 창고 채우기: 목표보다 적으면 천천히, 많으면 그대로
    goal = np.array([100.0, 100.0, 100.0, 100.0])
    p = M.refill([0, 50, 100, 300], goal, 10.0)
    full = M.refill([0, 0, 0, 0], goal, 120.0)
    half = M.refill([0, 0, 0, 0], goal, 60.0)
    report('창고는 목표보다 적으면 채우고 (비었다가 2분이면 꽉 찬다), 많으면 그대로',
           abs(p[0] - 1000 / 120) < 1e-6 and abs(p[1] - (50 + 1000 / 120)) < 1e-6 and p[2] == 100 and p[3] == 300
           and np.allclose(full, goal) and np.allclose(half, goal / 2), f'10초 {np.round(p, 2)}, 1분 {half[0]:.0f}, 2분 {full[0]:.0f}')

    # 6. 판: 창고 하나, 교환하면 나라 자원·창고가 바뀐다, 시간이 지나면 채운다
    gm = GameMap(TerrainScene.load(default_config(512, 42), cache_dir, progress=lambda s: None))
    w = World(gm, 3, seed=5, map_seed=42)
    mk = w.market
    nat = w.nations[0]
    nat.res = [400.0, 50.0, 100.0]
    nat.sulfur = 0.0
    nat.caps = [1000.0] * 4
    mk.pool = M.goals(mk.holdings())
    before, pool0 = list(nat.res), mk.pool.copy()
    give, pay, _ = mk.quote(0, 1, 40)
    got = mk.trade(0, 1, 40)
    ok = abs(got - give) < 1e-6 and abs(nat.res[1] - (before[1] + give)) < 1e-6 and abs(nat.res[0] - (before[0] - pay[0])) < 1e-6 \
        and abs(mk.pool[1] - (pool0[1] - give)) < 1e-6 and abs(mk.pool[0] - (pool0[0] + pay[0])) < 1e-6
    low = mk.pool[1]
    for _ in range(int(20 / 0.05)):
        w.market.update(0.05)
    report('판의 창고: 교환하면 나라 자원과 창고가 바뀌고, 줄어든 자원은 시간이 지나며 다시 찬다',
           ok and mk.pool[1] > low, f'받음 {got:.0f}, 낸 양 {np.round(pay, 1)}, 창고 목재 {low:.1f} → {mk.pool[1]:.1f}')

    # 7. 상단 오가기 (sim/caravan.py): 부르면 5~10초 뒤 사막 가장자리에서 나타나 거점까지 오고, 교환하고, 돌아가 나간다
    from server.protocol import StateEncoder, decode
    from sim import tribes
    from sim.caravan import COME, GO, TRADE
    from sim.entities import ATTACK
    w = World(gm, 3, seed=5, map_seed=42)
    nat = w.nations[0]
    nat.res, nat.sulfur, nat.caps = [300.0, 50.0, 150.0], 0.0, [1000.0] * 4
    h = int(w.building_ids(0, R.HALL)[0])
    ok_req = w.caravans.request(0, h, 1, 60)
    again = w.caravans.request(0, h, 2, 10)                      # 한 번에 하나
    c = w.caravans.list[0]
    give, pool_r = c.give, w.market.pool[1]
    seen, t, appear, enc_ok = [], 0.0, None, False
    enc = StateEncoder(w)
    wood0 = nat.res[1]
    while w.caravans.list and t < 600:
        w.update(0.05)
        t += 0.05
        if c.state not in seen:
            seen.append(c.state)
            if c.state == COME:
                appear = t
                enc_ok = any(int(r['id']) == c.id for r in decode(enc.encode({'hour': 9, 'year': 0, 'flags': 0, 'speed': 1}, False, 0.0))['caravans'])
    sand = tribes.zones(gm)[1]
    report('상단을 부르면 짐만큼 창고에서 떼어 두고, 한 번에 하나만', ok_req and not again and give > 0, f'짐 {give:.0f}')
    from scipy import ndimage
    dsand = ndimage.distance_transform_edt(~sand)
    ring = np.zeros_like(sand)
    ring[0, :] = ring[-1, :] = ring[:, 0] = ring[:, -1] = True
    ring &= gm.walk | gm.nav
    near = dsand[c.start] <= dsand[ring].min() + 6.0 + 1e-6
    edge = c.start[0] in (0, gm.H - 1) or c.start[1] in (0, gm.W - 1)
    report('5~10초 뒤 지도 맨 가장자리의 사막에서 가장 가까운 곳에서 나타나 (화면에도 보낸다) 거점으로 온다',
           appear is not None and 4.9 <= appear <= 10.2 and near and edge and enc_ok,
           f'나타남 {appear}초, 출발 칸 {c.start}, 사막까지 {dsand[c.start]:.0f}칸 (가장 가까운 가장자리 {dsand[ring].min():.0f}칸)')
    report('오기 → 교환 → 돌아가 나가면, 나라는 짐을 받고 창고엔 받은 값이 들어간다',
           seen == [0, COME, TRADE, GO] and not w.caravans.list and nat.res[1] >= wood0 + give - 1e-6 and w.market.pool[0] > 0,
           f'상태 {seen}, {t:.0f}초, 목재 {wood0:.0f} → {nat.res[1]:.0f}')

    # 10. 호위와 약탈 (3단계): 상단 유닛은 저절로 덤비지도 맞지도 않는다, 낙타를 쓰러뜨리면 짐의 몫을 가져가고 상단은 돌아간다
    def fresh(req=1):
        """req 나라가 상단을 부른 판 (나라 1은 이 지도에서 땅으로만 오는 길, 나라 0은 바다를 건넌다). 털 나라는 0."""
        w = World(gm, 3, seed=5, map_seed=42)
        n0 = w.nations[req]
        n0.res, n0.sulfur, n0.caps = [300.0, 50.0, 150.0], 0.0, [1000.0] * 4
        for k in range(3):
            w.nations[k].caps = [1000.0] * 4
        for i in w.unit_ids(req):                                # 부른 나라의 병사는 치운다 (거점 곁에서 시험 병사와 싸우지 않게)
            w.units.alive[i] = False
        h = int(w.building_ids(req, R.HALL)[0])
        w.caravans.request(req, h, 1, 60)
        return w, w.caravans.list[0]

    def walking(c, u, room=30.0):
        """땅을 걷는 중이고 다음 바다·끝까지 room칸 넘게 남았다."""
        if not (c.state in (COME, GO) and c.mode == 'walk' and c.members) or any(u.aboard[i] for i, _ in c.members):
            return False
        nxt = next((a for a, b in c.legs if a > c.pos), float(c.dist[-1]))
        return nxt - c.pos > room

    w, c = fresh()
    u = w.units
    while not (c.state == COME and c.pos > 20 and walking(c, u, 60.0)):
        w.update(0.05)
    camel = c.members[1][0]
    side = [u.add(0, R.INFANTRY, float(u.x[camel]) + 3, float(u.y[camel]), 40.0) for _ in range(2)]   # 가까이 두어도 덤비지 않는다
    for _ in range(int(3 / 0.05)):
        w.update(0.05)
    calm = c.fight <= 0 and u.hp[camel] >= R.UNIT_STATS[R.CAMEL]['hp'] - 1e-3 and all(u.state[i] == 0 and u.tgt[i] < 0 for i in side)
    report('상단 유닛 곁의 병사는 저절로 덤비지 않고, 상단도 덤비지 않는다', calm, f'싸움 {c.fight:.1f}, 낙타 체력 {float(u.hp[camel]):.0f}')
    for i in side:
        u.alive[i] = False
    wood1 = w.nations[0].res[1]
    land = np.argwhere(gm.walk & (gm.comp == gm.comp[int(u.y[camel]), int(u.x[camel])]))   # 같은 땅에
    dd = np.hypot(land[:, 1] + 0.5 - u.x[camel], land[:, 0] + 0.5 - u.y[camel])
    spots = land[(dd > 6) & (dd < 10)][:6]                     # 낙타에서 6~10칸 떨어진 땅
    archers = [u.add(0, R.ARCHER, float(x) + 0.5, float(y) + 0.5, 26.0) for y, x in spots]
    w.order_attack(archers, unit=camel)
    fought, after, moved, still = False, 0.0, False, 0
    p0 = None
    for _ in range(int(40 / 0.05)):
        w.update(0.05)
        fought |= any(u.state[i] == ATTACK for i, _ in c.escorts if u.alive[i])
        if c.fight > 0 and p0 is None:
            p0 = c.pos
        if p0 is not None and not c.broken and c.pos > p0 + 1.0:
            moved = True                                         # 공격받아도 멈추지 않는다
        if c.broken:
            after += 0.05
            if after <= 3.0:                                     # 쓰러진 직후: 그 행렬의 다음 유닛을 친다
                still = max(still, sum(1 for i in archers if u.alive[i] and u.state[i] == ATTACK and u.tgt[i] >= 0
                                       and int(u.own[u.tgt[i]]) == R.CARAVAN_OWN and u.alive[u.tgt[i]]))
        if after > 8:
            break
    got = w.nations[0].res[1] - wood1
    msgs = ' | '.join(m[0] for m in w.messages)
    report('오는 상단을 털면: 호위병이 맞서고, 쓰러진 것의 몫 (짐 ÷ 3 이상)을 가져가고, 상단은 돌아가지 않는다 (돌아간다는 알림도 없다)',
           fought and c.broken and got >= c.give / 3 - 1 and 0 in c.foes and '돌아갑니다' not in msgs and (c.dead or c.state != GO or c.traded),
           f'호위 싸움 {fought}, 털림 {c.broken}, 가져감 목재 {got:.1f} (짐 {c.give:.0f}), 호위 {[(int(u.state[i]), bool(u.alive[i]), bool(u.aboard[i])) for i, _ in c.escorts]}')
    report('상단 공격을 명령받은 병사는 노리던 것이 쓰러지면 그 행렬의 가까운 다음 유닛을 저절로 친다', still > 0, f'이어서 치는 병사 {still}')
    report('공격받아도 상단은 멈추지 않고 계속 간다', moved or c.broken and p0 is not None and c.pos != p0, f'싸움 시작 {p0}, 지금 {c.pos:.1f}')

    # 돌아가는 상단을 털면 사막 군대 대상 (raiders)으로 적는다
    w, c = fresh()
    u = w.units
    while not (c.state == GO and c.traded and c.pos > 30 and walking(c, u)):
        w.update(0.05)
    tr = c.members[-1][0]
    for i, _ in c.escorts:
        u.alive[i] = False
    land = np.argwhere(gm.walk & (gm.comp == gm.comp[int(u.y[tr]), int(u.x[tr])]))   # 같은 땅에
    dd = np.hypot(land[:, 1] + 0.5 - u.x[tr], land[:, 0] + 0.5 - u.y[tr])
    spots = land[(dd > 5) & (dd < 9)][:6]
    archers = [u.add(2, R.ARCHER, float(x) + 0.5, float(y) + 0.5, 26.0) for y, x in spots]
    w.order_attack(archers, unit=tr)
    for _ in range(int(60 / 0.05)):
        w.update(0.05)
        if c.broken:
            break
    report('돌아가는 상단을 털면 그 나라를 사막 군대 대상 (raiders)으로 적는다', c.broken and 2 in c.raiders, f'털림 {c.broken}, raiders {c.raiders}')

    # 14. 바다 구간: 해안에서 모두 모여 다 타면 떠나고 (탄 동안만 보이지 않는다), 닿으면 모두 내린 뒤 걷는다. 짧은 물은 걸어서 건넌다
    w, c = fresh(0)
    u = w.units
    seq, ok_aboard, t, prev = [], True, 0.0, None
    while c in w.caravans.list and t < 300:
        w.update(0.05)
        t += 0.05
        if c.state == 0:
            continue
        if not seq or seq[-1] != c.mode:
            seq.append(c.mode)
        ab = [bool(u.aboard[i]) for i, _ in w.caravans._alive(c.members) + w.caravans._alive(c.escorts)]
        n_ab = sum(ab)
        if c.mode == 'sail':
            ok_aboard &= all(ab)
        elif c.mode == 'walk':
            ok_aboard &= not any(ab)
        elif c.mode == 'board' and prev is not None and prev[0] == 'board':
            ok_aboard &= n_ab >= prev[1] and n_ab - prev[1] <= 1       # 하나씩 오른다
        elif c.mode == 'unload' and prev is not None and prev[0] == 'unload':
            ok_aboard &= n_ab <= prev[1] and prev[1] - n_ab <= 1       # 하나씩 내린다
        prev = (c.mode, n_ab)
    want = ['walk', 'board', 'sail', 'unload', 'walk']
    has = any(seq[k:k + 5] == want for k in range(len(seq)))
    report('바다 구간: 해안에서 한 줄로 서서 하나씩 타고, 다 타면 떠나고, 닿으면 하나씩 내려 걷는다 (탄 것만 보이지 않는다)', has and ok_aboard,
           f'순서 {seq}, 탄 상태가 맞다 {ok_aboard}')
    # 길은 걷기·배·타고 내리기를 함께 따진 가장 빠른 길: 걸어만 가는 길보다 느리지 않고, 내렸다 다시 타지 않는다
    from sim.kernels.route import INF as RINF
    cv = w.caravans
    worse, hops = 0, []
    for nid in range(3):
        h = int(w.building_ids(nid, R.HALL)[0])
        spot = cv._hall_spot(h)
        out = cv._times(*spot)
        ys, xs = cv._spawn_cells()
        land = np.where(gm.walk[ys, xs], out[0, ys, xs], RINF)
        both = np.minimum(land, np.where(gm.nav[ys, xs], out[1, ys, xs], RINF))
        m0 = gm.nav.copy()
        gm.nav[:] = False                                        # 바다 없이 (걷기만)
        out_l = cv._times(*spot)
        gm.nav[:] = m0
        walk_only = np.where(gm.walk[ys, xs], out_l[0, ys, xs], RINF)
        worse += int(both.min() > walk_only.min() + 1e-3)
        k = int(np.argmin(both))
        r = cv._route(out, 0 if gm.walk[ys[k], xs[k]] and out[0, ys[k], xs[k]] <= out[1, ys[k], xs[k]] else 1, int(ys[k]), int(xs[k]))
        hops.append(int(np.sum(np.diff(r[:, 0]) != 0)))
    report('길: 걷기·배를 함께 따져 걸어만 가는 것보다 느리지 않고, 내렸다 다시 타지 않는다 (타고 내리기 2번 이하)',
           worse == 0 and all(hp <= 2 for hp in hops), f'더 느린 길 {worse}, 나라마다 타고 내린 수 {hops}')

    # 15. 모두 쓰러지면 상단은 거기서 끝난다: 상선이 나타나 돌아가지 않고, 남은 호위병은 싸움이 끝나면 사라진다
    w, c = fresh()
    u = w.units
    while not (c.state == COME and walking(c, u, 5.0)):
        w.update(0.05)
    for i, _ in c.members:                                       # 나라 1이 모두 쓰러뜨렸다
        c.hit_by[i] = 0
        u.hp[i], u.alive[i] = 0.0, False
    c.foes.add(0)
    wood1 = w.nations[0].res[1]
    gone_at, ship = None, False
    for k in range(int(20 / 0.05)):
        w.update(0.05)
        ship |= c in w.caravans.list and c.sea
        if c not in w.caravans.list:
            gone_at = k * 0.05
            break
    left = int((u.alive[:u.n] & (u.own[:u.n] == R.CARAVAN_OWN)).sum())
    msgs = ' | '.join(m[0] for m in w.messages)
    report('상인·낙타가 모두 쓰러지면 상단은 거기서 끝난다 (상선이 나타나 돌아가지 않고, 남은 호위병도 사라진다, 짐은 모두 턴 나라에게)',
           gone_at is not None and not ship and left == 0 and w.nations[0].res[1] - wood1 >= c.give - 1 and '모두 쓰러졌습니다' in msgs,
           f'끝남 {gone_at}초, 상선 {ship}, 남은 상단 유닛 {left}, 가져감 {w.nations[0].res[1] - wood1:.0f} / {c.give:.0f}')

    # 16. 하나만 쓰러지면 남은 상단은 그대로 와서 남은 짐만큼만 교환한다
    w, c = fresh()
    u = w.units
    while not (c.state == COME and walking(c, u, 5.0)):
        w.update(0.05)
    cam = c.members[1][0]
    c.hit_by[cam] = 0
    u.hp[cam], u.alive[cam] = 0.0, False
    c.foes.add(0)
    n0 = w.nations[1]
    wood0, food0 = n0.res[1], n0.res[0]
    for _ in range(int(200 / 0.05)):
        w.update(0.05)
        if c.traded:
            break
    import re
    traded = [m[0] for m in w.messages if '교환했습니다' in m[0]]
    gotw = float(re.search(r'목재 \+(\d+)', traded[-1]).group(1)) if traded else -1
    report('하나만 쓰러지면 남은 상단은 그대로 와서 남은 짐 (2/3)만큼만 교환한다', c.traded and abs(gotw - c.give * 2 / 3) < 1.5,
           f'교환 {c.traded}, 받은 목재 약 {gotw:.0f} (짐 {c.give:.0f})')

    # 17. 전함은 바다를 건너는 상선을 칠 수 있다 (명령해야): 배에 탄 것이 다치고, 쓰러지면 그 몫을 가져간다. 다 쓰러지면 가라앉는다
    from sim.boats import WARSHIP, Boat
    w, c = fresh(0)
    u = w.units
    while not (c.state == COME and c.mode == 'sail'):
        w.update(0.05)
    for _ in range(int(2 / 0.05)):
        w.update(0.05)
    sea = np.argwhere(gm.nav)
    ds = np.hypot(sea[:, 1] + 0.5 - c.x, sea[:, 0] + 0.5 - c.y)
    sy_, sx_ = sea[np.flatnonzero((ds > 4) & (ds < 8))[0]]
    auto = w.fleet._add(Boat(WARSHIP, 2, sy_ + 0.5, sx_ + 0.5, 9999.0))   # 곁의 전함이라도 저절로 치지 않는다
    for _ in range(int(3 / 0.05)):
        w.update(0.05)
    hurt0 = any(u.hp[i] < R.UNIT_STATS[int(u.kind[i])]['hp'] - 1e-3 for i, _ in c.members + c.escorts if u.alive[i])
    ship = w.caravans.ship_at(c.y, c.x, 5.0)
    w.fleet.hunt([auto], ship)
    wood2 = w.nations[2].res[1]
    hp0 = sum(float(u.hp[i]) for i, _ in c.members + c.escorts if u.alive[i])
    for _ in range(int(40 / 0.05)):
        w.update(0.05)
        if len(w.caravans._alive(c.members)) < 3:
            break
    hp1 = sum(float(u.hp[i]) for i, _ in c.members + c.escorts if u.alive[i])
    got2 = w.nations[2].res[1] - wood2
    report('전함은 상선을 저절로 치지 않고, 명령하면 쳐서 배에 탄 것을 다치게 하고 쓰러뜨린 몫을 가져간다',
           not hurt0 and ship is not None and hp1 < hp0 and len(w.caravans._alive(c.members)) < 3 and got2 >= c.give / 3 - 1,
           f'저절로 다침 {hurt0}, 상선 {ship is not None}, 체력 {hp0:.0f} → {hp1:.0f}, 가져감 목재 {got2:.0f}')


    # 18. 상선이 맞으면 체력이 화면으로 가고 (체력 막대), 상인·낙타가 다 쓰러지면 그 걸음에 바로 가라앉는다 (기다리지 않는다)
    w, c = fresh(0)
    u = w.units
    while not (c.state == COME and c.mode == 'sail'):
        w.update(0.05)
    enc = StateEncoder(w)
    w.caravans.hit_ship(c, 30.0, 2)
    rec = [r for r in decode(enc.encode({'hour': 9, 'year': 0, 'flags': 0, 'speed': 1}, False, 0.0))['caravans'] if int(r['id']) == c.id]
    hp_sent = float(rec[0]['hp']) / 255 if rec else 1.0
    for i, _ in list(c.members):                                 # 마지막 한 방으로 모두 쓰러졌다
        c.hit_by[i] = 2
        u.hp[i], u.alive[i] = 0.0, False
    w.update(0.05)
    esc_left = int((u.alive[:u.n] & (u.own[:u.n] == R.CARAVAN_OWN)).sum())
    report('상선이 맞으면 체력이 화면으로 가고, 상인·낙타가 다 쓰러지면 그 걸음에 바로 가라앉는다 (호위병도)',
           hp_sent < 0.95 and c not in w.caravans.list and esc_left == 0, f'보낸 체력 {hp_sent:.2f}, 남은 상단 {c in w.caravans.list}, 남은 상단 유닛 {esc_left}')
    said = [m[0] for m in w.messages if '상단' in m[0] and ('침몰' in m[0] or '습격' in m[0] or '털었' in m[0])]
    report('상선은 쓰러질 때마다 알리지 않고, 침몰할 때 한 번만 알린다 (부른 나라 한 번, 친 나라 한 번)',
           sum('침몰했습니다' in t for t in said) == 1 and sum('침몰시켰습니다' in t for t in said) == 1 and len(said) == 2, f'{said}')
