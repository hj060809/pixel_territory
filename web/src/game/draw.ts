// 지도 위 물체 그리기 (Canvas 2D, 화면 픽셀). 위치는 상태 사이를 보간한 값.
// 유닛·건물·배·동물은 스프라이트 스태킹 (stack.ts): 지형과 같은 해 방향·낮밤 색표로 칠하고, 유닛과 배는 가는 쪽으로 돈다.
// 밤에는 건물 둘레에 횃불 (torches.ts): 빛은 지형 빛 단계와 유닛·건물 칠하기에 함께 들어간다.
// 그림 한 점의 화면 크기는 모두 같다 (spriteK): 유닛과 건물의 점 크기가 섞이지 않게. 줌에 따라 땅과 함께 매끄럽게 변한다.

import type { Camera } from '../sim/camera.ts';
import type { TerrainScene } from '../terrain/scene.ts';
import { type Controller, UNIT_ZOOM } from './controller.ts';
import { F_OCEAN } from './terrainRules.ts';
import type { BuildRec } from './protocol.ts';
import { A_AIR_NOVA, A_FLY, A_HOMEWARD, A_NOVA, A_RAID, animalSpots, drawAnimals, isHostile, pixelOrb } from './wildlife.ts';
import type { SpriteBank } from './sprites.ts';
import { type Light, lightFrom, modelPoint } from './stack.ts';
import { BREATH_REACH, DRAGON_MOUTH, DRAGON_SIZE } from './models.ts';
import { Torches, drawFlame, nightAmount } from './torches.ts';
import { type GameState, lerp } from './state.ts';
import { visOn } from './visibility.ts';
import { FenceDrawer } from './fence.ts';
import { PenAnimals } from './penAnimals.ts';

const DIRS = 16;
/** 건물 방향: 16방향 중 4방향마다 하나씩 + 한 칸(22.5°) 비스듬히 (정면만 보이면 납작해 보여서). */
const BDIRS = 16, BTILT = 1;
const TAU = Math.PI * 2;
const BLAST_MS = 1300;   // 눈보라 큰 폭발 길이 (ms)
/** 날고 있는 병종을 땅에서 띄워 그리는 높이 (모델 점). 지도 칸으로는 FLY_LIFT / 2.4. */
export const FLY_LIFT = 18;
/** 드래곤 입의 자리 (모델 점): 몸 가운데에서 앞으로, 바닥에서 위로 (숨결 그림). */
const MOUTH_FWD = 30, MOUTH_UP = 22;
const STOMP_MS = 500;                // 바위거북 발 구르기 그림 (앞발을 들었다 내리찍기)
const TORTOISE = 6, GRENADIER = 7, HORSE_GRENADIER = 8;   // 병종 번호 (sim/rules.py)
const SAND = ['rgb(236,214,170)', 'rgb(214,186,132)', 'rgb(184,150,98)'];
const ICE = ['rgb(236,248,255)', 'rgb(190,228,246)', 'rgb(150,196,232)'];
/** 그림 한 점의 화면 크기 (확대에 따라, 땅과 함께 매끄럽게). 건물 모델 너비가 2r × 2.4 점이라 땅 넓이와 맞는다.
 *  정수가 아니면 stack.draw가 sharp bilinear로 그려 점이 자글거리지 않는다. */
export const spriteK = (z: number) => Math.max(1, z / 2.4);
/** 큰 물체(드래곤, 둥지)의 점 크기: 멀리서도 땅 넓이에 맞게 1보다 작아질 수 있다 (너무 작아지지는 않게). */
export const bigK = (z: number) => (z >= 2.4 ? spriteK(z) : Math.max(z / 2.4, 0.3));
/** 각도 → 방향 번호 (16방향). */
export const dirOf = (a: number) => ((Math.round(a / (TAU / DIRS)) % DIRS) + DIRS) % DIRS;
/** a를 b 쪽으로 돌린다 (짧은 쪽으로, 비율 f). */
export function turn(a: number, b: number, f: number) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return a + d * Math.min(f, 1);
}

const WAKE = 'rgb(236,244,248)';
export const DESERT = [214, 158, 84];
const DESERT_N = { color: DESERT, light: [255, 226, 170] };       // 사막 상단 편의 고리 색 (시인성 강조)
export const ARMY = [236, 204, 110];                   // 사막 군대 편의 색 (밝은 노란빛: 옷, 무리 배지, 고리)
const ARMY_N = { color: ARMY, light: [255, 246, 200] };                  // 사막 상단 편의 색 (상인 터번·낙타 깔개·호위병 옷, 무리 배지)
const SEL = 'rgb(240,250,240)';
const MOVING_BOAT = new Set([1, 2, 3, 5, 6, 8]);     // move hunt pickup cross return ahead

export class Overlay {
  constructor(private g: CanvasRenderingContext2D, private bank: SpriteBank, private st: GameState,
              private ctl: Controller, private scene: TerrainScene) {
    this.torches = new Torches(ctl.rules);
    this.fence = new FenceDrawer(ctl.rules, scene.bundle);
  }
  private fence: FenceDrawer;
  private penBeasts = new PenAnimals();           // 목장 안의 동물 (화면만의 꾸밈)
  private torches: Torches;
  private light: Light | null = null;
  private lightKey = 0;
  private hourKey = NaN;
  private lastNow = 0;
  private fogCv: HTMLCanvasElement | null = null;       // 전장의 안개: 격자 칸마다 한 점 (부드럽게 늘려 그린다)
  private fogCur: Float32Array | null = null;          // 칸마다 지금 진하기 (받은 목표로 조금씩 다가간다: 깜빡이지 않게)
  private fogGoal: Float32Array | null = null;
  private fogV = -1;
  private fogBusy = true;                               // 아직 목표에 다 닿지 않았다 (다시 칠한다)
  private fogFrom: Float32Array | null = null;          // 걷히기 시작할 때의 진하기 (판 끝·관전: 시간에 맞춰 고르게 사그라든다)
  private fogOffAt = 0;
  private ang = new Map<number, number>();        // 병사가 보는 방향 (라디안)
  private breathAt = new Map<number, number>();   // 숨결을 뿜은 화면 시각 (용기사)
  private spinAt = new Map<number, number>();     // 발 구르기를 한 화면 시각 (바위거북)
  private roarAt = new Map<number, number>();     // 낮은 포효를 한 화면 시각 (바위거북)
  private rings: { x: number; y: number; at: number; kind: number }[] = [];   // 발 구르기·포효·눈보라 폭발 표시 (14: 떨어진 곳 큰 폭발)
  private aims: { x: number; y: number; ox: number; oy: number; at: number; life: number; wind: number }[] = [];   // 드래곤이 눈보라를 겨눈 곳 (땅에 원), ox·oy: 겨눈 드래곤 자리
  private throws: { x0: number; y0: number; x1: number; y1: number; at: number; life: number }[] = [];   // 날아가는 눈보라
  private flames: { x0: number; y0: number; x1: number; y1: number; at: number; weak: boolean }[] = [];   // 화염탑 불

  /** 화염탑 불 (0.6초): 분사구에서 목표로 뻗는 불꽃 줄기 (안쪽은 노랗고 바깥은 붉다), 맞은 자리에 불길과 그을음.
   *  약한 불(유황이 없을 때)은 가늘고 짧다. */
  /** 유황 척탄병: 단지가 포물선으로 날아가고 (불붙은 심지, 연기 꼬리), 떨어진 자리에 burn초 동안 일렁이는 불과 그을음.
   *  설원에 떨어진 불은 작고 어둡다. 모두 정수 점 크기. */
  private drawGrenades(sx: (x: number) => number, sy: (y: number) => number, K: number, z: number, now: number, R: any) {
    const g = this.g, P = Math.max(Math.round(K), 2), GR = R.grenade ?? { fly: 0.5, burn: 2.0, burn_r: 2.5 };
    const FLY = GR.fly * 1000, BURN = GR.burn * 1000;
    const dot = (x: number, y: number, s: number) => g.fillRect(Math.round(x / P) * P, Math.round(y / P) * P, s, s);
    // 날아가는 단지: 포물선, 연기 꼬리, 불붙은 심지
    this.pots = this.pots.filter((p) => now - p.at < FLY);
    for (const p of this.pots) {
      const f = (now - p.at) / FLY, x0 = sx(p.x0), y0 = sy(p.y0) - 8 * K, x1 = sx(p.x1), y1 = sy(p.y1);
      const at = (q: number) => [x0 + (x1 - x0) * q, y0 + (y1 - y0) * q - Math.sin(q * Math.PI) * 6 * z];
      for (let k = 1; k <= 6; k++) {                               // 연기 꼬리 (뒤로 갈수록 옅게)
        const [tx, ty] = at(Math.max(0, f - k * 0.05));
        g.globalAlpha = 0.55 * (1 - k / 7);
        g.fillStyle = k < 3 ? 'rgb(255,170,70)' : 'rgb(130,120,110)';
        dot(tx, ty - k * P * 0.4, k < 3 ? P : 2 * P);
      }
      g.globalAlpha = 1;
      const [x, y] = at(f), s = 2 * P;
      g.fillStyle = 'rgb(30,18,14)'; g.fillRect(Math.round(x - s - P), Math.round(y - s), 2 * s + 2 * P, 2 * s + P);   // 단지 테두리
      g.fillStyle = 'rgb(168,86,50)'; g.fillRect(Math.round(x - s), Math.round(y - s + P), 2 * s, 2 * s - P);         // 질그릇
      g.fillStyle = 'rgb(214,190,60)'; g.fillRect(Math.round(x - s), Math.round(y - s + P), 2 * s, P);                 // 유황 띠
      g.fillStyle = (Math.floor(now / 50) % 2) ? 'rgb(255,250,190)' : 'rgb(255,170,60)';                             // 심지 불
      g.fillRect(Math.round(x - P / 2), Math.round(y - s - 2 * P), 2 * P, 2 * P);
    }
    // 떨어진 자리의 불: 바닥 빛, 그을음, 솟는 불 혀, 튀는 불티, 연기
    this.burns = this.burns.filter((b) => now - b.at < BURN + 400);
    const FIRE = ['rgb(255,250,200)', 'rgb(255,214,100)', 'rgb(255,150,50)', 'rgb(222,80,30)', 'rgb(150,40,24)'];
    for (const b of this.burns) {
      const age = (now - b.at) / BURN, cx = sx(b.x), cy = sy(b.y), rr = GR.burn_r * z * (b.cold ? 0.7 : 1);
      const fade = age < 0.8 ? 1 : Math.max(0, 1 - (age - 0.8) / 0.2), seed = Math.floor(b.x * 13 + b.y * 7);
      if (age < 0.15) {                                            // 깨지는 순간: 섬광과 사방으로 튀는 질그릇 조각·불꽃
        const q = age / 0.15;
        g.globalAlpha = 1 - q;
        g.fillStyle = FIRE[0];
        g.beginPath(); g.ellipse(Math.round(cx), Math.round(cy), rr * (0.4 + 0.6 * q), rr * 0.7 * (0.4 + 0.6 * q), 0, 0, TAU); g.fill();
        for (let i = 0; i < 24; i++) {
          const an = (i / 24) * TAU + seed, d = rr * q * (0.8 + ((i * 7) % 5) / 8);
          g.fillStyle = i % 3 ? FIRE[1] : 'rgb(168,86,50)';
          dot(cx + Math.cos(an) * d, cy + Math.sin(an) * d * 0.7 - Math.sin(q * Math.PI) * 3 * K, P);
        }
      }
      g.globalAlpha = 0.45 * fade;                                 // 바닥 빛 (주황)
      g.fillStyle = b.cold ? 'rgb(200,120,70)' : 'rgb(255,140,40)';
      g.beginPath(); g.ellipse(Math.round(cx), Math.round(cy), rr, rr * 0.7, 0, 0, TAU); g.fill();
      g.globalAlpha = 0.5 * fade;                                  // 그을음 (가운데)
      g.fillStyle = 'rgb(40,24,18)';
      g.beginPath(); g.ellipse(Math.round(cx), Math.round(cy), rr * 0.55, rr * 0.38, 0, 0, TAU); g.fill();
      const tongues = b.cold ? 9 : 16;                             // 불 혀: 자리마다 아래가 굵고 위로 가늘게 솟아 일렁인다
      for (let i = 0; i < tongues; i++) {
        const h = ((i * 37 + seed) % 97) / 97, an = h * TAU * 2.3 + i, d = Math.sqrt(((i * 53 + seed) % 89) / 89) * rr * 0.85;
        const bx = cx + Math.cos(an) * d, by = cy + Math.sin(an) * d * 0.7;
        const flick = 0.6 + 0.4 * Math.sin(now / 90 + i * 1.7), hgt = (b.cold ? 3 : 5.5) * K * flick * (0.7 + h * 0.6);
        for (let y = 0; y < hgt; y += P) {
          const t = y / hgt, wdt = Math.max(P, Math.round((1 - t) * 2.5) * P);
          g.globalAlpha = fade * (b.cold ? 0.7 : 0.95);
          g.fillStyle = b.cold ? ['rgb(255,210,150)', 'rgb(230,150,90)', 'rgb(160,150,150)'][Math.min(2, Math.floor(t * 3))]
            : FIRE[Math.min(4, Math.floor(t * 4.2 + (i % 2) * 0.5))];
          dot(bx - wdt / 2 + Math.sin(now / 120 + i + t * 3) * P * t, by - y, wdt);
        }
      }
      for (let i = 0; i < (b.cold ? 6 : 14); i++) {                // 튀어 오르는 불티
        const life = ((now / 600 + ((i * 41 + seed) % 97) / 97) % 1);
        const an = i * 2.4 + seed, d = (((i * 29 + seed) % 23) / 23) * rr * 0.8;
        g.globalAlpha = fade * (1 - life);
        g.fillStyle = life < 0.4 ? FIRE[1] : FIRE[3];
        dot(cx + Math.cos(an) * d + Math.sin(life * 6 + i) * P, cy + Math.sin(an) * d * 0.7 - life * 9 * K, P);
      }
      g.globalAlpha = 0.35 * fade;                                 // 연기
      g.fillStyle = 'rgb(80,74,70)';
      for (let i = 0; i < 10; i++) { const life = ((now / 1000 + i / 10) % 1); dot(cx + Math.sin(i * 2.3 + now / 600) * rr * 0.5, cy - 7 * K - life * 12 * K, 2 * P); }
    }
    g.globalAlpha = 1;
  }

