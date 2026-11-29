// 건물 말풍선: 건물을 누르면 그 위에 외교 말풍선(diplomacy.ts)과 같은 모양으로 그 건물의 정보.
//   거점·자원 건물: 이 건물에 보관된 자원 (가진 자원 × 이 건물이 늘린 한도 / 그 자원의 한도, sim/storage.py) — 무너지면 빼앗기는 몫.
//   자원 건물: 생산물과 1초 생산량 (풍부함 × 계절, 서버 sim/world.py _economy와 같은 식).
//   망루·화염탑·항구: 공격력, 간격, 사거리. 모든 건물: 체력, 짓는 중이면 진행.
//   내 다 지은 거점: 사막 상단 부르기 (받을 자원, 양, 낼 값 미리보기 game/market.ts, 상단 창고) 또는 오가는 내 상단 (sim/caravan.py).
// 내 건물은 고른 건물(ctl.selB), 다른 나라 건물은 살펴보기(ctl.inspect). 땅이나 다른 것을 누르면 꺼진다 (controller.selectPoint).

import type { Camera } from '../sim/camera.ts';
import type { Controller } from './controller.ts';
import type { GameState } from './state.ts';
import type { BuildRec } from './protocol.ts';
import { icon } from '../ui/icons.ts';
import { RES_NAMES, quote } from './market.ts';

const RES_ICONS = ['food', 'wood', 'stone', 'sulfur'];

export class BuildInfoUi {
  private bubble = document.createElement('div');
  private cur: [number, number] | null = null;
  private sig = '';
  private trade = { r: 1, a: 50 };                            // 사막 상단: 받을 자원 (0 식량 1 목재 2 석재 3 유황)과 양
  private dragging = false;                                    // 슬라이드 바를 끄는 중 (그동안은 말풍선을 다시 그리지 않는다)

