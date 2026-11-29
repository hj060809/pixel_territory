// 서버 상태 메시지 읽기 (형식은 server/protocol.py 맨 위 설명과 같다, little-endian).

export const POS = 64;

export interface UnitRec { slot: number; gen: number; x: number; y: number; own: number; kind: number; hp: number; state: number; bits: number }
export interface BuildRec { slot: number; gen: number; x: number; y: number; kind: number; own: number; hp: number; prog: number; qlen: number; qkind: number; qtime: number; site: number; qbits: number }
/** 야생 동물. state: 0 풀 뜯기 1 거닒 2 달아남 3 길들이러 오는 병사를 기다림 4 길드는 중 5 잠 6 싸움 7 쓰러짐.
 *  prog: 길든 정도 0~1, hp: 체력 비율 (사나운 동물), sub: 쓰러져 있는 남은 초. */
export interface AnimalRec { id: number; kind: number; x: number; y: number; state: number; prog: number; dir: number; hp: number; sub: number }
export interface BoatRec { id: number; kind: number; own: number; x: number; y: number; hp: number; dir: number; state: number; cargo: number; bits: number }
export interface ShotRec { x0: number; y0: number; x1: number; y1: number; kind: number }
/** 목장 (sim/pasture.py Pen): b 헛간 건물 번호, kind 동물 (rules.WILDLIFE 번호), cx·cy 가운데, radii 울타리 방향마다 반지름,
 *  done 다 지었나, spots 든 동물 자리 (가운데에서, 칸). 바뀔 때만 모두 온다. */
export interface PenRec { b: number; gen: number; own: number; kind: number; cx: number; cy: number; done: boolean; radii: number[]; spots: [number, number][] }
/** 사막 상단 (sim/caravan.py): state 1 오는 중 2 교환 3 돌아가는 중, r 짐 자원, load 1 짐 2 값 0 빈 짐. */
export interface CaravanRec { id: number; own: number; x: number; y: number; state: number; r: number; load: number; sea: number;
  cargo: number[]; mem: number; esc: number; hp: number; sx: number; sy: number }   // x, y: 상인·낙타의 가운데 (아이콘), sx, sy: 상선 자리   // hp: 상인·낙타 체력 합 비율 (상선의 체력 막대)   // cargo: 실은 자원 4 (식량·목재·석재·유황), mem: 남은 상인·낙타, esc: 호위병
export interface NationRec { res: number[]; rate: number[]; sulfur: number; sulfurRate: number; caps: number[]; nUnits: number; nBuildings: number; alive: boolean; starving: boolean }

export interface StateMsg {
  tick: number; time: number; hour: number; year: number; flags: number; speed: number; simMs: number;
  units: UnitRec[]; unitsGone: number[]; builds: BuildRec[]; buildsGone: number[];
  pens: PenRec[] | null;
  boats: BoatRec[]; shots: ShotRec[]; animals: AnimalRec[]; animalsGone: number[]; nations: NationRec[] | null;
  caravans: CaravanRec[];
  armyShips: { id: number; x: number; y: number }[];   // 바다를 건너는 사막 군대의 배
}

export const BOAT_STATES = ['idle', 'move', 'hunt', 'pickup', 'wait', 'cross', 'return', 'load', 'ahead', 'anchor'];