  /** 전함 포탄: 포구 섬광과 연기 (0.25초) → 포탄이 거리에 맞는 포물선으로 날아가며 연기 꼬리 (0.5초)
   *  → 땅이면 섬광·불덩이·튀어 오르는 흙덩이·연기·그을음, 물이면 솟구치는 물기둥과 물결 고리 (0.7초). 모두 정수 점. */
  private drawCannons(sx: (x: number) => number, sy: (y: number) => number, K: number, z: number, now: number) {
    const g = this.g, P = Math.max(Math.round(K), 2), FLY = 500, HIT = 700;   // FLY: 서버 rules.WARSHIP_FLY (그때 맞는다)
    const dot = (x: number, y: number, sz: number) => g.fillRect(Math.round(x / P) * P, Math.round(y / P) * P, sz, sz);
    this.cannons = this.cannons.filter((c) => now - c.at < FLY + HIT);
    for (const c of this.cannons) {
      const age = now - c.at, x0 = sx(c.x0), y0 = sy(c.y0) - 4 * K, x1 = sx(c.x1), y1 = sy(c.y1);
      const dist = Math.hypot(x1 - x0, y1 - y0), lift = Math.max(6 * K, dist * 0.28);
      const at = (f: number) => [x0 + (x1 - x0) * f, y0 + (y1 - y0) * f - 4 * lift * f * (1 - f)];
      const seed = Math.floor(c.x1 * 7 + c.y1 * 13);
      if (age < 250) {                                             // 포구: 섬광과 퍼지는 연기
        const q = age / 250;
        g.globalAlpha = 1 - q;
        g.fillStyle = q < 0.4 ? 'rgb(255,250,200)' : 'rgb(255,190,90)';
        const ang = Math.atan2(y1 - y0, x1 - x0);
        for (let k = 0; k < 8; k++) dot(x0 + Math.cos(ang) * k * P * 0.9, y0 + Math.sin(ang) * k * P * 0.9, k < 4 ? 3 * P : 2 * P);
        g.fillStyle = 'rgb(200,196,190)';
        for (let k = 0; k < 10; k++) { const an = (k / 10) * 6.283; dot(x0 + Math.cos(an) * q * 5 * P, y0 + Math.sin(an) * q * 3 * P - q * 3 * P, 3 * P); }
      }
      if (age < FLY) {                                             // 날아가는 포탄과 연기 꼬리
        const f = age / FLY;
        for (let k = 1; k <= 5; k++) {
          const [tx, ty] = at(Math.max(0, f - k * 0.05));
          g.globalAlpha = 0.5 * (1 - k / 6);
          g.fillStyle = 'rgb(170,166,160)';
          dot(tx, ty, 2 * P);
        }
        g.globalAlpha = 1;
        const [x, y] = at(f), r = Math.max(3 * P, Math.round(z * 1.1));
        g.fillStyle = 'rgb(16,14,20)'; g.fillRect(Math.round(x - r / 2 - 1), Math.round(y - r / 2 - 1), r + 2, r + 2);   // 테두리
        g.fillStyle = 'rgb(50,46,56)'; g.fillRect(Math.round(x - r / 2), Math.round(y - r / 2), r, r);
        g.fillStyle = 'rgb(150,146,160)'; g.fillRect(Math.round(x - r / 2), Math.round(y - r / 2), Math.max(1, Math.round(r / 3)), Math.max(1, Math.round(r / 3)));   // 빛
        continue;
      }
      const q = (age - FLY) / HIT, rr = Math.max(8 * K, 3.2 * z);
      if (c.land) {                                                // 땅: 폭발
        if (q < 0.2) {                                             // 섬광과 불덩이
          g.globalAlpha = 1 - q / 0.2;
          g.fillStyle = 'rgb(255,248,200)';
          g.beginPath(); g.ellipse(Math.round(x1), Math.round(y1), rr * (0.6 + q * 2.5), rr * 0.7 * (0.6 + q * 2.5), 0, 0, 6.283); g.fill();
        }
        g.globalAlpha = Math.max(0, 1 - q * 1.2);
        for (let k = 0; k < 30; k++) {                             // 불꽃
          const an = (k / 30) * 6.283 + seed, d = rr * Math.min(1, q * 3) * (0.2 + ((k * 7) % 5) / 5);
          g.fillStyle = ['rgb(255,236,140)', 'rgb(255,170,60)', 'rgb(220,90,40)'][k % 3];
          dot(x1 + Math.cos(an) * d, y1 + Math.sin(an) * d * 0.7 - q * 6 * K * ((k % 4) / 3), k % 3 === 0 ? 3 * P : 2 * P);
        }
        g.globalAlpha = Math.max(0, 1 - q);
        for (let k = 0; k < 16; k++) {                             // 흙덩이: 튀어 올랐다 떨어진다
          const an = (k / 16) * 6.283 + seed * 0.3, sp = rr * (0.8 + ((k * 13) % 7) / 7), up = 9 * K * (0.5 + ((k * 5) % 3) / 3);
          g.fillStyle = k % 2 ? 'rgb(110,86,64)' : 'rgb(150,124,96)';
          dot(x1 + Math.cos(an) * sp * q, y1 + Math.sin(an) * sp * q * 0.7 - up * 4 * q * (1 - q), k % 3 === 0 ? 3 * P : 2 * P);
        }
        g.globalAlpha = 0.55 * Math.max(0, 1 - q);                 // 연기와 그을음
        g.fillStyle = 'rgb(90,84,80)';
        for (let k = 0; k < 10; k++) dot(x1 + Math.sin(k * 2.1 + seed) * rr * 0.7, y1 - 2 * K - q * (5 + k * 1.4) * K, 3 * P);
        g.globalAlpha = 0.35 * Math.max(0, 1 - q);
        g.fillStyle = 'rgb(30,24,20)';
        g.beginPath(); g.ellipse(Math.round(x1), Math.round(y1), rr * 0.6, rr * 0.4, 0, 0, 6.283); g.fill();
      } else {                                                     // 물: 솟구치는 물기둥과 고리
        g.globalAlpha = Math.max(0, 1 - q);
        const h = 16 * K * Math.sin(Math.min(1, q * 1.6) * Math.PI);
        g.fillStyle = 'rgb(236,244,248)';
        for (let y = 0; y < h; y += P) { const w = Math.max(P, Math.round((1 - y / Math.max(h, 1)) * 4) * P); dot(x1 - w / 2, y1 - y, w); }
        g.fillStyle = 'rgb(200,224,240)';
        for (let k = 0; k < 18; k++) {                             // 물보라: 사방으로 튀었다 떨어진다
          const an = (k / 18) * 6.283 + seed, d = rr * q * (0.5 + ((k * 7) % 5) / 8), up = 8 * K * (0.4 + ((k * 3) % 4) / 4);
          dot(x1 + Math.cos(an) * d, y1 + Math.sin(an) * d * 0.6 - up * 4 * q * (1 - q), k % 3 === 0 ? 2 * P : P);
        }
        g.strokeStyle = WAKE; g.lineWidth = Math.max(1, Math.round(K / 2));
        g.beginPath(); g.ellipse(Math.round(x1), Math.round(y1), rr * (0.4 + q), rr * 0.6 * (0.4 + q), 0, 0, 6.283); g.stroke();
      }
      g.globalAlpha = 1;
    }
  }

  /** 전장의 안개 격자의 값: 0 안 가 봄, 1 가 봄, 2 보임 (안개 판이 아니면 2). */
  fogLevel(x: number, y: number): number {
    const f = this.st.fog;
    if (!f) return 2;
    const gx = Math.min(Math.max(Math.floor(x / f.cell), 0), f.gw - 1), gy = Math.min(Math.max(Math.floor(y / f.cell), 0), f.gh - 1);
    return f.lv[gy * f.gw + gx];
  }

  /** 전장의 안개 (sim/vision.py): 안 가 본 곳은 가리고, 가 봤지만 지금 안 보이는 곳은 어둡게.
   *  격자 칸마다 진하기가 받은 목표로 부드럽게 다가가고 (밝혀지거나 가려질 때 깜빡이지 않게), 늘려 그릴 때 부드럽게 이어진다.
   *  지형과 같은 좌표 (반올림 없이)로 그리고, 지도 바깥 테두리도 덮는다 (확대·축소 때 가장자리가 번쩍이지 않게). */
  private drawFog(sx: (x: number) => number, sy: (y: number) => number, z: number, dt: number, W: number, H: number, now: number) {
    const f = this.st.fog;
    if (!f) { this.fogCv = null; this.fogCur = this.fogGoal = null; this.fogV = -1; return; }
    const n = f.gw * f.gh, A = [0.97, 0.52, 0];                      // 안 가 봄, 가 봄, 보임
    if (!this.fogCv || this.fogCv.width !== f.gw || this.fogCv.height !== f.gh || !this.fogCur || this.fogCur.length !== n) {
      this.fogCv = document.createElement('canvas');
      this.fogCv.width = f.gw; this.fogCv.height = f.gh;
      this.fogCur = new Float32Array(n);
      this.fogGoal = new Float32Array(n);
      for (let k = 0; k < n; k++) this.fogCur[k] = A[f.lv[k]];      // 처음: 곧장
      this.fogV = -1;
    }
    const cur = this.fogCur!, goal = this.fogGoal!;
    if (f.v !== this.fogV) {
      this.fogV = f.v;
      for (let k = 0; k < n; k++) goal[k] = A[f.lv[k]];
      this.fogBusy = true;
      if (f.off) { this.fogFrom = cur.slice(); this.fogOffAt = now; }
    }
    if (this.fogBusy) {                                               // 목표로 다가간다 (약 0.3초), 다 닿으면 멈춘다
      const ctx = this.fogCv.getContext('2d')!, img = ctx.createImageData(f.gw, f.gh), d = img.data;
      const step = Math.min(1, dt * 7);
      const q = Math.min(1, (now - this.fogOffAt) / 1600), keep = 1 - q * q * (3 - 2 * q);   // 판 끝·관전: 1.6초 동안 부드럽게
      let busy = f.off ? q < 1 : false;
      for (let k = 0; k < n; k++) {
        let c: number;
        if (f.off && this.fogFrom) c = this.fogFrom[k] * keep;
        else {
          c = cur[k] + (goal[k] - cur[k]) * step;
          if (Math.abs(goal[k] - c) < 0.004) c = goal[k]; else busy = true;
        }
        cur[k] = c;
        const o = k * 4;
        d[o] = 8; d[o + 1] = 10; d[o + 2] = 18; d[o + 3] = Math.round(c * 255);
      }
      ctx.putImageData(img, 0, 0);
      this.fogBusy = busy;
      if (!busy && f.off) { this.st.fog = null; this.fogFrom = null; return; }   // 다 걷혔다
    }
    const g = this.g, x0 = sx(0), y0 = sy(0), x1 = sx(this.st.info.W), y1 = sy(this.st.info.H);
    g.imageSmoothingEnabled = true;                                   // 늘려 그릴 때 칸 사이를 부드럽게
    g.drawImage(this.fogCv, x0, y0, (f.gw * f.cell) * z, (f.gh * f.cell) * z);
    g.imageSmoothingEnabled = false;
    g.fillStyle = `rgba(8,10,18,${A[0]})`;                            // 지도 바깥 (1점 겹쳐서 틈 없이)
    if (y0 > 0) g.fillRect(0, 0, W, y0 + 1);
    if (y1 < H) g.fillRect(0, y1 - 1, W, H - y1 + 1);
    if (x0 > 0) g.fillRect(0, Math.max(y0, 0), x0 + 1, Math.min(y1, H) - Math.max(y0, 0));
    if (x1 < W) g.fillRect(x1 - 1, Math.max(y0, 0), W - x1 + 1, Math.min(y1, H) - Math.max(y0, 0));
  }