  constructor(private st: GameState, private ctl: Controller, private weights: () => number[]) {
    this.bubble.className = 'diplo-bubble build-bubble';
    this.bubble.style.display = 'none';
    document.body.appendChild(this.bubble);
    this.bubble.addEventListener('pointerdown', (e) => e.stopPropagation());   // 말풍선을 눌러도 땅을 누른 것으로 치지 않게
    this.bubble.addEventListener('mousedown', (e) => e.stopPropagation());
    this.bubble.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });
    this.bubble.addEventListener('click', (e) => {                // 사막 상단 단추들 (내용을 다시 그려도 한 곳에서 받는다)
      const el = (e.target as HTMLElement).closest('[data-tr]') as HTMLElement | null;
      if (!el) return;
      e.stopPropagation();
      const act = el.dataset.tr!, b = this.target();
      if (act === 'r') this.trade.r = Number(el.dataset.v);
      else if (act === 'go' && b) this.ctl.caravan([b.slot, b.gen], this.trade.r, this.trade.a);
      this.sig = '';
      this.render();
    });
    this.bubble.addEventListener('input', (e) => {                // 슬라이드 바: 한도 − 가진 양까지만 올라간다, 받을·줄 자원은 곧장 고친다
      const el = e.target as HTMLInputElement;
      if (!el.classList.contains('trange')) return;
      const room = Number(el.dataset.room);
      if (Number(el.value) > room) el.value = String(room);
      this.trade.a = Number(el.value);
      el.style.setProperty('--val', `${(this.trade.a / Number(el.max)) * 100}%`);   // 민 곳까지 노랗게
      const pv = this.bubble.querySelector('.tpreview'), go = this.bubble.querySelector('.tgo') as HTMLButtonElement | null;
      const amt = this.bubble.querySelector('.tamt');
      const [html, ok] = this.preview();
      if (pv) pv.innerHTML = html;
      if (go) go.disabled = !ok;
      if (amt) amt.textContent = `${this.trade.a}`;
    });
    const stop = () => { if (this.dragging) { this.dragging = false; this.sig = ''; this.render(); } };
    this.bubble.addEventListener('pointerdown', (e) => { if ((e.target as HTMLElement).classList.contains('trange')) this.dragging = true; }, true);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  }

  reset(st: GameState, ctl: Controller) { this.st = st; this.ctl = ctl; this.hide(); }

  private target(): BuildRec | null {
    const ref = this.ctl.selB ?? this.ctl.inspect;
    if (!ref || this.ctl.sel.size) return null;                 // 병사를 함께 골랐으면 띄우지 않는다
    const b = this.st.builds.get(ref[0]);
    return b && b.gen === ref[1] ? b : null;
  }

  private hide() { this.cur = null; this.carCur = null; this.sig = ''; this.bubble.style.display = 'none'; }
  private carCur: number | null = null;                          // 말풍선을 띄운 사막 상단

  /** 사막 상단 말풍선: 누가 부른 상단, 오가는 모습, 실어 나르는 자원 (아이콘과 숫자), 남은 상인·낙타와 호위병. */
  private caravanInfo(c: import('./protocol.ts').CaravanRec): string {
    const nat = this.st.info.nations[c.own];
    const sw = nat ? `<span class="swatch" style="background:rgb(${nat.color.join(',')})"></span>` : '';
    const what = c.sea ? '상선으로 바다를 건너는 중' : ['', '오는 중', '교환하는 중', '돌아가는 중'][c.state] ?? '';
    const chips = c.cargo.map((v, k) => (v >= 1 ? `<span class="tchip ${c.state === 3 ? 'pay' : 'get'}">${icon(RES_ICONS[k], 16)}<b>${v}</b></span>` : '')).join('');
    const head = c.state === 3 ? '받은 값을 싣고 간다' : '짐을 싣고 온다';
    return `<div class="dhead">${sw}<span>${c.own === this.st.info.me ? '내가 부른 ' : nat ? esc(nat.name) + '의 ' : ''}사막 상단</span><button class="dclose" title="닫기 (Esc)">×</button></div>`
      + `<div class="bnote">${what}</div>`
      + `<div class="bsec trade"><div class="bhead">${head}</div><div class="tside">${chips || '<span class="bnote">빈 짐</span>'}</div></div>`
      + `<div class="bstat">${icon('soldier')}<span>상인·낙타 ${c.mem} · 호위병 ${c.esc}</span></div>`
      + `<div class="bnote">상인·낙타를 쓰러뜨리면 실은 것의 몫을 빼앗는다${c.state === 3 ? ' (돌아가는 상단을 털면 사막 군대가 온다)' : ''}</div>`;
  }

  /** 내용을 지금 상태로 (0.25초마다). */
  render() {
    if (this.dragging) return;
    const cv = this.ctl.caravanPick !== null ? this.st.caravans.get(this.ctl.caravanPick) : undefined;
    if (cv) {                                                     // 사막 상단: 실어 나르는 것
      this.cur = null; this.carCur = cv.id;
      this.bubble.style.display = '';
      const html = this.caravanInfo(cv);
      if (html !== this.sig) {
        this.sig = html;
        this.bubble.innerHTML = html;
        this.bubble.querySelector('.dclose')?.addEventListener('click', (e) => { e.stopPropagation(); this.ctl.caravanPick = null; this.hide(); });
      }
      return;
    }
    this.carCur = null;
    if (this.ctl.caravanPick !== null) this.ctl.caravanPick = null;   // 상단이 지도 밖으로 나갔다
    const b = this.target();
    if (!b) { this.hide(); return; }
    this.cur = [b.slot, b.gen];
    this.bubble.style.display = '';
    const html = this.html(b);
    if (html !== this.sig) {
      this.sig = html;
      this.bubble.innerHTML = html;
      this.bubble.querySelector('.dclose')?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.ctl.selB = null; this.ctl.inspect = null; this.hide();
      });
    }
  }

  /** 말풍선을 건물 위에 (매 프레임). */
  frame(cam: Camera) {
    if (this.carCur !== null) {                                   // 사막 상단 위에
      const c = this.st.caravans.get(this.carCur);
      if (c) {
        this.bubble.style.left = `${Math.round((c.x - cam.x) * cam.zoom)}px`;
        this.bubble.style.top = `${Math.round((c.y - 5 - cam.y) * cam.zoom)}px`;
      }
      return;
    }
    if (!this.cur) return;
    const b = this.st.builds.get(this.cur[0]);
    if (!b) return;
    const r = this.st.info.rules.build[b.kind]?.r ?? 3;
    this.bubble.style.left = `${Math.round((b.x - cam.x) * cam.zoom)}px`;
    this.bubble.style.top = `${Math.round((b.y - r - 1.5 - cam.y) * cam.zoom)}px`;
  }

  dispose() { this.bubble.remove(); }

  // ------------------------------------------------------------- 내용
  private html(b: BuildRec): string {
    const st = this.st, R = st.info.rules, K = R.kinds, me = st.info.me;
    const nat = st.info.nations[b.own], mine = b.own === me;
    const maxhp = R.build[b.kind].hp;
    const parts: string[] = [];
    // 머리줄: 나라 색, (다른 나라면 나라 이름) 건물 이름, 닫기
    const sw = nat ? `<span class="swatch" style="background:rgb(${nat.color.join(',')})"></span>` : '';
    parts.push(`<div class="dhead">${sw}<span>${mine || !nat ? '' : esc(nat.name) + '의 '}${R.build_names[b.kind]}</span>`
      + `<button class="dclose" title="닫기 (Esc)">×</button></div>`);
    // 체력, 짓는 중
    const hp = Math.round(b.hp * maxhp);
    parts.push(bar('체력', `${hp} / ${Math.round(maxhp)}`, b.hp, b.hp < 0.35 ? 'low' : ''));
    if (b.prog < 1) parts.push(bar('짓는 중', `${Math.round(b.prog * 100)}%`, b.prog, 'build'));
    const done = b.prog >= 1;
    // 거점·자원 건물: 보관된 자원 (이 건물이 늘린 한도만큼의 몫)
    const add = this.contrib(b.kind);
    const owner = st.nations[b.own];
    if (add.some((v) => v > 0) && owner) {
      const rows = [0, 1, 2, 3].filter((k) => add[k] > 0 && (k < 3 || owner.sulfur > 0 || b.kind !== K.HALL)).map((k) => {
        const total = owner.caps?.[k] ?? 0;
        const have = done && total > 0 ? (k < 3 ? owner.res[k] : owner.sulfur) * Math.min(add[k] / total, 1) : 0;
        return `<div class="bres">${icon(RES_ICONS[k])}<b>${Math.floor(have)}</b><span class="bcap">/ ${Math.round(add[k])}</span>`
          + `<span class="bgauge"><span style="width:${Math.min(have / add[k], 1) * 100}%"></span></span></div>`;
      }).join('');
      const head = !done ? '다 지으면 자원 한도가 는다' : mine ? '이곳에 보관된 자원 (무너지면 빼앗긴다)' : '이곳의 자원 (무너뜨리면 빼앗는다)';
      parts.push(`<div class="bsec"><div class="bhead">${head}</div>${rows}</div>`);
    }
    // 생산
    const prod = this.production(b);
    if (prod.length) {
      parts.push(`<div class="bsec"><div class="bhead">${done ? '생산' : '다 지으면 생산'}</div>`
        + prod.map(([k, v, note]) => `<div class="bstat">${icon(RES_ICONS[k])}<b>+${v.toFixed(2)}</b><span>/초 ${note}</span></div>`).join('')
        + `</div>`);
    }
    // 싸움
    const fight = this.combat(b);
    if (fight.length) parts.push(`<div class="bsec"><div class="bhead">공격</div>${fight.map((t) => `<div class="bstat">${icon('soldier')}<span>${t}</span></div>`).join('')}</div>`);
    if (b.kind === K.HALL && done && mine) parts.push(this.caravanHtml());
    if (b.kind === K.HALL && done && b.qlen) parts.push(`<div class="bnote">훈련 대기 ${b.qlen} (${Math.round(b.qtime)}초)</div>`);
    return parts.join('');
  }

  /** 사막 상단: 오가는 내 상단이 있으면 그 모습, 없으면 부르기 (받을 자원 · 양 · 낼 값 · 상단 창고). */
  private caravanHtml(): string {
    const st = this.st, mk = st.market;
    if (!mk) return '';
    const cur = mk.mine;
    if (cur) {
      const what = ['곧 지도 가장자리에 나타난다', '오는 중', '교환하는 중', '돌아가는 중'][cur.state] ?? '';
      return `<div class="bsec trade"><div class="bhead">사막 상단 · ${what}</div>${swap(cur.pay, cur.r, cur.give)}</div>`;
    }
    const { r } = this.trade, me = st.nations[st.info.me];
    if (!me) return '';
    const have = r < 3 ? me.res[r] : me.sulfur, cap = Math.max(me.caps?.[r] ?? 0, 1), room = Math.max(Math.floor(cap - have), 0);
    this.trade.a = Math.min(this.trade.a, room);
    const tabs = [0, 1, 2, 3].map((k) => `<button class="dbtn tres${k === r ? ' on' : ''}" data-tr="r" data-v="${k}" title="${RES_NAMES[k]}">${icon(RES_ICONS[k])}</button>`).join('');
    const [pv, ok] = this.preview();
    const pool = mk.pool.map((v, k) => `<span class="tpool">${icon(RES_ICONS[k])}${Math.floor(v)}</span>`).join('');
    return `<div class="bsec trade"><div class="bhead">무역 요청</div>`
      + `<div class="trow">${tabs}</div>`
      + `<div class="tslide"><input type="range" class="trange" min="0" max="${Math.round(cap)}" step="1" value="${this.trade.a}" data-room="${room}"`
      + ` style="--room:${(room / cap) * 100}%;--val:${(this.trade.a / cap) * 100}%" title="한도 ${Math.round(cap)} 중 ${Math.floor(have)}을 가졌다 (빈자리 ${room}까지)"><b class="tamt">${this.trade.a}</b></div>`
      + `<div class="tpreview">${pv}</div>`
      + `<button class="dbtn tgo" data-tr="go"${ok ? '' : ' disabled'}>요청하기</button>`
      + `<div class="tpools">상단 창고 ${pool}</div></div>`;
  }

  /** 교환 미리보기 (지금 고른 양으로, game/market.ts quote): 줄 자원 칩들 ⇄ 받을 자원 칩. [html, 요청할 수 있나] */
  private preview(): [string, boolean] {
    const { r, a } = this.trade;
    const [give, pay] = quote(this.st, r, a);
    if (a <= 0 || give <= 0) {
      const why = a <= 0 ? '' : `<div class="tless">지금은 살 수 없다 (상단 창고가 비었거나 낼 자원이 없다)</div>`;
      return [swap([0, 0, 0, 0], r, 0, true) + why, false];
    }
    const less = give < a ? `<div class="tless">상단 창고·낼 자원 때문에 ${give}까지</div>` : '';
    return [swap(pay, r, give) + less, true];
  }

  /** 이 건물이 늘리는 한도 (자원마다: 서버 sim/storage.py contrib와 같다). 거점은 모든 자원, 자원 건물은 그 자원. */
  private contrib(kind: number): number[] {
    const R = this.st.info.rules, K = R.kinds, st = R.store ?? { hall: 50, site: 25 };
    if (kind === K.HALL) return [st.hall, st.hall, st.hall, st.hall];
    const out = [0, 0, 0, 0];
    const res = kind === K.SULFUR_PIT ? 3 : kind === K.PASTURE ? 0 : R.yield_res?.[kind];   // 목장은 식량
    if (res !== undefined) out[res] = st.site;
    return out;
  }

  /** [자원 번호(유황 3), 1초 생산량, 설명]. 서버 _economy와 같은 식 (AI 난이도 배율은 빼고). */
  private production(b: BuildRec): [number, number, string][] {
    const st = this.st, R = st.info.rules, K = R.kinds, w = this.weights();
    const dot = (a: number[]) => a.reduce((s, v, i) => s + v * w[i], 0);
    if (b.kind === K.HALL) return (R.hall_yield as number[]).map((v, k) => [k, v, ''] as [number, number, string]).filter((x) => x[1] > 0);
    if (b.kind === K.PASTURE) {                                 // 목장: 든 동물마다 (겨울엔 덜), 서버 sim/pasture.py food와 같다
      const p = st.pens.get(b.slot), P = R.pasture;
      if (!p) return [];
      const n = p.spots.length, name = R.wildlife[p.kind]?.name ?? '';
      const per = P.food[String(p.kind)] ?? 0, f = 1 - w[3] * (1 - (P.winter[String(p.kind)] ?? 1));
      if (!p.done) return [[0, 0, `· 다 지으면 울타리 안의 ${name}이 든다`]];
      return [[0, per * n * f, `· ${name} ${n}/${P.cap}마리` + (w[3] > 0.05 ? ` · 겨울 ×${f.toFixed(1)}` : '') + (n >= 2 && n < P.cap ? ' · 봄·여름에 새끼' : '')
        + (Object.keys(R.wildlife[p.kind]?.mounts ?? {}).length && b.own === st.info.me ? ' · 보병·궁수를 고르고 오른쪽 클릭하면 말을 꺼내 탄다 (2마리는 남긴다)' : '')]];
    }
    const site = b.site >= 0 ? st.info.sites[b.site] : null;
    if (!site) return [];
    if (b.kind === K.SULFUR_PIT) return [[3, R.sulfur_yield * site.rich, `· 풍부함 ${site.rich.toFixed(1)}`]];
    const base = R.yield_base?.[b.kind];
    if (base === undefined) return [];
    const res = R.yield_res[b.kind];
    const sf = dot(R.season_yield[res]);
    const cold = site.cold ?? 1;
    const season = 1 + cold * (sf - 1);
    const note = `· 풍부함 ${site.rich.toFixed(1)}` + (Math.abs(season - 1) > 0.05 ? ` · 계절 ×${season.toFixed(1)}` : '');
    return [[res, base * site.rich * season, note]];
  }

  /** 공격 설명 줄들. */
  private combat(b: BuildRec): string[] {
    const R = this.st.info.rules, K = R.kinds;
    if (b.kind === K.TOWER) {
      const t = R.tower;
      return [`화살 ${t.dmg} · ${t.cd}초마다`, `사거리 ${t.range}칸`];
    }
    if (b.kind === K.FIRE_TOWER) {
      const f = R.fire;
      return [`불 ${f.dmg} · ${f.cd}초마다 · 둘레 ${f.splash}칸에 ×${f.splash_mul}`, `사거리 ${f.range.toFixed(1)}칸 · 드래곤에 ×${f.vs_dragon}`,
              `유황이 없으면 ×${f.weak}`];
    }
    if (b.kind === K.HARBOR) {
      const s = R.warship;
      return [`전함: 포 ${s.dmg} · ${s.cd}초마다 · 사거리 ${s.range}칸`];
    }
    return [];
  }
}

/** 교환 한 줄: 왼쪽에 줄 자원 칩들 (빨간 −), 가운데 ⇄, 오른쪽에 받을 자원 칩 (초록 +). 아이콘과 숫자만. */
function swap(pay: number[], r: number, give: number, empty = false): string {
  const chips = pay.map((v, k) => (v >= 0.5 ? `<span class="tchip pay">${icon(RES_ICONS[k], 16)}<b>−${Math.ceil(v)}</b></span>` : '')).join('');
  return `<div class="tswap${empty ? ' empty' : ''}"><div class="tside">${chips || '<span class="tchip pay"><b>−0</b></span>'}</div>`
    + `<div class="tarrow">⇄</div>`
    + `<div class="tside"><span class="tchip get">${icon(RES_ICONS[r], 16)}<b>+${Math.floor(give)}</b></span></div></div>`;
}

function bar(label: string, value: string, f: number, cls = ''): string {
  return `<div class="bbar ${cls}"><span class="blabel">${label}</span><span class="bgauge"><span style="width:${Math.max(0, Math.min(f, 1)) * 100}%"></span></span>`
    + `<span class="bval">${value}</span></div>`;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