export function decodeState(buf: ArrayBuffer): StateMsg {
  const v = new DataView(buf);
  let o = 0;
  const u8 = () => v.getUint8(o++);
  const i8 = () => v.getInt8(o++);
  const u16 = () => { const r = v.getUint16(o, true); o += 2; return r; };
  const i16 = () => { const r = v.getInt16(o, true); o += 2; return r; };
  const u32 = () => { const r = v.getUint32(o, true); o += 4; return r; };
  const f32 = () => { const r = v.getFloat32(o, true); o += 4; return r; };
  u8();                                      // 종류 = 1
  const tick = u32(), time = f32(), hour = f32(), year = f32();
  const flags = u8(), speed = u8() / 10, simMs = u16() / 100;
  const units: UnitRec[] = [];
  for (let n = u16(); n > 0; n--) {
    units.push({ slot: u16(), gen: u16(), x: u16() / POS, y: u16() / POS, own: u8(), kind: u8(), hp: u8() / 255, state: u8(), bits: u8() });
  }
  const unitsGone: number[] = [];
  for (let n = u16(); n > 0; n--) unitsGone.push(u16());
  const builds: BuildRec[] = [];
  for (let n = u16(); n > 0; n--) {
    builds.push({ slot: u16(), gen: u16(), x: u16() / 2, y: u16() / 2, kind: u8(), own: u8(), hp: u8() / 255,
                  prog: u8() / 255, qlen: u8(), qkind: u8(), qtime: u16() / 10, site: i16(), qbits: u16() });
  }
  const buildsGone: number[] = [];
  for (let n = u16(); n > 0; n--) buildsGone.push(u16());
  const boats: BoatRec[] = [];
  for (let n = u16(); n > 0; n--) {
    boats.push({ id: u32(), kind: u8(), own: u8(), x: u16() / POS, y: u16() / POS, hp: u8() / 255, dir: i8(),
                 state: u8(), cargo: u8(), bits: u8() });
  }
  const shots: ShotRec[] = [];
  for (let n = u16(); n > 0; n--) shots.push({ x0: u16() / POS, y0: u16() / POS, x1: u16() / POS, y1: u16() / POS, kind: u8() });
  const animals: AnimalRec[] = [];
  for (let n = u16(); n > 0; n--) {
    animals.push({ id: u32(), kind: u8(), x: u16() / POS, y: u16() / POS, state: u8(), prog: u8() / 255, dir: i8(),
                   hp: u8() / 255, sub: u8() });
  }
  const animalsGone: number[] = [];
  for (let n = u16(); n > 0; n--) animalsGone.push(u32());
  let nations: NationRec[] | null = null;
  if (u8()) {
    nations = [];
    for (let n = u8(); n > 0; n--) {
      const res = [f32(), f32(), f32()], rate = [f32(), f32(), f32()], sulfur = f32(), sulfurRate = f32(), caps = [f32(), f32(), f32(), f32()];   // 자원마다 한도 (식량·목재·석재·유황)
      nations.push({ res, rate, sulfur, sulfurRate, caps, nUnits: u16(), nBuildings: u16(), alive: !!u8(), starving: !!u8() });
    }
  }
  let pens: PenRec[] | null = null;
  if (o < v.byteLength && u8()) {                     // 목장 (바뀌었을 때만)
    pens = [];
    for (let n = u8(); n > 0; n--) {
      const b = u16(), gen = u16(), own = u8(), kind = u8(), cx = f32(), cy = f32(), done = !!u8(), cnt = u8(), nd = u8();
      const radii: number[] = [];
      for (let i = 0; i < nd; i++) radii.push(u8() / 4);
      const spots: [number, number][] = [];
      for (let i = 0; i < cnt; i++) spots.push([i8() / 4, i8() / 4]);
      pens.push({ b, gen, own, kind, cx, cy, done, radii, spots });
    }
  }
  const caravans: CaravanRec[] = [];
  if (o < v.byteLength) {                             // 사막 상단 (나타난 것만)
    for (let n = u16(); n > 0; n--) caravans.push({ id: u32(), own: u8(), x: u16() / POS, y: u16() / POS, state: u8(), r: u8(), load: u8(), sea: u8(),
      cargo: [u16(), u16(), u16(), u16()], mem: u8(), esc: u8(), hp: u8() / 255, sx: u16() / POS, sy: u16() / POS });
  }
  const armyShips: { id: number; x: number; y: number }[] = [];
  if (o < v.byteLength) {                             // 사막 군대의 배
    for (let n = u16(); n > 0; n--) armyShips.push({ id: u16(), x: u16() / POS, y: u16() / POS });
  }
  return { tick, time, hour, year, flags, speed, simMs, units, unitsGone, builds, buildsGone, boats, shots, animals, animalsGone, nations, pens, caravans, armyShips };
}