  private drawFlames(sx: (x: number) => number, sy: (y: number) => number, K: number, z: number, now: number) {
    const g = this.g, LIFE = 600, P = Math.max(Math.round(K), 2);
    this.flames = this.flames.filter((f) => now - f.at < LIFE);
    const dot = (x: number, y: number, s: number) => g.fillRect(Math.round(x / P) * P, Math.round(y / P) * P, s, s);
    const FIRE = ['rgb(255,236,150)', 'rgb(255,178,70)', 'rgb(232,96,40)', 'rgb(170,50,30)'];
    for (const f of this.flames) {
      const age = (now - f.at) / LIFE, grow = Math.min(age / 0.25, 1), fade = age < 0.5 ? 1 : 1 - (age - 0.5) / 0.5;
      const ox = sx(f.x0), oy = sy(f.y0) - 18 * K, bx = sx(f.x1), by = sy(f.y1);   // 분사구 (탑 꼭대기 앞)
      const len = Math.hypot(bx - ox, by - oy), ang = Math.atan2(by - oy, bx - ox), ca = Math.cos(ang), sa = Math.sin(ang);
      const n = f.weak ? 60 : 150, width = f.weak ? 0.12 : 0.22, seed = Math.floor(f.x0 * 7 + f.y0 * 13);
      for (let i = 0; i < n; i++) {
        const h = ((i * 37 + seed) % 97) / 97, r = h * len * grow;
        const sp = r * width * ((((i * 53 + seed) % 89) / 44.5) - 1) + Math.sin(now * 0.025 + i) * P;
        g.globalAlpha = fade * (0.95 - h * 0.25);
        g.fillStyle = FIRE[Math.min(3, Math.floor(h * 2.2 + (Math.abs(sp) / (r * width + 1)) * 1.5))];
        dot(ox + ca * r - sa * sp, oy + sa * r + ca * sp - h * (1 - h) * 3 * K, h > 0.5 && !f.weak ? 2 * P : P);
      }
      if (age > 0.2 && !f.weak) {                                       // 맞은 자리: 불길과 그을음
        const sp2 = Math.min((age - 0.2) / 0.25, 1), rr = 2.5 * z * sp2;
        for (let i = 0; i < 30; i++) {
          const an = (i / 30) * TAU + seed, d = (((i * 29 + seed) % 23) / 23) * rr;
          g.globalAlpha = fade * 0.8;
          g.fillStyle = FIRE[(i % 3) + 1];
          dot(bx + Math.cos(an) * d, by + Math.sin(an) * d * 0.7 - ((i * 7) % 4) * P * (1 - age), P);
        }
      }
    }
    g.globalAlpha = 1;
  }
  private cannons: { x0: number; y0: number; x1: number; y1: number; at: number; land: boolean }[] = [];   // 전함 포탄 (공격 기록 2)
  private pots: { x0: number; y0: number; x1: number; y1: number; at: number }[] = [];      // 날아가는 유황 단지 (sim/grenade.py, 공격 기록 15)
  private burns: { x: number; y: number; at: number; cold: boolean }[] = [];               // 단지가 떨어진 자리의 불 (공격 기록 16)
  private throwAt = new Map<number, number>();                                             // 척탄병이 던진 때 (병사 칸 → 시각)
  private breaths: { x: number; y: number; tx: number; ty: number; at: number; aid: number }[] = [];   // 야생 드래곤이 숨결을 뿜은 자리, 상대 자리, 그 드래곤 (번호)
  private frost: { x0: number; y0: number; x1: number; y1: number; at: number; air: boolean; src: string }[] = [];   // 그리는 중인 숨결
  private mouths = new Map<string, number[]>();   // 이번 장면에서 숨결 자세로 그린 드래곤: [입 x, y, 숨결이 닿는 앞쪽 땅 x, y] (u칸 / a번호)
  private seenShots = new WeakSet<object>();       // 이미 본 공격 (처음 본 것만 효과를 시작한다: 화면이 느려도 놓치지 않게)

  /** 바위거북: 발 구르기는 내리찍는 순간 흙먼지와 땅이 갈라지는 고리 (짧게), 포효는 낮게 퍼지는 두 겹 고리. */
  private drawRings(sx: (x: number) => number, sy: (y: number) => number, K: number, z: number, now: number, R: any) {
    const g = this.g, P = Math.max(Math.round(K), 2);
    this.rings = this.rings.filter((r) => now - r.at < (r.kind === 4 ? 650 : r.kind === 14 ? BLAST_MS : 800));
    const dot = (x: number, y: number, s: number) => g.fillRect(Math.round(x / P) * P, Math.round(y / P) * P, s, s);
    for (const r of this.rings) {
      const cx = sx(r.x), cy = sy(r.y);
      if (r.kind === 14) { this.blast(cx, cy, (R.wildlife?.[1]?.nova?.r ?? 7) * z, (now - r.at) / BLAST_MS, P, dot); continue; }
      if (r.kind === 10) {                                              // 드래곤 눈보라: 맞은 병사 자리에서 얼음이 터진다 (흰 섬광, 얼음 조각이 퍼진다)
        const f = (now - r.at) / 800, rr = 2.4 * z * Math.min(1, f * 2.2);
        if (f < 0.25) {
          g.globalAlpha = 0.85 * (1 - f / 0.25);
          g.fillStyle = 'rgb(235,248,255)';
          g.beginPath(); g.arc(Math.round(cx), Math.round(cy), Math.round(1.4 * z), 0, TAU); g.fill();
        }
        g.globalAlpha = 0.9 * (1 - f);
        const n = Math.max(14, Math.round(rr / P));
        for (let i = 0; i < n; i++) {
          const an = (i / n) * TAU, d = rr * (0.82 + ((i * 29) % 10) / 55);
          g.fillStyle = i % 3 ? 'rgb(225,245,255)' : 'rgb(40,100,200)';   // 흰 얼음 조각과 진한 파랑 (설원에서도 보이게)
          dot(cx + Math.cos(an) * d, cy + Math.sin(an) * d, i % 4 === 0 ? 2 * P : P);
        }
        g.globalAlpha = 1;
        continue;
      }
      if (r.kind === 4) {
        const e = (now - r.at) / 650, f = Math.max(0, (e - 0.42) / 0.58);   // 앞발을 든 동안은 아직, 내리찍은 뒤 퍼진다
        if (f <= 0) continue;
        const rr = (R.stomp_r ?? 2.6) * z * Math.min(1, f * 2.4);
        g.globalAlpha = 0.9 * (1 - f);
        for (let i = 0; i < 44; i++) {                                  // 흙먼지
          const an = (i / 44) * TAU, d = rr * (0.7 + ((i * 37) % 10) / 33);
          g.fillStyle = SAND[i % 3];
          dot(cx + Math.cos(an) * d, cy + Math.sin(an) * d * 0.7 - (i % 5) * P * (1 - f), i % 3 === 0 ? 2 * P : P);
        }
        g.fillStyle = 'rgb(70,54,40)';                                  // 갈라진 땅: 바깥으로 뻗는 금
        for (let k = 0; k < 6; k++) {
          const an = k * 1.05 + 0.3;
          for (let q = 0.3; q < Math.min(1, f * 3); q += 0.12) dot(cx + Math.cos(an) * rr * q, cy + Math.sin(an) * rr * q * 0.7, P);
        }
      } else {                                                          // 낮은 포효: 두 겹 고리가 바깥으로
        const f = (now - r.at) / 800;
        for (const lag of [0, 0.22]) {
          const q = Math.min(Math.max((f - lag) / 0.78, 0), 1), rr = (R.taunt_r ?? 7) * z * q;
          if (q <= 0 || q >= 1) continue;
          g.globalAlpha = 0.75 * (1 - q);
          g.fillStyle = lag ? SAND[1] : 'rgb(236,214,170)';
          const n = Math.max(24, Math.round(rr / P));
          for (let i = 0; i < n; i++) { const an = (i / n) * TAU; dot(cx + Math.cos(an) * rr, cy + Math.sin(an) * rr * 0.7, P); }
        }
      }
    }
    g.globalAlpha = 1;
  }

