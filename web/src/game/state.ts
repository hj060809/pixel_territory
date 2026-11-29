// 브라우저 쪽 게임 상태: 서버가 보낸 '바뀐 것만'을 쌓아 지금 세계를 맞춰 가고, 두 상태 사이를 보간해 부드럽게 그린다.
// 보간: 상태가 오면 '지금 화면에 그리고 있는 위치'에서 새 위치까지, 다음 상태가 올 때쯤 닿도록 섞는다.
// 도착 시각은 걸음 간격에 맞춰 부드럽게 따라가므로 (sched), 상태가 들쭉날쭉 와도 끊기거나 튀지 않는다.
// 순간 이동(배에서 내림, 새로 생김)은 섞지 않는다.

import type { FenceShape } from './fence.ts';
import type { AnimalRec, BoatRec, BuildRec, CaravanRec, NationRec, PenRec, ShotRec, StateMsg, UnitRec } from './protocol.ts';
import type { DiploState } from './diplomacy.ts';

export interface Unit extends UnitRec { px: number; py: number }
export interface Boat extends BoatRec { px: number; py: number }
export interface Animal extends AnimalRec { px: number; py: number }
export interface Shot extends ShotRec { t0: number }

export interface StartInfo {
  map: string; H: number; W: number; round: number; tick_hz: number; me: number;
  nations: { id: number; name: string; color: number[]; light: number[]; tribe?: number }[];   // tribe: sim/tribes.py (0 온대, 1 설원, 2 사막)
  sites: { id: number; kind: number; x: number; y: number; rich: number; cold?: number; snow?: boolean }[];
  lairs?: number[][];                  // 드래곤 둥지 [y, x]
  year_length: number; day_length: number;
  rules: any;
  sid?: string; token?: string; resumed?: boolean;   // 다시 접속할 때 쓰는 판 번호·내 자리 표, 다시 접속해서 받은 start인가
  humans?: number;                     // 사람 수 (2 이상: 멀티)
  room?: boolean;                      // 방에서 시작한 판 (끝나면 대기실로 돌아갈 수 있다)
  tutorial?: boolean;                  // 튜토리얼 판 (game/tutorial.ts가 단계 안내를 띄운다)
  fog?: boolean;                       // 전장의 안개 판 (서버가 'fog' 격자를 보낸다, sim/vision.py)
  dev?: boolean;                       // 서버가 --dev로 켜졌다 (개발용 콘솔)
}

const SNAP = 4;                 // 이보다 멀리 한 번에 움직이면 보간하지 않는다 (칸)

export class GameState {
  info: StartInfo;
  units = new Map<number, Unit>();
  builds = new Map<number, BuildRec>();
  boats = new Map<number, Boat>();
  caravans = new Map<number, CaravanRec & { px: number; py: number; spx: number; spy: number }>();
  armyShips = new Map<number, { id: number; x: number; y: number; px: number; py: number }>();   // 바다를 건너는 사막 군대의 배   // spx·spy: 상선 자리 보간   // 사막 상단 (sim/caravan.py)
  market: { pool: number[]; mine: { r: number; give: number; pay: number[]; state: number } | null } | null = null;   // 상단 창고와 내 상단 ('market' 메시지)
  pens = new Map<number, PenRec>();       // 목장 (헛간 건물 번호 → 목장, sim/pasture.py)
  fences: (FenceShape & { b: number })[] = [];   // 목장 울타리 모양 (pens에서)
  animals = new Map<number, Animal>();     // 야생 동물 (번호 → 동물)
  shots: Shot[] = [];
  nations: NationRec[] = [];
  messages: { text: string; t: number; from?: number }[] = [];   // 왼쪽 아래 알림 줄 (from: 대화를 보낸 나라)
  chatLog: { from: number; text: string }[] = [];              // 대화 기록 (모바일 대화창, 최근 CHAT_LOG줄)
  time = 0;
  hour = 12;
  year = 0;
  flags = 0;
  speed = 1;
  simMs = 0;
  tick = 0;
  lastAt = 0;                   // 마지막 상태가 도착한 시각 (performance.now)
  period: number;               // 걸음 간격 (ms)
  private sched = 0;            // 걸음 간격에 맞춰 부드럽게 따라가는 도착 시각
  private segStart = 0;         // 지금 보간 구간의 시작 시각
  private segSpan = 50;         // 지금 보간 구간의 길이 (다음 상태가 올 때쯤까지)
  over: string | null = null;
  diplo: DiploState | null = null;   // 외교 (서버가 바뀔 때마다 보낸다)
  tribe: { offers: number[]; dropped: number[] } = { offers: [], dropped: [] };   // 개척 카드 (기다리는 기후), 버린 기후 (sim/tribes.py Pioneer)
  fog: { gw: number; gh: number; cell: number; lv: Uint8Array; v: number; off?: boolean } | null = null;   // 안개 격자 (0 안 가 봄, 1 가 봄, 2 보임), 받을 때마다 v+1, off: 걷히는 중 (판 끝·관전)
  seats: { away: number[]; gone: number[] } = { away: [], gone: [] };   // 사람 나라의 접속 상태 (끊겨 기다리는 중, 떠남)

  constructor(info: StartInfo) {
    this.info = info;
    this.period = 1000 / info.tick_hz;
  }

  get paused() { return (this.flags & 1) !== 0; }
  get ended() { return (this.flags & 2) !== 0; }

