// 개발용 숨은 콘솔: 혼자 하는 판 (배포 서버에서도), 사람이 여럿인 판은 서버를 --dev로 켰을 때만 (start 정보의 dev).
// 게임 중 ` 키로 열고 닫는다 (모바일: 오른쪽 위 ☰ 메뉴 버튼을 꾹 누른다). 입력칸 옆 [실행] 또는 Enter (휴대폰 키보드의 전송·완료)로 보낸다.
//   res 5000            모든 자원 +5000 (식량·목재·석재·유황)
//   res food 2000       하나만 (food/wood/stone/sulfur 또는 식량/목재/석재/유황)
//   spawn infantry 20  병사 소환: 지금 보는 화면 가운데에서 가장 가까운 걸을 수 있는 칸부터 (수를 빼면 1, 한 번에 200까지)
//                       infantry/archer/lancer/horsearcher/rider/tortoise/grenadier/horsegrenadier 또는 보병/궁수/창기병/기마궁수/용기사/바위거북/척탄병/척탄기마병
//   spawn warship 3     전함 (전함): 화면 가운데에서 가장 가까운 바다에 (한 번에 20척까지)
//   raid                겨울 드래곤 습격을 지금 (겨울이 아니어도)
//   army                사막 군대를 지금 내 나라에 (3초 뒤, 사막 상단이 오는 가장자리에서)
//   tribe desert        개척 카드를 지금 (temperate/snow/desert 또는 온대/설원/사막): 첫 거점을 그 기후의 새 거점으로 친다
// 서버도 같은 조건으로만 이 명령을 받는다 (멀티 판에서 치트를 막는다).

import type { Connection } from './net.ts';

const RES: Record<string, number> = { food: 0, wood: 1, stone: 2, sulfur: 3, 식량: 0, 목재: 1, 석재: 2, 유황: 3 };
const UNITS: Record<string, number> = {                    // 병종 번호 (sim/rules.py)
  infantry: 0, archer: 1, lancer: 2, horsearcher: 3, rider: 4, tortoise: 6, grenadier: 7, horsegrenadier: 8,
  보병: 0, 궁수: 1, 창기병: 2, 기마궁수: 3, 용기사: 4, 바위거북: 6, 척탄병: 7, 척탄기마병: 8,
};

export class DevConsole {
  readonly box = document.createElement('form');               // 입력칸 + [실행] [✕] (폼: 휴대폰 키보드의 전송 키도 제출이 된다)
  readonly el = document.createElement('input');

  constructor(private net: Connection, private say: (t: string) => void, private center: () => number[]) {
    this.box.className = 'dev-console';
    this.box.style.display = 'none';
    this.el.className = 'dev-input';
    this.el.placeholder = 'res 5000 · spawn infantry 20 · raid · army · tribe desert';
    this.el.autocomplete = 'off';
    this.el.autocapitalize = 'off';
    this.el.spellcheck = false;
    this.el.enterKeyHint = 'send';
    const go = document.createElement('button');
    go.type = 'submit'; go.className = 'dev-go'; go.textContent = '실행';
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'dev-x'; x.textContent = '✕';
    x.addEventListener('click', () => { if (performance.now() - this.openedAt > 500) this.toggle(false); });   // 연 직후 (꾹 누른 손가락을 뗄 때의 클릭)는 무시
    this.box.append(this.el, go, x);
    this.box.addEventListener('submit', (e) => {                 // [실행]이나 Enter
      e.preventDefault();
      this.run(this.el.value.trim());
      this.el.value = '';
      this.el.focus();
    });
    for (const ev of ['pointerdown', 'mousedown', 'touchstart'] as const) this.box.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
    this.el.addEventListener('keydown', (e) => {
      e.stopPropagation();                                   // 게임 단축키로 가지 않게
      if (e.key === 'Escape' || e.key === '`') { e.preventDefault(); this.toggle(false); }
    });
    document.body.appendChild(this.box);
  }

  private openedAt = 0;

  get open() { return this.box.style.display !== 'none'; }

  toggle(on = !this.open) {
    if (on && !this.open) this.openedAt = performance.now();
    this.box.style.display = on ? '' : 'none';
    if (on) setTimeout(() => this.el.focus(), 0); else this.el.blur();
  }

  private run(line: string) {
    const [cmd, a, b] = line.split(/\s+/);
    if (cmd === 'res') {
      const amount = Number(b ?? a);
      if (!Number.isFinite(amount)) { this.say('개발: res 숫자 / res food 숫자'); return; }
      const add = [0, 0, 0, 0];
      if (b !== undefined && RES[a] === undefined) { this.say('개발: 자원은 food / wood / stone / sulfur'); return; }
      if (b === undefined) add.fill(amount); else add[RES[a]] = amount;
      this.net.send({ t: 'dev', cmd: 'res', add });
    } else if (cmd === 'spawn') {                              // 화면 가운데 가까이에 병사 소환
      const kind = UNITS[(a ?? '').toLowerCase()], n = b === undefined ? 1 : Math.trunc(Number(b));
      if ((a ?? '').toLowerCase() === 'warship' || a === '전함') {      // 전함: 화면 가운데에서 가장 가까운 바다에 (한 번에 20척까지)
        if (!Number.isFinite(n) || n < 1) { this.say('개발: 수는 1 이상'); return; }
        const [x, y] = this.center();
        this.net.send({ t: 'dev', cmd: 'spawn_ship', n: Math.min(n, 20), x, y });
        return;
      }
      if (kind === undefined) { this.say('개발: spawn infantry|archer|lancer|horsearcher|rider|tortoise|grenadier|horsegrenadier|warship (또는 보병|궁수|창기병|기마궁수|용기사|바위거북|척탄병|척탄기마병|전함) [수]'); return; }
      if (!Number.isFinite(n) || n < 1) { this.say('개발: 수는 1 이상'); return; }
      const [x, y] = this.center();
      this.net.send({ t: 'dev', cmd: 'spawn', kind, n: Math.min(n, 200), x, y });
    } else if (cmd === 'raid' || cmd === '습격') {
      this.net.send({ t: 'dev', cmd: 'raid' });
    } else if (cmd === 'army' || cmd === '사막군대') {           // 사막 군대 (sim/desert_army.py)
      this.net.send({ t: 'dev', cmd: 'army' });
    } else if (cmd === 'tribe' || cmd === '부족') {                // 개척 카드 (sim/tribes.py Pioneer)
      const c = ['temperate', 'snow', 'desert'].indexOf((a ?? '').toLowerCase()) >= 0
        ? ['temperate', 'snow', 'desert'].indexOf((a ?? '').toLowerCase()) : ['온대', '설원', '사막'].indexOf(a ?? '');
      if (c < 0) { this.say('개발: tribe temperate|snow|desert (또는 온대|설원|사막)'); return; }
      this.net.send({ t: 'dev', cmd: 'tribe', c });
    } else if (line) this.say(`개발: 모르는 명령 ${cmd}`);
  }

  dispose() { this.box.remove(); }
}