  /** 눈보라 큰 폭발 (BLAST_MS): 피해 범위(rr)만 한 크기. 흰 섬광과 빛기둥 -> 두 겹 충격파 고리 -> 바깥으로 솟는 얼음 가시 ->
   *  튀어 올랐다 떨어지는 눈 조각 -> 반짝이는 별 -> 남은 서리 자국. 모두 정수 점 (P) 크기. f: 0~1. */
  private blast(cx: number, cy: number, rr: number, f: number, P: number, dot: (x: number, y: number, s: number) => void) {
    const g = this.g, ICE = ['rgb(250,253,255)', 'rgb(200,232,255)', 'rgb(120,180,240)', 'rgb(40,100,200)', 'rgb(22,52,130)'];
    const h = (k: number) => { const v = Math.sin(k * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };   // 자리마다 고정된 흩어짐
    // 서리 자국: 땅에 남는 푸른 원 (점으로 성기게 채워 질감, 천천히 사라진다)
    g.globalAlpha = 0.55 * Math.min(1, f * 5) * (1 - f);
    const fr = rr * Math.min(1, f * 3);
    for (let k = 0; k < 160; k++) {
      const an = h(k) * TAU, d = Math.sqrt(h(k + 500)) * fr;
      g.fillStyle = ICE[2 + (k % 3)];
      dot(cx + Math.cos(an) * d, cy + Math.sin(an) * d, P);
    }
    // 섬광: 가운데가 하얗게 번쩍이며 부푼다
    if (f < 0.22) {
      const q = f / 0.22;
      g.globalAlpha = 0.95 * (1 - q);
      const r1 = rr * (0.35 + 0.5 * q), r2 = rr * (0.2 + 0.3 * q);   // 점으로 채운 원 (픽셀 그림): 바깥은 하늘색, 안은 흰색
      for (let y = -r1; y <= r1; y += P) for (let x = -r1; x <= r1; x += P) {
        const d = Math.hypot(x, y);
        if (d > r1) continue;
        g.fillStyle = d < r2 ? ICE[0] : d > r1 - 1.5 * P ? ICE[2] : ICE[1];
        dot(cx + x, cy + y, P);
      }
    }
    // 빛기둥: 터지는 순간 가운데에서 하늘로 솟는 얼음빛 (가운데는 희고 가장자리는 푸르게, 위로 갈수록 성기게)
    if (f < 0.4) {
      const q = f / 0.4, hgt = rr * 2 * Math.min(1, q * 4), wd = rr * 0.5 * (1 - q * 0.5);
      g.globalAlpha = 0.9 * (1 - q);
      for (let y = 0; y < hgt; y += P) {
        const thin = 1 - y / hgt, half = wd * (0.4 + 0.6 * thin);
        for (let x = -half; x <= half; x += P) {
          if (h(Math.round(x / P) * 13 + Math.round(y / P) * 7 + Math.floor(f * 30)) > 1.05 - 0.8 * (1 - thin)) continue;
          g.fillStyle = Math.abs(x) < half * 0.4 ? ICE[0] : Math.abs(x) < half * 0.75 ? ICE[1] : ICE[2];
          dot(cx + x, cy - y, P);
        }
      }
    }
    // 충격파: 두 겹 고리 (흰 테두리 + 진한 파랑 안쪽), 범위 끝까지 퍼진다
    for (const [lag, wcol, bcol] of [[0, ICE[0], ICE[3]], [0.14, ICE[1], ICE[4]]] as [number, string, string][]) {
      const q = Math.min(Math.max((f - lag) / 0.5, 0), 1);
      if (q <= 0 || q >= 1) continue;
      const r0 = rr * (1 - (1 - q) * (1 - q)), n = Math.max(40, Math.round((TAU * r0) / P));
      g.globalAlpha = 0.95 * (1 - q * q);
      for (let k = 0; k < n; k++) {
        const an = (k / n) * TAU, c = Math.cos(an), sn = Math.sin(an);
        g.fillStyle = wcol; dot(cx + c * r0, cy + sn * r0, k % 5 === 0 ? 2 * P : P);
        g.fillStyle = bcol; dot(cx + c * (r0 - 1.6 * P), cy + sn * (r0 - 1.6 * P), P);
      }
    }
    // 얼음 가시: 가운데에서 바깥으로 솟고 (빠르게), 잠시 남았다 부서진다
    const grow = Math.min(1, f / 0.18), fade = f < 0.55 ? 1 : 1 - (f - 0.55) / 0.45;
    if (fade > 0) {
      g.globalAlpha = 0.95 * fade;
      for (let k = 0; k < 16; k++) {                                       // 긴 가시 8개 사이에 짧은 가시 8개
        const big = k % 2 === 0, an = (k / 16) * TAU + (h(k + 40) - 0.5) * 0.25;
        const len = rr * (big ? 0.7 + 0.25 * h(k + 80) : 0.35 + 0.2 * h(k + 80)) * grow;
        const c = Math.cos(an), sn = Math.sin(an), nx = -sn, ny = c;       // 가시 방향과 옆 방향
        for (let d = rr * 0.1; d < len; d += P) {
          const e = d / len, wdt = (big ? 2.2 : 1.2) * P * (1 - e);        // 밑동은 넓고 끝으로 갈수록 뾰족하게
          for (let o = -wdt; o <= wdt + 0.01; o += P) {
            g.fillStyle = e > 0.85 ? ICE[0] : o > wdt - P ? ICE[1] : o < -wdt + P ? ICE[4] : ICE[3];   // 한쪽은 빛, 한쪽은 그늘
            dot(cx + c * d + nx * o, cy + sn * d + ny * o, P);
          }
        }
      }
    }
    // 눈 조각: 바깥으로 튀어 올랐다 (위로 포물선) 떨어진다
    g.globalAlpha = Math.max(0, 1 - f);
    for (let k = 0; k < 80; k++) {
      const an = h(k + 200) * TAU, sp = 0.4 + 0.9 * h(k + 300), e = Math.min(1, f * 1.4);
      const d = rr * sp * e, up = rr * 0.5 * h(k + 400) * 4 * e * (1 - e);
      g.fillStyle = ICE[k % 4 === 0 ? 3 : k % 2];
      dot(cx + Math.cos(an) * d, cy + Math.sin(an) * d - up, k % 6 === 0 ? 2 * P : P);
    }
    // 반짝임: 범위 안 여기저기서 십자 별이 번갈아 깜박인다
    for (let k = 0; k < 14; k++) {
      const t0 = 0.12 + h(k + 600) * 0.6, q = (f - t0) / 0.22;
      if (q <= 0 || q >= 1) continue;
      const an = h(k + 700) * TAU, d = Math.sqrt(h(k + 800)) * rr * 0.95;
      const x = cx + Math.cos(an) * d, y = cy + Math.sin(an) * d, arm = q < 0.5 ? 2 : 1;
      g.globalAlpha = 1 - Math.abs(q - 0.5) * 1.6;
      g.fillStyle = ICE[0]; dot(x, y, P);
      g.fillStyle = ICE[1];
      for (let a = 1; a <= arm; a++) { dot(x + a * P, y, P); dot(x - a * P, y, P); dot(x, y + a * P, P); dot(x, y - a * P, P); }
    }
    g.globalAlpha = 1;
  }

  /** 진형 선 (그리는 중), 설 자리 미리보기와 정면 화살표, 방금 내린 진형의 자리 (0.9초 동안 옅어진다). */
  private formation(sx: (x: number) => number, sy: (y: number) => number, now: number, z: number) {
    const g = this.g, ctl = this.ctl, me = this.st.info.nations[this.st.info.me];
    const col = me ? me.color : [240, 240, 240];
    const dot = (x: number, y: number, role: number, a: number) => {
      const px = Math.round(sx(x)), py = Math.round(sy(y)), r = Math.max(3, Math.round(z * 0.5));
      g.globalAlpha = a;
      g.fillStyle = 'rgb(20,18,24)'; g.fillRect(px - r - 1, py - r - 1, 2 * r + 2, 2 * r + 2);
      g.fillStyle = role === 0 ? `rgb(${col[0]},${col[1]},${col[2]})` : role === 1 ? 'rgb(235,240,235)' : 'rgb(170,200,240)';
      g.fillRect(px - r, py - r, 2 * r, 2 * r);
    };
    if (ctl.drag) {
      const pts = ctl.drag.pts;
      g.globalAlpha = 0.85;
      g.strokeStyle = ctl.drag.attack ? 'rgb(255,170,120)' : 'rgb(230,245,230)';
      g.lineWidth = 2; g.setLineDash([6, 4]);
      g.beginPath();
      pts.forEach(([x, y], k) => (k ? g.lineTo(sx(x), sy(y)) : g.moveTo(sx(x), sy(y))));
      if (ctl.previewClosed) g.closePath();
      g.stroke(); g.setLineDash([]);
      for (const s of ctl.preview) dot(s.x, s.y, s.role, 0.95);
      const front = ctl.preview.filter((s) => s.role === 0), back = ctl.preview.filter((s) => s.role === 1);
      if (!ctl.previewClosed && front.length && back.length) {      // 정면: 뒷줄 가운데 → 앞줄 가운데 쪽
        const fx = front.reduce((a, s) => a + s.x, 0) / front.length, fy = front.reduce((a, s) => a + s.y, 0) / front.length;
        const bx = back.reduce((a, s) => a + s.x, 0) / back.length, by = back.reduce((a, s) => a + s.y, 0) / back.length;
        this.arrow(sx(fx), sy(fy), Math.atan2(fy - by, fx - bx), z);
      } else if (!ctl.previewClosed && ctl.preview.length && pts.length >= 2) {   // 한 역할뿐: 선의 법선 중 병사들 반대편
        const [x0, y0] = pts[0], [x1, y1] = pts[pts.length - 1];
        const mx = ctl.preview.reduce((a, s) => a + s.x, 0) / ctl.preview.length, my = ctl.preview.reduce((a, s) => a + s.y, 0) / ctl.preview.length;
        let ang = Math.atan2(x1 - x0, -(y1 - y0));
        const us = [...ctl.sel.keys()].map((k) => this.st.units.get(k)).filter((u) => !!u);
        if (us.length) {
          const ux = us.reduce((a, u) => a + u!.x, 0) / us.length, uy = us.reduce((a, u) => a + u!.y, 0) / us.length;
          if (Math.cos(ang) * (mx - ux) + Math.sin(ang) * (my - uy) < 0) ang += Math.PI;
        }
        this.arrow(sx(mx), sy(my), ang, z);
      }
      g.globalAlpha = 1;
    }
    ctl.formPings = ctl.formPings.filter((p) => now - p.t0 < 900);
    for (const p of ctl.formPings) {
      const a = 0.8 * (1 - (now - p.t0) / 900);
      for (const s of p.spots) dot(s.x, s.y, s.role, a);
    }
    g.globalAlpha = 1;
  }

  /** 정면 화살표 (픽셀): (x, y)에서 ang 쪽으로. */
  private arrow(x: number, y: number, ang: number, z: number) {
    const g = this.g, L = Math.max(14, z * 4), c = Math.cos(ang), s = Math.sin(ang);
    const tx = x + c * L, ty = y + s * L;
    g.strokeStyle = 'rgb(20,18,24)'; g.lineWidth = 4;
    g.beginPath(); g.moveTo(x, y); g.lineTo(tx, ty); g.stroke();
    g.strokeStyle = 'rgb(250,235,140)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x, y); g.lineTo(tx, ty); g.stroke();
    g.fillStyle = 'rgb(250,235,140)';
    g.beginPath(); g.moveTo(tx + c * 6, ty + s * 6); g.lineTo(tx - s * 5, ty + c * 5); g.lineTo(tx + s * 5, ty - c * 5); g.closePath(); g.fill();
  }

  /** 서리 숨결 (0.9초): 입에서 굵은 얼음 줄기가 뻗어 나가 넓게 퍼지고, 맞은 자리에 서리 안개와 얼음 고리.
   *  얼음 알갱이는 점 크기(K)의 2배까지, 앞으로 갈수록 크게 흩어진다. */
  /** 더위·동상 (기후 확률 피해, sim/climate.py): 병사 머리 위의 정수 크기 점. 동상은 하늘색 눈송이가 내려앉고,
   *  더위는 주황 점이 아른거리며 오른다. f: 0→1 (0.3초). */
  private climateHit(x: number, y: number, z: number, f: number, frost: boolean) {
    const g = this.g, d = Math.max(1, Math.trunc(z * 0.4)), top = Math.trunc(y - 4 * z);
    g.globalAlpha = 1 - f * f;
    if (frost) {                                                 // 눈송이 둘: 가운데 + 네 팔
      for (const [ox, oy] of [[-1.2, 0], [1.0, -0.8]]) {
        const cx = Math.trunc(x + ox * z), cy = Math.trunc(top + oy * z + f * z * 1.5);
        g.fillStyle = 'rgb(214,238,255)'; g.fillRect(cx, cy, d, d);
        g.fillStyle = 'rgb(150,200,240)';
        g.fillRect(cx - d, cy, d, d); g.fillRect(cx + d, cy, d, d); g.fillRect(cx, cy - d, d, d); g.fillRect(cx, cy + d, d, d);
      }
    } else {                                                     // 아지랑이: 셋이 흔들리며 오른다
      for (let k = 0; k < 3; k++) {
        const cx = Math.trunc(x + (k - 1) * 1.1 * z + Math.sin((f * 2 + k * 0.7) * Math.PI) * d);
        const cy = Math.trunc(top + z * (0.6 - f * 1.6) - (k % 2) * d * 2);
        g.fillStyle = k === 1 ? 'rgb(255,214,120)' : 'rgb(255,150,64)'; g.fillRect(cx, cy, d, d);
      }
    }
    g.globalAlpha = 1;
  }

  private drawFrost(sx: (x: number) => number, sy: (y: number) => number, K: number, z: number, now: number) {
    const g = this.g, LIFE = 900;
    this.frost = this.frost.filter((f) => now - f.at < LIFE);
    const P = Math.max(Math.round(K), 2);
    const dot = (x: number, y: number, s: number) => g.fillRect(Math.round(x / P) * P, Math.round(y / P) * P, s, s);
    for (const f of this.frost) {
      const age = (now - f.at) / LIFE;                                  // 0~1
      const grow = Math.min(age / 0.28, 1), fade = age < 0.55 ? 1 : 1 - (age - 0.55) / 0.45;
      const fa = Math.atan2(f.y1 - f.y0, f.x1 - f.x0);
      const m = this.mouths.get(f.src);                                 // 그린 드래곤의 입과 그 앞쪽 땅 (움직이면 따라간다)
      const bx = m ? m[2] : sx(f.x1), by = m ? m[3] : sy(f.y1);
      const lift = ((f.air ? FLY_LIFT : 0) + MOUTH_UP) * K;
      const ox = m ? m[0] : sx(f.x0) + Math.cos(fa) * MOUTH_FWD * K, oy = m ? m[1] : sy(f.y0) + Math.sin(fa) * MOUTH_FWD * K * 0.7 - lift;
      const len = Math.hypot(bx - ox, by - oy), ang = Math.atan2(by - oy, bx - ox), ca = Math.cos(ang), sa = Math.sin(ang);
      const seed = Math.floor(f.x0 * 13 + f.y0 * 7);
      for (let i = 0; i < 190; i++) {                                   // 얼음 줄기
        const h = ((i * 37 + seed) % 97) / 97, r = h * len * grow;
        const wob = Math.sin(now * 0.018 + i * 1.7) * P;                 // 일렁임
        const sp = r * 0.26 * ((((i * 53 + seed) % 89) / 44.5) - 1) + wob;
        const px = ox + ca * r - sa * sp, py = oy + sa * r + ca * sp;
        g.globalAlpha = fade * (0.95 - h * 0.35);
        g.fillStyle = h < 0.25 ? 'rgb(250,254,255)' : ICE[i % 3];
        dot(px, py, h > 0.45 ? 2 * P : P);
      }
      if (age > 0.18) {                                                 // 맞은 자리: 서리 안개와 얼음 고리
        const spread = Math.min((age - 0.18) / 0.3, 1), rr = 2.4 * z * spread;
        for (let i = 0; i < 46; i++) {
          const an = (i / 46) * TAU + seed, d = (((i * 29 + seed) % 23) / 23) * rr;
          g.globalAlpha = fade * 0.55;
          g.fillStyle = ICE[(i + 1) % 3];
          dot(bx + Math.cos(an) * d, by + Math.sin(an) * d * 0.7, 2 * P);
        }
        g.globalAlpha = fade * 0.9;
        g.fillStyle = 'rgb(236,248,255)';
        for (let i = 0; i < 28; i++) { const an = (i / 28) * TAU; dot(bx + Math.cos(an) * rr, by + Math.sin(an) * rr * 0.7, P); }
      }
    }
    g.globalAlpha = 1;
  }
  private boatAng = new Map<number, number>();
  private carAng = new Map<number, number>();           // 사막 상단 상선의 뱃머리 방향
  private armyAng = new Map<number, number>();          // 사막 군대 배의 뱃머리 방향
  private boatAim = new Map<number, { x: number; y: number; at: number }>();   // 전함이 마지막으로 쏜 곳 (옆으로 돌아 포문을 향한다)

  /** 지금 빛 (시각이 1/12시간 움직일 때마다 새로). */
  private lightNow(): Light {
    const c = this.scene.cycle, hk = Math.round(c.hour * 12);
    if (!this.light || hk !== this.hourKey) {
      this.hourKey = hk;
      this.light = lightFrom(c, this.scene.bundle.meta.light.light_xy, ++this.lightKey);
    }
    return this.light;
  }

  /** 건물이 서는 방향 (BDIRS 중 하나): 4방향을 BTILT만큼 비스듬히 돌려 옆벽과 박공이 함께 보이게.
   *  항구는 잔교가 바다 칸에 똑바로 닿도록 돌리지 않는다. 나머지는 자리마다 (뒤를 보는 일은 드물게). */
  private bdir(b: BuildRec): number {
    const K = this.st.info.rules.kinds;
    if (b.kind === K.HARBOR) {                                        // 잔교가 바다 쪽을 본다
      const d = this.dock(b);
      if (d) return (((Math.round(Math.atan2(-(d[1] + 0.5 - b.x), d[0] + 0.5 - b.y) / (Math.PI / 2)) % 4) + 4) % 4) * 4;
    }
    const d = [0, 0, 1, 3][(b.slot * 7 + b.gen * 3) % 4];
    return (d * 4 + ((b.slot + b.gen) % 2 ? BTILT : BDIRS - BTILT)) % BDIRS;   // 가로·세로 모두 자리마다 22.5° 또는 반대로 -22.5°
  }

  /** 예쁜 스크린샷 (view.ts): 건물·병사·자연·동물·효과만 (HP바·글자·아이콘·고른 표시·명령 표시·미리보기 없이). */
  clean = false;

  private text(s: string, x: number, y: number, size: number, col: string, bold = false,
               align: CanvasTextAlign = 'left', base: CanvasTextBaseline = 'middle') {
    if (this.clean) return;
    const g = this.g;
    g.font = `${bold ? 'bold ' : ''}${size}px 'Malgun Gothic', 'Apple SD Gothic Neo', sans-serif`;
    g.textAlign = align; g.textBaseline = base;
    g.lineWidth = 2; g.strokeStyle = 'black'; g.strokeText(s, x, y);
    g.fillStyle = col; g.fillText(s, x, y);
  }

  private bar(cx: number, y: number, w: number, frac: number, col?: string) {
    if (this.clean) return;
    frac = Math.min(Math.max(frac, 0), 1);
    col ??= `rgb(${Math.trunc(230 - 150 * frac)},${Math.trunc(70 + 160 * frac)},60)`;
    const x0 = Math.trunc(cx - w / 2), g = this.g;
    g.fillStyle = 'rgb(20,20,24)'; g.fillRect(x0 - 1, y - 1, w + 2, 4);
    g.fillStyle = col; g.fillRect(x0, y, Math.trunc(w * frac), 2);
  }

  /** 픽셀 말풍선: 어두운 1칸 테두리, 밝은 바탕, 아래로 계단 꼬리. 안에 대기열 병사 아이콘 (최대 5). */
  private bubble(b: BuildRec, cx: number, top: number, z: number) {
    const g = this.g, R = this.st.info.rules;
    const items: number[] = [];
    for (let k = 0; k < 5; k++) { const c = (b.qbits >> (3 * k)) & 7; if (c) items.push(c - 1); }   // 대기열 번호: 0 보병, 1 궁수, 2 전함, 3 척탄병
    if (!items.length) return;
    const p = Math.max(1, Math.round(z / 2.6));                 // 말풍선 픽셀 한 칸
    const unitOf = (q: number) => (q === 2 ? 0 : q === 3 ? 7 : q);                  // 대기열 번호 → 병종 그림
    const icons = items.map((q) => this.bank.unit(unitOf(q), b.own, 0, p));
    const iw = icons[0].width, ih = icons[0].height, gap = p;
    const w = icons.length * iw + (icons.length - 1) * gap + 4 * p, h = ih + 6 * p;
    const x0 = Math.round(cx - w / 2), y0 = Math.round(top - h - 4 * p);
    const ink = 'rgb(26,24,30)', paper = 'rgb(244,238,222)';
    g.fillStyle = ink;                                           // 테두리 (모서리는 한 칸 깎는다)
    g.fillRect(x0 + p, y0, w - 2 * p, h);
    g.fillRect(x0, y0 + p, w, h - 2 * p);
    g.fillStyle = paper;
    g.fillRect(x0 + p, y0 + p, w - 2 * p, h - 2 * p);
    const tx = Math.round(cx - p);                               // 꼬리: 두 계단
    g.fillStyle = ink; g.fillRect(tx - p, y0 + h - p, 4 * p, p); g.fillRect(tx, y0 + h, 2 * p, p); g.fillRect(tx + p, y0 + h + p, p, p);
    g.fillStyle = paper; g.fillRect(tx, y0 + h - p, 2 * p, p); g.fillRect(tx + p, y0 + h, p, p);
    icons.forEach((img, i) => g.drawImage(img, x0 + 2 * p + i * (iw + gap), y0 + 2 * p));
    const total = items[0] === 2 ? R.warship_time : R.unit_time[unitOf(items[0])];   // 맨 앞: 훈련 진행 막대
    const f = Math.min(Math.max(1 - b.qtime / total, 0), 1);
    g.fillStyle = 'rgb(200,192,170)'; g.fillRect(x0 + 2 * p, y0 + h - 3 * p, iw, p);
    g.fillStyle = 'rgb(90,170,90)'; g.fillRect(x0 + 2 * p, y0 + h - 3 * p, Math.max(p, Math.round(iw * f)), p);
  }

  private docks = new Map<number, [number, number] | null>();

  /** 전함을 짓는 자리: 항구 앞 물 칸(서버 Fleet.dock_of와 같은 규칙: 9칸 안의 가장 가까운 바다)에서
   *  바다 쪽으로 몇 칸 더 나간 곳 (항구 그림과 겹치지 않게). */
  private dock(b: BuildRec): [number, number] | null {
    const key = b.slot * 65536 + b.gen;
    if (this.docks.has(key)) return this.docks.get(key)!;
    const m = this.ctl.rules, y = Math.floor(b.y), x = Math.floor(b.x), r = 9;
    let best: [number, number] | null = null, bd = Infinity;
    for (let yy = Math.max(y - r, 0); yy <= Math.min(y + r, m.H - 1); yy++) {
      for (let xx = Math.max(x - r, 0); xx <= Math.min(x + r, m.W - 1); xx++) {
        if (!(m.at(yy, xx) & F_OCEAN)) continue;
        const d = (yy - y) ** 2 + (xx - x) ** 2;
        if (d < bd) { bd = d; best = [yy, xx]; }
      }
    }
    if (best) {                                                  // 항구 → 물 칸 방향으로 더 나가 바다인 곳
      const r0 = this.st.info.rules.build[b.kind].r, dy = best[0] - y, dx = best[1] - x, n = Math.hypot(dy, dx) || 1;
      for (let t = r0 + 6; t >= Math.hypot(dy, dx); t--) {
        const yy = Math.round(y + (dy / n) * t), xx = Math.round(x + (dx / n) * t);
        if (yy >= 0 && yy < m.H && xx >= 0 && xx < m.W && m.at(yy, xx) & F_OCEAN) { best = [yy, xx]; break; }
      }
    }
    this.docks.set(key, best);
    return best;
  }

  /** 항구 앞 바다에서 전함을 짓는 중: 흐린 윤곽 위로 아래부터 차오르는 배, 비계, 반짝이는 망치질. */
  private shipyard(b: BuildRec, sx: (x: number) => number, sy: (y: number) => number, z: number, now: number) {
    const d = this.dock(b);
    if (!d) return;
    const g = this.g, R = this.st.info.rules;
    const f = Math.min(Math.max(1 - b.qtime / R.warship_time, 0), 1);
    const k = spriteK(z);
    const { cv, ax, ay, p } = this.bank.stack.sprite('warship', b.own, this.lightNow(), { dir: 0, shadow: false });
    const img = { width: p.bw * k, height: p.bh * k };
    const x = Math.round(sx(d[1] + 0.5) - ax * k) + p.bx * k, y = Math.round(sy(d[0] + 0.5) - ay * k) + p.by * k;
    g.globalAlpha = 0.28;                                        // 다 지은 모습의 흐린 윤곽
    g.drawImage(cv, p.bx, p.by, p.bw, p.bh, x, y, img.width, img.height);
    g.globalAlpha = 1;
    const fs = Math.max(1, Math.round(p.bh * (0.15 + 0.85 * f)));   // 아래(배 밑)부터 차오른다
    g.drawImage(cv, p.bx, p.by + p.bh - fs, p.bw, fs, x, y + (p.bh - fs) * k, img.width, fs * k);
    const fill = fs * k;
    const kp = Math.max(1, Math.round(k));                          // 비계·반짝임은 정수 점으로
    g.fillStyle = 'rgb(150,112,70)';                             // 비계: 양옆 기둥과 짓는 높이의 가로대
    const line = y + img.height - fill;
    g.fillRect(x - kp, line, kp, img.height - (line - y));
    g.fillRect(x + img.width, line, kp, img.height - (line - y));
    g.fillRect(x - kp, line, img.width + 2 * kp, kp);
    if (Math.floor(now / 180) % 3 !== 0) {                       // 망치질 반짝임
      const sxp = x + ((Math.floor(now / 540) * 7) % Math.max(1, img.width - kp));
      g.fillStyle = 'rgb(255,236,170)';
      g.fillRect(sxp, line - kp, kp, kp);
    }
    if (b.qlen > 1) this.text(`+${b.qlen - 1}`, x + img.width + 2 * k, y + 2, 11, 'rgb(255,240,200)');
  }

  /** 지도 가장자리에 가까울수록 흐리게 (0 가장자리 ~ 1 안쪽 4칸): 사막 상단이 지도 밖에서 걸어 들어오고 나가는 것처럼. */
  private edgeFade(x: number, y: number): number {
    const d = Math.min(x, y, this.st.info.W - x, this.st.info.H - y);
    return Math.max(0, Math.min(1, (d - 0.3) / 4));
  }

  /** 멀리서 본 사막 상단: 모래빛 둥근 배지에 흰 도트 그림 (땅: 수레, 바다: 돛단배). 무리 배지와 같은 모양. */
  private caravanBadge(x: number, y: number, sea: boolean, col: number[] = DESERT) {
    const g = this.g, P = 2;                                          // 도트 하나 = 화면 2픽셀
    const art = sea
      ? ['...#....', '...##...', '...###..', '########', '.######.']
      : ['.###....', '.####..#', '########', '.#....#.', '###..###'];
    const w = 8 * P + 8, h = art.length * P + 5;
    const x0 = Math.round(x - w / 2), y0 = Math.round(y - h / 2);
    g.fillStyle = 'rgb(20,18,24)'; roundRect(g, x0 - 1, y0 - 1, w + 2, h + 2, 4); g.fill();
    g.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`; roundRect(g, x0, y0, w, h, 4); g.fill();
    const ox = x0 + 4, oy = y0 + Math.round((h - art.length * P) / 2);
    for (const [col, dx, dy] of [['rgba(0,0,0,0.45)', 1, 1], ['rgb(255,250,235)', 0, 0]] as [string, number, number][]) {   // 그림자 1점, 흰 그림
      g.fillStyle = col;
      for (let r = 0; r < art.length; r++) for (let q = 0; q < 8; q++) if (art[r][q] === '#') g.fillRect(ox + q * P + dx, oy + r * P + dy, P, P);
    }
  }

  /** 나라색 바닥 고리: 발밑 타원 (나라 색 반투명 + 밝은 나라 색 테두리). */
  private groundRing(x: number, y: number, rx: number, ry: number, own: number, a: number) {
    const RR = this.st.info.rules;
    const g = this.g, n = this.st.info.nations[own] ?? (own === (RR.caravan_own ?? 252) ? DESERT_N : own === (RR.army_own ?? 253) ? ARMY_N : undefined);   // 사막 상단: 모래빛, 사막 군대: 밝은 노란빛
    if (!n || !visOn()) return;                                   // 시인성 강조를 끄면 고리 없음
    const [r, gg, b] = n.color, [lr, lg, lb] = n.light;
    g.beginPath();
    g.ellipse(Math.round(x), Math.round(y), rx, ry, 0, 0, Math.PI * 2);
    g.fillStyle = `rgba(${r},${gg},${b},${a})`;
    g.fill();
    g.lineWidth = Math.max(1, Math.min(2, rx / 9));
    g.strokeStyle = `rgba(${lr},${lg},${lb},0.9)`;
    g.stroke();
  }

  draw(cam: Camera, now: number, mouse: [number, number] | null, box: [number, number, number, number] | null) {
    const g = this.g, st = this.st, z = cam.zoom, R = st.info.rules, me = st.info.me;
    this.bank.stack.beginFrame();                                    // 빛이 바뀐 그림은 프레임마다 조금씩 다시 칠한다
    const W = cam.viewW, H = cam.viewH;
    const sx = (x: number) => (x - cam.x) * z, sy = (y: number) => (y - cam.y) * z;
    const vis = (x: number, y: number, pad = 40) => x >= -pad && x <= W + pad && y >= -pad && y <= H + pad;
    const a = st.alpha(now), t = st.smoothTime(now);
    const dt = this.lastNow ? Math.min((now - this.lastNow) / 1000, 0.1) : 0;
    this.lastNow = now;
    g.imageSmoothingEnabled = false;
    this.ctl.prune();
    const L = this.lightNow(), K = spriteK(z), stack = this.bank.stack;
    this.mouths.clear();
    const fresh = st.shots.filter((s) => !this.seenShots.has(s));      // 이번에 처음 본 공격
    for (const s of fresh) this.seenShots.add(s);
    // 밤의 횃불: 지형에 빛을 넘기고, 유닛·건물 칠하기에도 쓴다
    const night = nightAmount(this.scene.cycle.sunAlt());
    const torches = this.torches.update(st, night, now / 1000);
    this.scene.setTorches(this.torches.points());
    const tl = (x: number, y: number) => (torches.length ? this.torches.at(x, y) : 0);

    // 자원지 (확대할수록 커진다. 멀리서도 2배 아래로는 줄지 않는다)
    const taken = st.siteTaken(), ks = Math.max(2, Math.round(z * 0.6));
    for (const s of st.info.sites) {
      if (this.clean) break;                                         // 예쁜 스크린샷: 자원지 아이콘 없이
      if (taken.has(s.id) || this.fogLevel(s.x, s.y) === 0) continue;   // 전장의 안개: 안 가 본 곳은 그리지 않는다
      const x = sx(s.x), y = sy(s.y);
      if (!vis(x, y)) continue;
      const img = this.bank.site(s.kind, ks, !!s.snow, visOn());   // 시인성 강조: 밝은 바깥 테두리
      g.drawImage(img, Math.round(x - img.width / 2), Math.round(y - img.height / 2));
    }
    // 목장을 지을 수 있는 동물 떼 (말·순록, min_herd마리부터): 멀리서는 (병사 무리 배지처럼) 떼마다 자원지 같은 그림 하나.
    // 그보다 작은 떼는 동물을 그대로 그린다
    const herdIds = new Set<number>();
    if (z < UNIT_ZOOM && R.pasture && !this.clean) {                 // (예쁜 스크린샷: 떼 그림 대신 동물을 그대로)
      const kinds = new Set(Object.keys(R.pasture.food ?? {}).map(Number));
      for (const h of herdGroups(st, a, kinds, R.pasture.herd_r)) {
        if (h.n < R.pasture.min_herd) continue;
        for (const id of h.ids) herdIds.add(id);
        const x = sx(h.x), y = sy(h.y);
        if (!vis(x, y, 40)) continue;
        const img = this.bank.herd(h.kind, ks, visOn());
        if (!img) continue;
        const x0 = Math.round(x - img.width / 2), y0 = Math.round(y - img.height / 2);
        g.drawImage(img, x0, y0);
      }
    }
    // 드래곤 둥지 (땅의 장식: 건물·병사 아래)
    for (const [ly, lx] of st.info.lairs ?? []) {
      const x = sx(lx + 0.5), y = sy(ly + 0.5);
      if (!vis(x, y, 200) || this.fogLevel(lx + 0.5, ly + 0.5) === 0) continue;
      const kb = bigK(z);
      g.imageSmoothingEnabled = kb < 1;                                // 줄여 그릴 때는 부드럽게 (점이 빠져 깨지지 않게)
      stack.draw(g, 'lair', 0, L, x, y, kb, { dirs: 1, torch: tl(lx, ly) });
      g.imageSmoothingEnabled = false;
    }
    // 나라색 바닥 고리 (건물): 소속을 한눈에 (지형 위에 먼저, 건물이 그 위에)
    for (const b of st.builds.values()) {
      const x = sx(b.x), y = sy(b.y);
      if (b.own >= st.info.nations.length || !vis(x, y, 120)) continue;
      const rx = (R.build[b.kind].r + 0.8) * z;
      this.groundRing(x, y, rx, rx * 0.55, b.own, 0.34);
    }
    if (z >= UNIT_ZOOM) {                                         // 나라색 바닥 고리 (걷는 병사): 땅 위에 건물·병사보다 먼저
      const ur = Math.max(3.5, K * 5.2);
      for (const u of st.units.values()) {
        if (u.bits & 2 || u.bits & 4 || (u.own >= st.info.nations.length && u.own !== (R.caravan_own ?? 252) && u.own !== (R.army_own ?? 253))) continue;   // 배에 탄 병사, 나는 용기사는 빼고 (사막 상단은 모래빛 고리)
        const x = sx(lerp(u.px, u.x, a)), y = sy(lerp(u.py, u.y, a));
        if (vis(x, y)) this.groundRing(x, y, ur, ur * 0.5, u.own, 0.45);
      }
    }
    // 건물
    const selB = this.ctl.selB;
    const bubbles: [BuildRec, number, number][] = [];       // 말풍선 (병사들 위에 그리려고 나중에)
    const yards: BuildRec[] = [];
    const items: { y: number; f: () => void }[] = [];      // 건물과 횃불: 아래(앞)에 있는 것을 나중에
    for (const b of st.builds.values()) {
      const x = sx(b.x), y = sy(b.y);
      if (!vis(x, y, 120)) continue;
      items.push({ y: b.y, f: () => {
        const done = b.prog >= 1, name = `b${b.kind}`, dir = this.bdir(b), dirs = BDIRS;
        let box;
        if (!done) {                                           // 짓는 중: 흐린 다 지은 모습 위로 아래부터 쌓여 올라간다
          g.globalAlpha = 0.3;
          box = stack.draw(g, name, b.own, L, x, y, K, { dir, dirs, shadow: false });
          g.globalAlpha = 1;
          stack.draw(g, name, b.own, L, x, y, K, { dir, dirs, cut: Math.max(b.prog, 0.06), shadow: false, rim: visOn() });
        } else box = stack.draw(g, name, b.own, L, x, y, K, { dir, dirs, torch: Math.max(tl(b.x, b.y), night * 0.45), rim: visOn() });   // 제 횃불이 비춘다
        if (selB && selB[0] === b.slot && !this.clean) { g.strokeStyle = SEL; g.lineWidth = 1; g.strokeRect(box.x - 2.5, box.y - 2.5, box.w + 4, box.h + 4); }
        const bw = Math.max(box.w, 14);
        if (!done) this.bar(box.x + box.w / 2, box.y + box.h + 3, bw, b.prog, 'rgb(120,200,255)');
        else if (b.hp < 0.999) this.bar(box.x + box.w / 2, box.y - 4, bw, b.hp);
        if (done && b.kind === R.kinds.HALL && b.qlen && b.own === me) {
          if (z >= UNIT_ZOOM) bubbles.push([b, box.x + box.w / 2, box.y]);   // 가까이: 말풍선에 대기열 병사 아이콘
          else this.text(`${b.qlen}`, box.x + box.w + 2, box.y + 4, 12, 'rgb(255,240,200)');
        }
        if (done && b.kind === R.kinds.HARBOR && b.qlen && b.qkind === 2) yards.push(b);
      } });
    }
    for (const p of torches) {                                // 횃불: 횃대와 일렁이는 불꽃
      const x = sx(p.x), y = sy(p.y);
      if (!vis(x, y)) continue;
      items.push({ y: p.y, f: () => {
        const al = Math.min(1, night * 1.5);
        g.globalAlpha = al;
        stack.draw(g, 'torch', 0, L, x, y, K, { dirs: 1, torch: 1 });
        g.globalAlpha = 1;
        drawFlame(g, Math.round(x), Math.round(y - 5 * K), Math.round(K), now / 1000, p.id, al);
      } });
    }
    if (st.fences.length) {                                   // 목장 울타리: 그림자를 먼저 깔고, 기둥 사이 조각마다 건물들과 앞뒤를 정한다
      const fences = st.fences.map((f) => ({ ...f, prog: st.builds.get(f.b)?.prog ?? 1 }));   // 짓는 중이면 기둥이 하나씩 선다
      this.fence.drawShadows(g, fences, L, K, sx, sy, vis);
      items.push(...this.fence.pieces(fences, g, L, K, sx, sy, vis, tl));
    }
    this.penBeasts.sync(st.pens);                             // 목장 안의 동물: 들어온 자리에서 같은 모델로 이어서 거닌다
    this.penBeasts.update(Math.min(dt, 0.1), st.pens);
    items.push(...this.penBeasts.items(g, stack, L, K, t, sx, sy, vis, tl, st.pens));
    items.sort((p, q) => p.y - q.y);
    for (const it of items) it.f();
    for (const b of yards) this.shipyard(b, sx, sy, z, now);    // 항구 앞바다의 전함 건조 (건물에 가리지 않게 나중에)
    // 공격 요청 (나와 내 동맹이 함께 치자고 한 나라): 그 나라의 거점들 위에 붉은 과녁
    const marked = new Set((st.diplo?.targets ?? []).map((t) => t[1]));
    if (marked.size && !this.clean) {
      const pulse = 0.6 + 0.4 * Math.sin(now / 250);
      for (const b of st.builds.values()) {
        if (b.kind !== R.kinds.HALL || !marked.has(b.own)) continue;
        const x = sx(b.x), y = sy(b.y);
        if (!vis(x, y, 80)) continue;
        const r = Math.max(10, (R.build[b.kind].r + 1.5) * z);
        g.strokeStyle = `rgba(255,90,70,${pulse.toFixed(2)})`; g.lineWidth = 2;
        g.beginPath(); g.arc(Math.round(x), Math.round(y), r, 0, 7); g.stroke();
        for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          g.beginPath(); g.moveTo(x + ax * r * 0.7, y + ay * r * 0.7); g.lineTo(x + ax * r * 1.25, y + ay * r * 1.25); g.stroke();
        }
        this.text('공격 요청', x, y - r - 8, 12, 'rgb(255,150,130)', true, 'center');
      }
    }
    // 배
    for (const s of fresh) {                                          // 쏜 전함: 포탄이 나간 자리에서 가장 가까운 전함
      if (s.kind !== 2) continue;
      let id = -1, bd = 4;
      for (const b of st.boats.values()) { const d = Math.hypot(b.x - s.x0, b.y - (s.y0 + 2)); if (b.kind === 1 && d < bd) { bd = d; id = b.id; } }
      if (id >= 0) this.boatAim.set(id, { x: s.x1, y: s.y1, at: now });
    }
    const aimHold = (((R as { warship?: { cd: number } }).warship?.cd ?? 1.6) + 0.6) * 1000;       // 다음 발까지 옆을 대고 있는다
    for (const b of st.boats.values()) {
      if (b.bits & 1) continue;                                     // 아직 항구에서 출발 전
      const bx = lerp(b.px, b.x, a), by = lerp(b.py, b.y, a), x = sx(bx), y = sy(by);
      const ferry = b.kind === 0;
      const mx = b.x - b.px, my = b.y - b.py;                        // 가는 쪽으로 뱃머리를 돌린다 (화면 밖에서도: 들어올 때 옆으로 미끄러지지 않게)
      let ang = this.boatAng.get(b.id) ?? (b.dir < 0 ? Math.PI : 0);
      const aim = this.boatAim.get(b.id), moveAng = Math.atan2(my, mx), moving = Math.hypot(mx, my) > 0.01;
      if (aim && now - aim.at >= aimHold) this.boatAim.delete(b.id);
      if (moving) ang = turn(ang, moveAng, dt * 4);                  // 움직일 때: 늘 뱃머리가 가는 쪽 (쏘는 중이어도)
      else if (aim && now - aim.at < aimHold) {                      // 멈춰 쏠 때: 옆구리 (포문)가 목표를 향하게 (가까운 쪽 옆으로)
        const ta = Math.atan2(aim.y - by, aim.x - bx);
        const a1 = ta + Math.PI / 2, a2 = ta - Math.PI / 2;
        const diff = (q: number) => Math.abs(Math.atan2(Math.sin(q - ang), Math.cos(q - ang)));
        ang = turn(ang, diff(a1) < diff(a2) ? a1 : a2, dt * 5);
      }
      this.boatAng.set(b.id, ang);
      if (!vis(x, y, 60)) continue;
      const bob = ferry && Math.trunc(t * 2 + bx) % 2 ? 1 : 0;      // 살짝 출렁인다
      if (MOVING_BOAT.has(b.state)) {                                // 지나간 물보라 (고물 쪽)
        g.fillStyle = WAKE;
        const wa = ang;                                                   // 물보라는 고물 쪽 (움직일 땐 늘 정면을 본다)
        const c = Math.cos(wa), s = Math.sin(wa), back = (ferry ? 6 : 11) * K;
        for (const k of [1, 2]) g.fillRect(Math.round(x - c * (back + k * 3 * K)), Math.round(y - s * (back + k * 3 * K)), Math.round(K), Math.round(K));
      }
      const rc = stack.draw(g, ferry ? 'ferry' : 'warship', b.own, L, x, y + bob * K, K, { dir: dirOf(ang), torch: tl(bx, by), rim: visOn() });
      if (this.ctl.selShips.has(b.id) && !this.clean) { g.strokeStyle = SEL; g.lineWidth = 1; g.strokeRect(rc.x - 2.5, rc.y - 2.5, rc.w + 4, rc.h + 4); }
      if (b.hp < 0.999) this.bar(rc.x + rc.w / 2, rc.y - 4, Math.max(rc.w, 12), b.hp);
      if (ferry && b.cargo) this.text(`${b.cargo}`, rc.x + rc.w + 2, rc.y + rc.h / 2, 12, 'white', true);
    }
    // 야생 동물 (멀리서는 작게)
    this.breaths = this.breaths.filter((b) => now - b.at < 900);      // 숨결을 뿜은 자리 (그 뒤 0.9초 동안 숨결 자세)
    for (const s of fresh) {                                          // 뿜은 드래곤을 번호로 기억한다 (날거나 걸어서 자리를 옮겨도 숨결 자세: 입에서 나가게)
      if (s.kind !== 3) continue;
      let aid = -1, bd = 4;
      for (const an of st.animals.values()) { const d = Math.hypot(an.x - s.x0, an.y - s.y0); if (d < bd) { bd = d; aid = an.id; } }
      this.breaths.push({ x: s.x0, y: s.y0, tx: s.x1, ty: s.y1, at: now, aid });
    }
    const breathing = (x: number, y: number, id: number) => this.breaths.some((b) => b.aid === id || (b.aid < 0 && Math.hypot(b.x - x, b.y - y) < 2.5));
    const spots = animalSpots(st, a, sx, sy).filter((p) => !herdIds.has(p.an.id));   // 멀리서 떼 그림이 된 말·순록은 빼고
    this.aims = this.aims.filter((m) => now - m.at < m.life);     // 눈보라를 겨눈 곳 (땅에 표시는 없다: 드래곤이 그쪽을 바라볼 뿐)
    const aimOf = (an: { id: number; x: number; y: number; state: number }) => {   // 눈보라를 겨눈 쪽, 숨결을 뿜는 동안은 그 상대 쪽을 바라본다
      if (an.state === A_NOVA || an.state === A_AIR_NOVA) { const m = this.aims.find((q) => Math.hypot(q.ox - an.x, q.oy - an.y) < 3); return m ? [m.x, m.y] : null; }
      const b = this.breaths.find((q) => q.aid === an.id);
      return b ? [b.tx, b.ty] : null;
    };
    const aloft = (s: number) => s === A_FLY || s === A_AIR_NOVA || s === A_RAID || s === A_HOMEWARD;   // 나는 드래곤: 병사·건물 위에 (맨 나중에)
    const airSpots = spots.filter((p) => isHostile(R, p.an.kind) && aloft(p.an.state));
    const tameBars = z >= 1.2 ? drawAnimals(g, stack, L, spots.filter((p) => !airSpots.includes(p)), K, bigK(z), t, W, H, dt, tl, breathing, R, this.mouths, aimOf) : [];
    // 병사: 가까이서는 하나하나, 멀리서는 무리 배지
    // 사막 상단 (sim/caravan.py): 가까이서는 바다 구간의 상선 (상인·낙타·호위병은 배에 탔다), 멀리서는 상단마다 아이콘 하나 (수레 / 돛단배)
    const CO = R.caravan_own ?? 252;
    for (const c of st.caravans.values()) {
      const x = lerp(c.px, c.x, a), y = lerp(c.py, c.y, a);              // 상인·낙타의 가운데 (아이콘)
      const shx = lerp(c.spx, c.sx, a), shy = lerp(c.spy, c.sy, a);      // 상선 자리
      const mx = c.sx - c.spx, my = c.sy - c.spy;
      let ang = this.carAng.get(c.id) ?? Math.atan2(st.info.H / 2 - shy, st.info.W / 2 - shx);
      if (Math.hypot(mx, my) > 0.01) ang = turn(ang, Math.atan2(my, mx), dt * 4);
      this.carAng.set(c.id, ang);
      if (!vis(sx(x), sy(y), 60)) continue;
      g.globalAlpha = this.edgeFade(x, y);                          // 지도 가장자리: 밖에서 오가는 것처럼 흐리게
      if (z < UNIT_ZOOM) {
        this.caravanBadge(sx(x), sy(y), !!c.sea);
        if (c.hp < 0.999 && !this.clean) this.bar(sx(x), sy(y) + 13, 26, c.hp);        // 다친 상단: 아이콘 아래 체력 막대
      } else if (c.sea) {
        g.globalAlpha = this.edgeFade(shx, shy);
        this.groundRing(sx(shx), sy(shy), 4.5 * z, 2.2 * z, CO, 0.34);                   // 시인성 강조: 모래빛 고리
        const rc = stack.draw(g, 'merchant', CO, L, sx(shx), sy(shy), K, { dir: dirOf(ang), torch: tl(shx, shy), rim: visOn() });
        if (c.hp < 0.999 && !this.clean) this.bar(rc.x + rc.w / 2, rc.y - 4, Math.max(rc.w, 12), c.hp);   // 상선의 체력 막대 (배에 탄 상인·낙타)
      }
      g.globalAlpha = 1;
    }
    for (const id of [...this.carAng.keys()]) if (!st.caravans.has(id)) this.carAng.delete(id);
    const AO = R.army_own ?? 253;                                    // 사막 군대의 배 (바다를 건너는 동안): 노란빛 상선, 멀리서는 돛단배 아이콘
    for (const s of st.armyShips.values()) {
      const x = lerp(s.px, s.x, a), y = lerp(s.py, s.y, a);
      const mx = s.x - s.px, my = s.y - s.py;
      let ang = this.armyAng.get(s.id) ?? Math.atan2(st.info.H / 2 - y, st.info.W / 2 - x);
      if (Math.hypot(mx, my) > 0.01) ang = turn(ang, Math.atan2(my, mx), dt * 4);
      this.armyAng.set(s.id, ang);
      if (!vis(sx(x), sy(y), 60)) continue;
      g.globalAlpha = this.edgeFade(x, y);
      if (z < UNIT_ZOOM) this.caravanBadge(sx(x), sy(y), true, ARMY);
      else {
        this.groundRing(sx(x), sy(y), 4.5 * z, 2.2 * z, AO, 0.34);
        stack.draw(g, 'merchant', AO, L, sx(x), sy(y), K, { dir: dirOf(ang), torch: tl(x, y), rim: visOn() });
      }
      g.globalAlpha = 1;
    }
    for (const id of [...this.armyAng.keys()]) if (!st.armyShips.has(id)) this.armyAng.delete(id);
    const units = [...st.units.values()].filter((u) => !(u.bits & 2) && (z >= UNIT_ZOOM || u.own !== CO));   // 멀리서는 상단 아이콘이 대신
    if (z >= UNIT_ZOOM) {
      for (const s of st.shots) {                                 // 치는 병사는 맞는 쪽을 본다
        if (!fresh.includes(s) || s.kind >= 8) continue;          // 8·9 더위·동상: 치는 게 아니다
        const u = this.ctl.unitAt(s.x0, s.y0, 0.7, undefined, true);
        if (!u) continue;
        if (s.kind === 4) { this.spinAt.set(u.slot, now); continue; }   // 바위거북 발 구르기
        if (s.kind === 5) { this.roarAt.set(u.slot, now); continue; }   // 바위거북 낮은 포효
        if (s.kind === 15) this.throwAt.set(u.slot, now);               // 척탄병: 단지를 던지는 자세
        this.ang.set(u.slot, Math.atan2(s.y1 - s.y0, s.x1 - s.x0));
        if (s.kind === 3) this.breathAt.set(u.slot, now);
      }
      const list = units.map((u) => ({ u, x: sx(lerp(u.px, u.x, a)), y: sy(lerp(u.py, u.y, a)) }))
        .filter((p) => p.x > -80 && p.x < W + 80 && p.y > -120 && p.y < H + 80).sort((p, q) => p.y - q.y);
      const flying = (u: { bits: number }) => (u.bits & 4) !== 0;     // 날고 있다 (용기사)
      const shadowA = Math.max(0.12, L.shadow ? L.shadow.a * 0.9 : 0.12);
      for (const { u, x, y } of list) {                         // 날고 있는 병사의 땅 그림자 (모두 땅 위에 먼저)
        if (!flying(u)) continue;
        const sh = stack.silhouette(`u${u.kind}`, { frame: 1, dir: dirOf(this.ang.get(u.slot) ?? 0) });
        g.globalAlpha = shadowA;
        g.drawImage(sh.cv, Math.round(x - sh.ax * K + 3 * K), Math.round(y - sh.ay * K * 0.45 + 2 * K), sh.cv.width * K, Math.round(sh.cv.height * K * 0.45));
        g.globalAlpha = 1;
      }
      const air = list.filter((p) => flying(p.u));
      for (const { u, x, y: y0 } of [...list.filter((p) => !flying(p.u)), ...air]) {   // 걷는 병사, 그 위로 나는 병사
        const fly = flying(u), y = fly ? y0 - FLY_LIFT * K : y0;
        const breath = now - (this.breathAt.get(u.slot) ?? -1e9) < 900, dragon = !!R.unit_fly?.[u.kind];
        const pang = u.kind === TORTOISE, spun = now - (this.spinAt.get(u.slot) ?? -1e9), roared = now - (this.roarAt.get(u.slot) ?? -1e9);
        const frame = pang ? (u.state === 5 ? 2 : spun < STOMP_MS * 0.55 ? 3 : roared < 700 ? 4 : u.bits & 1 ? Math.trunc(t * 2.2 + u.slot * 0.3) % 2 : 0)   // 바위거북: 숨기, 발 구르기, 포효, 걷기
          : fly ? (breath ? 6 : 1 + (Math.trunc(t * 3 + u.slot * 0.3) % 2))                // 날갯짓, 날며 숨결
          : dragon ? (breath ? 5 : u.bits & 1 ? (Math.trunc(t * 3.2 + u.slot * 0.3) % 2 ? 7 : 8) : 0)   // 땅의 용기사: 숨결, 걷기, 서기
          : (u.kind === GRENADIER || u.kind === HORSE_GRENADIER) && now - (this.throwAt.get(u.slot) ?? -1e9) < 450 ? (u.kind === GRENADIER ? 2 : 4)   // 척탄병·척탄기마병: 던지는 자세
          : u.bits & 1 ? Math.trunc(t * 4.5 * 1.2 + u.slot * 0.37) % 2 : 0;   // 걸을 때 다리
        const mx = u.x - u.px, my = u.y - u.py;                    // 가는 쪽으로 몸을 돌린다
        let ang = this.ang.get(u.slot) ?? (u.slot % 2 ? Math.PI * 0.5 : Math.PI * 0.25);
        if (Math.hypot(mx, my) > 0.01) ang = turn(ang, Math.atan2(my, mx), dt * 10);
        this.ang.set(u.slot, ang);
        const shake = pang && spun > STOMP_MS * 0.55 && spun < STOMP_MS ? (Math.floor(spun / 40) % 2 ? K : -K) : 0;   // 내리찍을 때 흔들림
        if (u.own === CO) g.globalAlpha = this.edgeFade(lerp(u.px, u.x, a), lerp(u.py, u.y, a));   // 사막 상단: 지도 가장자리에서 흐리게
        const rc = stack.draw(g, `u${u.kind}`, u.own, L, x + shake, y, K, { frame, dir: dirOf(ang), torch: tl(lerp(u.px, u.x, a), lerp(u.py, u.y, a)), shadow: !fly, rim: visOn() && (u.own < st.info.nations.length || u.own === CO || u.own === (R.army_own ?? 253)) });
        g.globalAlpha = 1;
        if (u.bits & 8) {                                              // 얼어붙었다 (드래곤 눈보라): 발밑 얼음 고리와 반짝이
          const kp = Math.max(1, Math.round(K)), fx = Math.round(x), fy = Math.round(y);
          g.strokeStyle = 'rgba(200,236,255,0.9)'; g.lineWidth = kp;
          g.beginPath(); g.ellipse(fx, fy, Math.round(rc.w * 0.45), Math.round(rc.w * 0.2), 0, 0, TAU); g.stroke();
          g.fillStyle = 'rgb(230,246,255)';
          for (let q = 0; q < 3; q++) {
            const ph = (t * 2 + u.slot * 0.37 + q * 0.33) % 1;
            if (ph < 0.5) g.fillRect(Math.round(rc.x + rc.w * (0.2 + 0.3 * q)), Math.round(rc.y + rc.h * (0.25 + 0.2 * ((q * 2) % 3))), kp, kp);
          }
        }
        if (dragon && DRAGON_MOUTH[frame]) {                            // 숨결이 나올 입 자리
          const [mx, my, mz] = DRAGON_MOUTH[frame], d = dirOf(ang);
          const [dx, dy] = modelPoint(DRAGON_SIZE[0], DRAGON_SIZE[1], mx, my, mz, d, 16, K);
          const [ex, ey] = modelPoint(DRAGON_SIZE[0], DRAGON_SIZE[1], mx + BREATH_REACH, my, 0, d, 16, K);   // 입 앞쪽의 땅
          this.mouths.set(`u${u.slot}`, [x + dx, y + dy, x + ex, y0 + ey]);
        }
        if (this.ctl.sel.has(u.slot) && !this.clean) { g.strokeStyle = 'rgb(235,250,235)'; g.lineWidth = 1; g.beginPath(); g.moveTo(rc.x, rc.y + rc.h + 1.5); g.lineTo(rc.x + rc.w, rc.y + rc.h + 1.5); g.stroke(); }
        if (u.hp < 0.99) this.bar(rc.x + rc.w / 2, rc.y - 3, Math.max(rc.w - 2, 8), u.hp);
      }
    } else if (!this.clean) {                                        // (예쁜 스크린샷: 멀리서는 무리 배지 없이)
      const cell = 34, groups = new Map<string, { own: number; n: number; x: number; y: number; sel: boolean }>();
      for (const u of units) {
        const x = sx(lerp(u.px, u.x, a)), y = sy(lerp(u.py, u.y, a));
        const key = `${u.own},${Math.floor(y / cell)},${Math.floor(x / cell)}`;
        const e = groups.get(key) ?? { own: u.own, n: 0, x: 0, y: 0, sel: false };
        e.n++; e.x += x; e.y += y; e.sel ||= this.ctl.sel.has(u.slot);
        groups.set(key, e);
      }
      const list = [...groups.values()].map((e) => ({ ...e, x: e.x / e.n, y: e.y / e.n })).sort((p, q) => p.y - q.y);
      for (const e of list) {
        if (!vis(e.x, e.y)) continue;
        g.font = `bold 12px 'Malgun Gothic', sans-serif`;
        const w = Math.max(g.measureText(`${e.n}`).width + 8, 16), h = 15;
        const x0 = e.x - w / 2, y0 = e.y - h / 2;
        g.fillStyle = 'rgb(20,18,24)'; roundRect(g, x0 - 1, y0 - 1, w + 2, h + 2, 4); g.fill();
        const c = st.info.nations[e.own]?.color ?? (e.own === (R.army_own ?? 253) ? ARMY : DESERT);   // 사막 상단 편은 모래빛, 사막 군대는 밝은 노란빛
        g.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`; roundRect(g, x0, y0, w, h, 4); g.fill();
        if (e.sel) { g.strokeStyle = 'rgb(240,255,240)'; g.lineWidth = 1; roundRect(g, x0 - 2.5, y0 - 2.5, w + 5, h + 5, 5); g.stroke(); }
        this.text(`${e.n}`, e.x, e.y + 1, 12, 'white', true, 'center');
      }
    }
    if (z >= 1.2 && airSpots.length) {                              // 나는 드래곤은 맨 위에 (병사·나는 용기사·건물에 겹쳐 가리지 않게)
      tameBars.push(...drawAnimals(g, stack, L, airSpots, K, bigK(z), t, W, H, dt, tl, breathing, R, this.mouths, aimOf));
    }
    // 공격: 화살(날아가는 짧은 선), 포탄(검은 점 → 물보라), 칼부림(반짝)
    for (const s of st.shots) {
      const age = (t - s.t0) / 0.3;
      const ax = sx(s.x0), ay = sy(s.y0), bx = sx(s.x1), by = sy(s.y1);
      if (s.kind === 2) {                                         // 포탄: 아래 drawCannons에서 (발사 섬광 → 포물선 → 땅이면 폭발, 물이면 물기둥)
        if (fresh.includes(s)) this.cannons.push({ x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1, at: now,   // 배를 맞히면 물기둥 대신 폭발
          land: this.ctl.rules.land(Math.floor(s.y1), Math.floor(s.x1)) || [...st.boats.values()].some((b) => Math.hypot(b.x - s.x1, b.y - s.y1) < 2.5) });
      } else if (s.kind === 15) {                                // 유황 척탄병: 단지가 날아간다 (아래 grenades에서)
        if (fresh.includes(s)) this.pots.push({ x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1, at: now });
      } else if (s.kind === 16) {                                // 단지가 떨어진 자리에 불
        if (fresh.includes(s)) this.burns.push({ x: s.x0, y: s.y0, at: now, cold: s.x1 > 0.5 });
      } else if (s.kind === 6 || s.kind === 7) {                 // 화염탑: 불 (아래 flames에서)
        if (fresh.includes(s)) this.flames.push({ x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1, at: now, weak: s.kind === 7 });
      } else if (s.kind === 12) {                                // 드래곤이 눈보라를 겨눴다: 드래곤이 그쪽을 바라본다 (땅에 표시는 없다)
        const nv = R.wildlife?.[1]?.nova ?? { wind: 1.5, fly: 0.45 };
        if (fresh.includes(s)) this.aims.push({ x: s.x1, y: s.y1, ox: s.x0, oy: s.y0, at: now, wind: nv.wind * 1000, life: (nv.wind + nv.fly) * 1000 + 120 });
      } else if (s.kind === 13) {                                // 드래곤이 눈보라를 던졌다: 빛 구체가 겨눈 곳으로 날아간다
        if (fresh.includes(s)) this.throws.push({ x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1, at: now, life: (R.wildlife?.[1]?.nova?.fly ?? 0.45) * 1000 });
      } else if (s.kind === 10 || s.kind === 14) {               // 드래곤 눈보라: 떨어진 곳 큰 폭발 + 맞은 병사 자리마다 얼음 (아래 rings에서)
        if (fresh.includes(s)) this.rings.push({ x: s.x0, y: s.y0, at: now, kind: s.kind });
      } else if (s.kind === 4 || s.kind === 5) {                 // 바위거북: 발 구르기 / 포효 (아래 rings에서)
        if (fresh.includes(s)) this.rings.push({ x: s.x0, y: s.y0, at: now, kind: s.kind });
      } else if (s.kind === 3) {                                 // 서리 숨결: 아래 frost에서 (더 오래, 굵게)
        if (fresh.includes(s)) {
          const shooter = this.ctl.unitAt(s.x0, s.y0, 0.8, undefined, true);
          let src = shooter ? `u${shooter.slot}` : '';                  // 뿜은 것: 용기사 칸, 아니면 가장 가까운 드래곤
          if (!shooter) {
            let bd = 4;
            for (const an of st.animals.values()) { const d = Math.hypot(an.x - s.x0, an.y - s.y0); if (d < bd) { bd = d; src = `a${an.id}`; } }
          }
          this.frost.push({ x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1, at: now, air: !!(shooter && shooter.bits & 4), src });
        }
      } else if (s.kind === 8 || s.kind === 9) {                 // 기후 (sim/climate.py): 8 동상 눈송이, 9 더위 아지랑이
        if (z >= UNIT_ZOOM && age < 1) this.climateHit(bx, by, z, Math.max(age, 0), s.kind === 8);
      } else if (s.kind === 1) {                                 // 화살·망루
        const f = Math.min(Math.max(age, 0) * 1.6, 1.0), h = Math.max(f - 0.15, 0.0);
        g.strokeStyle = 'rgb(236,226,196)'; g.lineWidth = 1; g.beginPath();
        g.moveTo(ax + (bx - ax) * h, ay + (by - ay) * h); g.lineTo(ax + (bx - ax) * f, ay + (by - ay) * f); g.stroke();
      } else if (age < 0.5) {                                    // 칼부림
        g.fillStyle = 'rgb(255,250,230)'; g.beginPath(); g.arc(bx, by - 2 * z, Math.max(1, Math.trunc(z * 0.5)), 0, 7); g.fill();
      }
    }
    this.drawFrost(sx, sy, K, z, now);
    this.throws = this.throws.filter((b) => now - b.at < b.life);   // 날아가는 눈보라: 입 높이에서 겨눈 곳으로 포물선, 빛 구체 (픽셀 그림)
    for (const b of this.throws) {
      const f = (now - b.at) / b.life, h0 = 20 * K;                 // 입 높이에서 (입은 몸 가운데에서 겨눈 쪽으로 27점 앞)
      const ux = b.x1 - b.x0, uy = b.y1 - b.y0, un = Math.max(Math.hypot(ux, uy), 1e-6);
      const ax = sx(b.x0) + (ux / un) * 27 * K, ay = sy(b.y0) + (uy / un) * 27 * K * 0.7;
      const px = ax + (sx(b.x1) - ax) * f, py = ay + (sy(b.y1) - ay) * f - h0 * (1 - f) - Math.sin(Math.PI * f) * 14 * K;
      pixelOrb(g, Math.round(px), Math.round(py), Math.max(1, Math.round(K)), 0.75, t, 1);
    }
    this.drawRings(sx, sy, K, z, now, R);
    this.drawFlames(sx, sy, K, z, now);
    this.drawGrenades(sx, sy, K, z, now, R);
    this.drawCannons(sx, sy, K, z, now);
    if (!this.clean) this.drawFog(sx, sy, z, dt, W, H, now);                    // 전장의 안개 (예쁜 스크린샷엔 없다)
    if (this.clean) return;                                           // 예쁜 스크린샷: 아래 막대·말풍선·명령 표시·미리보기는 그리지 않는다
    for (const p of tameBars) this.bar(p.x, p.y, p.w, p.prog, p.col || undefined);   // 길들이기 진행, 드래곤 체력 (병사에 가리지 않게 나중에)
    for (const p of tameBars) if (p.label) this.text(p.label, p.x, p.y - 8, 11, 'rgb(205,232,255)', true, 'center');
    // 거점 위 말풍선: 대기열에 있는 병사 아이콘 (맨 앞은 훈련 진행 막대)
    for (const [b, cx, top] of bubbles) this.bubble(b, cx, top, z);
    // 명령 표시
    this.ctl.pings = this.ctl.pings.filter((p) => now - p.t0 < 600);
    for (const p of this.ctl.pings) {
      const f = (now - p.t0) / 600;
      g.strokeStyle = p.col; g.lineWidth = 1; g.beginPath(); g.arc(Math.trunc(sx(p.x)), Math.trunc(sy(p.y)), Math.trunc(4 + 10 * f), 0, 7); g.stroke();
    }
    // 진형: 그리는 중인 선과 설 자리 (근접 진하게, 원거리 옅게), 정면 화살표 / 방금 내린 진형의 자리 (잠깐)
    this.formation(sx, sy, now, z);
    // 드래그 상자
    if (box) { g.strokeStyle = 'rgb(230,240,230)'; g.lineWidth = 1; g.strokeRect(Math.min(box[0], box[2]) + 0.5, Math.min(box[1], box[3]) + 0.5, Math.abs(box[2] - box[0]), Math.abs(box[3] - box[1])); }
    // 건물 자리 미리보기
    const mode = this.ctl.mode;
    if (mouse && typeof mode === 'number') {                     // 놓을 건물이 커서에 (자원지 건물은 빈 자원지에 붙는다)
      const kind = mode;
      const [mx, my] = cam.toMap(mouse[0], mouse[1]);
      const t = this.ctl.placeTarget(kind, mx, my, z);
      const ok = t.ok;
      const px = t.ok ? sx(t.x) : mouse[0], py = t.ok ? sy(t.y) : mouse[1];
      let hx = px;                                               // 헛간 그림 자리 (목장은 울타리 오른쪽 바깥에 붙는다)
      if (kind === R.kinds.PASTURE && t.ok) {                   // 목장: 떼 둘레에 울타리가 둘러질 대략의 자리 (점선), 헛간은 그 오른쪽
        const rr = Math.round(R.pasture.radius * 0.85 * z);
        g.strokeStyle = 'rgba(240,230,200,0.7)'; g.lineWidth = 1; g.setLineDash([4, 4]);
        g.beginPath(); g.arc(Math.round(px), Math.round(py), rr, 0, Math.PI * 2); g.stroke();
        g.setLineDash([]);
        hx = px + rr + (R.build[kind].r + 1) * z;
      }
      g.globalAlpha = 0.55;
      const rc = stack.draw(g, `b${kind}`, me, L, hx, py, K, { dir: BTILT, dirs: BDIRS, shadow: false });
      g.globalAlpha = 1;
      g.strokeStyle = ok ? 'rgb(120,230,120)' : 'rgb(230,90,80)'; g.lineWidth = 1; g.strokeRect(rc.x - 2.5, rc.y - 2.5, rc.w + 4, rc.h + 4);
    }
  }
}