  apply(m: StateMsg, now: number) {
    const a = this.alpha(now);                          // 지금 그리고 있는 위치에서 이어서
    for (const u of this.units.values()) { u.px += (u.x - u.px) * a; u.py += (u.y - u.py) * a; }
    for (const b of this.boats.values()) { b.px += (b.x - b.px) * a; b.py += (b.y - b.py) * a; }
    for (const b of this.animals.values()) { b.px += (b.x - b.px) * a; b.py += (b.y - b.py) * a; }
    for (const c of this.caravans.values()) { c.px += (c.x - c.px) * a; c.py += (c.y - c.py) * a; c.spx += (c.sx - c.spx) * a; c.spy += (c.sy - c.spy) * a; }
    const cseen = new Set<number>();
    for (const r of m.caravans ?? []) {
      cseen.add(r.id);
      const old = this.caravans.get(r.id);
      const keep = old && Math.hypot(old.px - r.x, old.py - r.y) < SNAP;
      const skeep = old && Math.hypot(old.spx - r.sx, old.spy - r.sy) < SNAP;
      this.caravans.set(r.id, { ...r, px: keep ? old!.px : r.x, py: keep ? old!.py : r.y, spx: skeep ? old!.spx : r.sx, spy: skeep ? old!.spy : r.sy });
    }
    for (const id of [...this.caravans.keys()]) if (!cseen.has(id)) this.caravans.delete(id);
    for (const s of this.armyShips.values()) { s.px += (s.x - s.px) * a; s.py += (s.y - s.py) * a; }
    const aseen = new Set<number>();
    for (const r of m.armyShips ?? []) {
      aseen.add(r.id);
      const old = this.armyShips.get(r.id);
      const keep = old && Math.hypot(old.px - r.x, old.py - r.y) < SNAP;
      this.armyShips.set(r.id, { ...r, px: keep ? old!.px : r.x, py: keep ? old!.py : r.y });
    }
    for (const id of [...this.armyShips.keys()]) if (!aseen.has(id)) this.armyShips.delete(id);
    for (const r of m.units) {
      const old = this.units.get(r.slot);
      const keep = old && old.gen === r.gen && Math.hypot(old.px - r.x, old.py - r.y) < SNAP;
      this.units.set(r.slot, { ...r, px: keep ? old!.px : r.x, py: keep ? old!.py : r.y });
    }
    for (const s of m.unitsGone) this.units.delete(s);
    for (const r of m.builds) this.builds.set(r.slot, r);
    for (const s of m.buildsGone) this.builds.delete(s);
    const seen = new Set<number>();
    for (const r of m.boats) {
      seen.add(r.id);
      const old = this.boats.get(r.id);
      const keep = old && Math.hypot(old.px - r.x, old.py - r.y) < SNAP;
      this.boats.set(r.id, { ...r, px: keep ? old!.px : r.x, py: keep ? old!.py : r.y });
    }
    for (const id of [...this.boats.keys()]) if (!seen.has(id)) this.boats.delete(id);
    for (const r of m.animals) {
      const old = this.animals.get(r.id);
      const keep = old && Math.hypot(old.px - r.x, old.py - r.y) < SNAP;
      this.animals.set(r.id, { ...r, px: keep ? old!.px : r.x, py: keep ? old!.py : r.y });
    }
    for (const id of m.animalsGone) this.animals.delete(id);
    for (const s of m.shots) this.shots.push({ ...s, t0: m.time });
    this.shots = this.shots.filter((s) => m.time - s.t0 <= 0.3);
    if (m.nations) this.nations = m.nations;
    if (m.pens) {
      this.pens = new Map(m.pens.map((p) => [p.b, p]));
      this.fences = m.pens.map((p) => {                 // 문은 헛간 쪽
        const s = this.builds.get(p.b);
        return { b: p.b, x: p.cx, y: p.cy, radii: p.radii, gate: s ? Math.atan2(s.y - p.cy, s.x - p.cx) : undefined };
      });
    }
    this.time = m.time; this.hour = m.hour; this.year = m.year; this.flags = m.flags; this.speed = m.speed;
    this.simMs = m.simMs; this.tick = m.tick;
    this.lastAt = now;
    // 도착 시각: 걸음 간격대로 오면 그 일정을 따르고 (흔들림은 조금씩만 반영), 크게 어긋나면 새로 맞춘다
    const exp = this.sched + this.period;
    this.sched = this.sched && Math.abs(now - exp) < this.period ? exp + (now - exp) * 0.1 : now;
    this.segStart = now;
    this.segSpan = Math.min(Math.max(this.sched + this.period - now, this.period * 0.5), this.period * 1.5);
  }

  /** 보간 비율 (0 = 상태가 왔을 때 그리던 위치, 1 = 새 상태). */
  alpha(now: number) { return Math.min(Math.max((now - this.segStart) / this.segSpan, 0), 1); }

  /** 화면에 그릴 게임 시각 (상태 사이도 부드럽게). */
  smoothTime(now: number) { return this.time + (this.paused || this.ended ? 0 : (this.alpha(now) - 1) * this.period / 1000 * this.speed); }

  /** 내 거점 등 건물 하나의 site 점유: 자원지 번호 → 건물. */
  siteTaken(): Set<number> {
    const s = new Set<number>();
    for (const b of this.builds.values()) if (b.site >= 0) s.add(b.site);
    return s;
  }

  say(text: string) { this.messages.push({ text, t: this.time }); if (this.messages.length > 8) this.messages.shift(); }

  /** 대화 한 줄: 알림 줄에도, 기록에도. */
  chatSay(from: number, text: string) {
    this.messages.push({ text, t: this.time, from });
    if (this.messages.length > 8) this.messages.shift();
    this.chatLog.push({ from, text });
    if (this.chatLog.length > 60) this.chatLog.shift();
  }
}

export function lerp(a: number, b: number, t: number) { return a + (b - a) * t; }