/** 목장에 들일 수 있는 동물 떼 (화면): 같은 종류가 herdR칸 안이면 한 떼 (서버 sim/pasture.py herd_at과 같은 기준).
 *  길들이는 중인 동물은 빼고. 반환: 떼마다 가운데 (보간한 자리), 종류, 마리 수, 동물 번호들. */
function herdGroups(st: GameState, a: number, kinds: Set<number>, herdR: number) {
  const left = [...st.animals.values()].filter((an) => kinds.has(an.kind) && an.state !== 3 && an.state !== 4);
  const out: { x: number; y: number; kind: number; n: number; ids: number[] }[] = [];
  while (left.length) {
    const s0 = left.pop()!;
    let x = lerp(s0.px, s0.x, a), y = lerp(s0.py, s0.y, a), n = 1;
    const ids = [s0.id];
    for (let i = left.length - 1; i >= 0; i--) {
      const o = left[i];
      if (o.kind === s0.kind && Math.hypot(o.x - s0.x, o.y - s0.y) < herdR) {
        x += lerp(o.px, o.x, a); y += lerp(o.py, o.y, a); n++;
        ids.push(o.id);
        left.splice(i, 1);
      }
    }
    out.push({ x: x / n, y: y / n, kind: s0.kind, n, ids });
  }
  return out;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}
