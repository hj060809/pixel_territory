// 로비 (데스크톱 game/menu.py의 Lobby): 도트 제목, 부제, 버튼(싱글 플레이, 멀티 플레이, 튜토리얼, 게임 방법), 아래 한 줄, 게임 방법 창.
// 오른쪽 아래: 동그란 커피 버튼 → '커피 한 잔 사주세요!' 창 (Buy Me a Coffee로 가는 링크).
// 배경(LobbyArt)과 왼쪽 그늘은 메뉴 캔버스에 따로 그린다 (pages/game.ts).

import { button, div, pixelTitle } from './widgets.ts';
import { touchMode } from '../ui/device.ts';
import { fillHelp, fillTouchHelp } from '../game/help.ts';
import { installApp } from '../ui/install.ts';
import { busyBox, coffeeLink, cupIcon } from '../ui/coffee.ts';
import { LATEST, PATCHES, dateLabel, rememberSeen, shouldShowPatch } from './patchNotes.ts';
import { patchBanner } from './patchBanner.ts';

export const HOW_TO: [string, string[]][] = [
  ['목표', ['다른 나라의 거점과 병사를 모두 없애면 승리.', '내 거점과 병사를 모두 잃으면 패배.']],
  ['전장의 안개', ['게임 설정 (싱글 설정, 방 설정)에서 켜면 내 병사·건물·배 둘레만 보인다. 가 보지 않은 곳은 검게, 가 봤지만 지금 안 보이는 곳은 어둡게 가려진다.',
    '가려진 곳의 적 병사·배·동물은 보이지 않고, 적 건물은 마지막으로 본 모습으로 남는다. 동맹과는 시야를 나눈다. 판 규칙이라 게임 중 메뉴에서는 바꿀 수 없다 (지면 모두 보인다).']],
  ['자원', ['농장은 식량, 벌목장은 목재, 채석장은 석재를 모은다.',
    '병사를 고르고 지도의 자원지를 오른쪽 클릭하면 짓는다.',
    '건물은 목재와 석재로 짓는다 (목재가 조금 더 든다). 채석장만 목재로 지을 수 있어, 석재가 바닥나도 다시 캘 수 있다.',
    '병사는 식량을 먹는다. 식량이 바닥나면 굶주려 약해진다.',
    '화면 왼쪽 위에 가진 자원과 1초 수입이 보인다 (늘면 초록, 줄면 붉은색, 굶주리면 식량이 붉게 깜빡인다). 그 아래는 계절과 농사 배율, 시각, 게임 속도.']],
  ['부족', ['시작 거점 둘레의 지형으로 부족이 정해진다: 설원이 많으면 설원, 사막이 많으면 사막, 아니면 온대. 왼쪽 위 자원 표시 옆의 동그란 부족 버튼을 누르면 내 부족의 효과가 보인다.',
    '지도 만들기 화면과 대기실의 시작 자리에도 부족 아이콘이 보인다. 다른 나라의 부족은 그 나라 거점을 누르면 보인다.',
    '개척: 다른 기후 지역 (거점 둘레 20칸 땅의 40% 이상이 설원·사막, 아니면 온대)에 거점을 다 지으면 카드가 뜬다. 지금 부족을 지키거나 그 기후의 부족으로 바꾼다. 고르지 않은 쪽의 기후 특성은 버린 것이라 다시 고를 수 없다 (카드는 나중에 부족 버튼으로 골라도 된다).',
    '지금 부족 기후의 거점을 모두 잃으면 남은 거점이 가장 많은 기후의 부족이 된다. 이렇게 잃은 기후는 버린 것이 아니라, 그 기후에 거점을 다시 지으면 다시 고를 수 있다.',
    '온대: 병사 훈련 시간 ×0.85 (15% 빠르게). 설원과 사막에선 느려지고 (×0.85) 추위·더위에 체력이 조금씩 깎인다. 사막에선 갈증으로 먹는 식량 ×1.2.',
    '설원: 설원에서 받는 피해 ×0.85, 설원에서 눈 때문에 느려지지 않는다 (다른 땅과 비슷한 빠르기). 사막에선 느려지고 더위에 깎이며 갈증으로 먹는 식량 ×1.2. 바위거북 길들이기 ×1.5.',
    '사막: 설원이 아닌 곳에서 공격력 ×1.2, 더위를 받지 않는다 (갈증은 받는다). 설원에선 느려지고 추위에 깎인다. 드래곤 길들이기 ×1.25.',
    '기후는 병사(보병·궁수·척탄병과 그 기병)만 받는다 (용기사·바위거북·배는 아니다). 추위·더위는 3초에 반쯤의 확률로 최대 체력의 2%씩, 30% 아래로는 깎이지 않는다 (맞으면 머리 위에 눈송이·아지랑이). 사막 지역의 병사는 부족과 상관없이 갈증으로 먹는 식량 ×1.2.']],
  ['사막 상단', ['내 거점을 누르면 말풍선 아래 [무역 요청]에서 사막 상단을 부른다: 받을 자원 (식량·목재·석재·유황)을 고르고 슬라이드 바로 양을 정하면 받을 자원과 줄 자원이 보인다 (바의 길이는 그 자원의 한도, 빈자리까지만 올라간다).',
    '값은 귀한 자원일수록 비싸다: 모든 나라와 상단 창고를 합쳐 적은 자원이 비싸고, 낼 때는 받는 자원을 뺀 내 자원에서 가진 비율대로 낸다.',
    '상단 창고는 모든 나라가 함께 쓴다. 누가 많이 사 가면 그 자원은 비싸지고 다시 찬다 (비었다가 2분이면 다 찬다, 한 번에 창고의 80%까지).',
    '부르면 5~10초 뒤 사막 (없으면 가장 더운 땅)에서 가장 가까운 지도 가장자리에서 걸어 들어와, 걷기와 배를 함께 따진 가장 빠른 길로 거점까지 온다 (바다는 항구 없이 해안에서 한 줄로 서서 하나씩 상선에 오른다, 배 위에서는 땅 병사가 칠 수 없지만 전함은 상선을 칠 수 있다). 멀리서 보면 상단마다 수레·돛단배 아이콘. 아이콘이나 상단 유닛을 누르면 실어 나르는 자원과 호위병 수가 보인다. 도착하면 값을 내고 짐을 받는다 (그사이 자원이 모자라면 낸 만큼만). 한 번에 상단 하나.',
    '상단에는 호위병이 붙는다 (짐이 많을수록 많이, 판이 흐를수록 기병·척탄병, 20분 뒤엔 바위거북까지). 상단은 어느 나라에도 속하지 않아 저절로 싸우지 않는다.',
    '남의 상단을 털 수 있다: 상단 유닛을 치라고 명령하면 노리던 것이 쓰러진 뒤에도 그 행렬의 가까운 유닛을 이어서 친다. 상인·낙타를 쓰러뜨리면 실은 자원의 몫 (오는 길은 짐, 돌아가는 길은 받은 값)을 가져간다. 쓰러진 상인·낙타는 그냥 죽고 남은 상단은 가던 길을 간다 (모두 쓰러지면 상단은 거기서 끝난다). 공격받으면 상단은 멈추지 않고, 호위병이 친 나라의 병사와 싸운다.',
    '사막 군대: 돌아가는 상단 (받은 값을 싣고 가는 상단)을 털면 40~90초 뒤 사막 군대 10명이 상단처럼 가장 빠른 길로 (바다는 항구 없이 배로) 그 나라에 보복하러 온다. 턴 나라하고만 싸우고 (다른 나라와는 서로 중립), 거점은 치지 않는다. 피해를 충분히 주거나 크게 꺾이면 물러간다. 오는 상단을 털면 보복이 없다.',
    'AI도 자원이 모자라면 상단을 부르고, 사막 부족 AI는 거점 가까이 오는 남의 상단을 털기도 한다.']],
  ['자원 한도', ['자원마다 모을 수 있는 한도가 따로 있다: 기본 200, 거점마다 모든 자원 +50, 자원 건물마다 그 자원 +25 (농장은 식량, 벌목장은 목재).',
    '한도에 닿으면 그 자원은 더 모이지 않는다 (왼쪽 위 자원 아래 막대가 가득 차면 주황).',
    '거점과 자원 건물이 창고를 겸한다: 무너지면 그 건물이 늘린 몫만큼의 자원을 마지막으로 친 나라가 빼앗아 간다.',
    '건물을 누르면 위에 말풍선: 체력, 보관된 자원, 생산량, 공격력. 다른 나라 건물도 볼 수 있다 (다른 곳을 누르면 닫힌다).']],
  ['건물과 병사', ['아래 버튼이나 숫자 키로 건물을 고르고 땅을 클릭하면 가까운 병사가 짓는다 (1 거점, 2 항구, 3~6 자원 건물, 7 목장, 8 망루, 9 화염탑).',
    '거점은 병사를 훈련하고, 망루는 다가오는 적을 쏘고, 항구는 해안에 지어 배를 띄운다.',
    'Q 보병, W 궁수, E 유황 척탄병, R 전함.  보병은 기병에 강하고, 기병은 궁수에 강하다.']],
  ['유황 척탄병', ['불붙인 유황 단지를 던지는 병사. 거점에서 E로 만든다 (식량 30, 목재 25, 유황 15).',
    '단지는 날아가 맞은 자리에서 깨지며 2초 동안 불이 붙는다: 직격 10에 불 속의 적은 초마다 3씩 타는다 (자기 편은 타지 않는다).',
    '건물에는 두 배, 바위거북에는 1.5배 (불은 껍질로 못 막는다). 뭉쳐 있는 적에게 강하다.',
    '사거리가 짧고 (9칸) 3초에 한 번 던져서, 달려드는 창기병 (1.5배)과 보병에 약하다. 설원에 떨어진 불은 약하다 (0.7배).',
    '유황 웅덩이는 사막에만 있어 사막 부족이 가장 쉽게 많이 뽑는다.',
    '척탄병이 야생말을 길들이거나 목장에서 말을 꺼내 타면 척탄기마병이 된다: 단지는 같고 훨씬 빠르며 더 멀리 던진다 (사거리 1.2배, 식량을 더 먹고, 다른 기병처럼 보병에 약하다).']],
  ['진형', ['병사를 둘 이상 고르고 오른쪽 버튼을 누른 채 끌어 선을 그으면 그 선을 따라 선다 (모바일: 아래 ▦ 진형 버튼을 켜고 한 손가락으로 긋는다, 화면 이동은 두 손가락).',
    '근접 병사(보병·창기병·바위거북)는 선 위에, 원거리 병사(궁수·기마궁수)는 그 뒤에. 줄마다 그은 선 처음부터 끝까지 고르게 퍼지고, 너무 많으면 여러 줄로 선다.',
    '정면은 병사들이 지금 있는 쪽의 반대편: 적 쪽으로 선을 그으면 된다. 끝을 시작점 가까이로 닫으면 둘레 방어선 (정면은 바깥, 원거리는 안쪽).',
    'A를 누른 뒤 왼쪽 버튼으로 그으면 가다가 만나는 적과 싸우며 간다.',
    '선 뒤에는 진형을 지킨다: 근접 병사는 제 자리에서 5칸 안의 적만 쫓고 돌아오며, 궁수는 제자리에서 사거리 안의 적을 쏜다. 다른 명령을 내리면 풀린다.']],
  ['야생말', ['초원의 야생말을 오른쪽 클릭하면 병사가 다가가 길들인다.',
    '길들이면 말에 올라 빠르고 강한 기병이 된다.',
    '길들이는 중에 맞거나 다른 명령을 받으면 끊긴다.']],
  ['순록', ['넓고 낮은 설원·툰드라에 순록이 촘촘한 무리로 산다. 사람이 다가가면 달아난다.',
    '순록은 병사가 탈 수 없어 길들이지 못한다 (오른쪽 클릭하면 병사는 그 자리로 간다). 목장에 들일 수 있다.']],
  ['목장', ['목장(7번 키)을 고르고 말이나 순록 떼를 누르면 그 떼 둘레에 울타리를 두르고, 울타리 바로 옆에 목장 건물을 짓는다 (3마리 넘는 떼).',
    '멀리서 보면 목장을 지을 수 있는 떼(3마리부터)는 말·순록 그림 하나로 묶여 보인다 (병사 무리처럼).',
    '짓는 동안 떼는 내 병사를 보고도 달아나지 않고 울타리 안으로 걸어 들어온다. 다 지을 때 울타리 안에 있는 동물만 목장에 든다 (다른 나라 병사가 오면 달아난다).',
    '목장의 동물은 식량을 낸다: 순록 마리마다 0.12/초 (겨울에도 ×0.7), 말 0.07/초 (겨울 ×0.4). 봄·여름에 새끼가 늘어 10마리까지. 식량 한도 +25.',
    '보병·궁수·척탄병을 고르고 내 말 목장(건물이나 울타리 안)을 오른쪽 클릭하면 병사마다 말을 한 마리씩 꺼내 타고 기병이 된다 (창기병·기마궁수·척탄기마병). 새끼를 치게 2마리는 남긴다.',
    '울타리 안에는 다른 건물을 짓지 못한다. 목장 건물이 무너지면 안의 동물이 달아난다.']],
  ['바위거북', ['사막의 바위거북은 병사가 먹이(식량)를 주면 길들일 수 있다.',
    '함께 싸우는 튼튼한 동료가 된다. 화살에 강하고, 둘레 적을 치며 적의 주의를 끈다.']],
  ['드래곤', ['넓은 설원의 둥지에서 잠들어 있다 (지도 만들기 화면에 표시). 다가가면 깨어 공격한다.',
    '체력을 많이 깎으면 잠시 쓰러진다. 그때 병사가 다가가 길들이면 용기사가 된다.',
    '체력이 깎일수록 기술이 는다: 90% 아래면 눈보라 (병사가 가장 많이 몰린 곳이나 용기사에게 빛 구체를 던져 크게 터뜨린다: 폭발 안의 병사는 용기사까지 체력의 55%를 잃고 2초 얼어붙는다. 병사를 한데 뭉쳐 두지 마라),'
    + ' 50% 아래면 날아올라 쓰러질 때까지 치고 빠진다: 병사들 반대쪽으로 사거리 밖까지 물러났다가 돌아보고 날아와 숨결을 뿜는다, 날면서도 눈보라를 던진다 (날 때는 궁수·기마궁수·망루·용기사만 맞힌다). 쓰러지면 땅에 떨어져 길들일 수 있다.',
    '겨울 습격: 1~2년에 한 번, 겨울이 오면 잠든 드래곤 하나가 깨어나 둥지와 이어진 설원 중 제 몫 (한 설원에 둥지가 여럿이면 가까운 쪽으로 나눈다) 어디든 병사와 건물을 날아다니며 친다 (거점은 치지 않는다). 체력이 30% 아래로 떨어지거나 겨울이 끝나면 둥지로 돌아간다. 습격 중인 드래곤은 길들일 수 없다: 둥지에서 깨워 쓰러뜨렸을 때만.',
    '용기사는 날아서 산과 바다를 넘고 넓은 범위를 공격한다. 나는 동안은 원거리 공격만 맞는다. 나라마다 2기까지.']],
  ['화염탑과 유황', ['화염탑은 넓은 범위에 불을 뿜는다. 드래곤에게 특히 강하다.',
    '불을 제대로 뿜으려면 유황이 필요하다. 사막의 유황 웅덩이에 채취장을 지어 모은다.']],
  ['외교', ['다른 나라의 거점을 누르면 동맹을 청할 수 있다. 나라마다 우리를 보는 눈(우호·보통·경계·적대)이 있다.',
    '동맹끼리는 서로 공격하지 않고, 자원과 병력을 원하는 만큼 보내거나 함께 칠 나라를 정할 수 있다. 동맹은 기간이 있고 연장할 수 있다.',
    '기간 중에 동맹을 깨면 배신자가 되어 한동안 더 큰 피해를 받고, 모든 나라가 등을 돌린다.']],
  ['바다', ['바다 건너로 보내면 병사들이 항구에서 배를 타고 함께 건넌다.',
    '섬에서 시작할 수도 있으니 항구를 지어 두자. 전함은 다른 나라의 배를 공격한다.',
    '전함은 해안도 포격한다: 사거리 안에 적 배가 없으면 바닷가의 적 병사와 건물을 쏜다 (건물에 1.5배, 둘레 병사도 덜 맞는다, 나는 용기사는 못 맞힌다). 전함을 고르고 땅의 적을 누르면 사거리 안까지 다가가 포격한다.',
    '땅에서도 배를 칠 수 있다: 궁수·기마궁수·척탄병·용기사는 사거리 안의 적 배도 표적으로 삼고 (유황 단지는 나무배에 2배), 망루·화염탑은 칠 병사가 없으면 배를 쏜다. 원거리 병사를 고르고 적 배를 누르면 해안의 사거리 안까지 걸어가 쏜다.',
    '원거리 병사는 표적을 가린다: 사거리 안의 적 (땅·바다·하늘) 가운데 가장 세게 맞는 쪽을 먼저 노린다 (상성, 숲, 기후를 따져서).']],
  ['자연과 계절', ['가을엔 수확이 많고, 추운 곳은 겨울에 농사가 멈춘다.',
    '숲과 산에선 느려지고, 숲 속에선 화살을 덜 맞는다.',
    '겨울엔 언 바다를 걸어서 건널 수 있지만, 녹으면 빠진다.']],
  ['멀티 플레이와 대화', ['멀티 플레이에서 방을 만들고 입장 코드를 알려 주면 친구와 함께한다. 사람과 AI를 합쳐 8나라까지.',
    '대기실과 게임 중에 대화할 수 있다. PC는 Enter로 입력하고, 💬 빠른 대화로 정해 둔 말을 바로 보낸다. 입력바는 화면 왼쪽 아래 💬 버튼에 접혀 있고, 잠시 안 쓰면 다시 접힌다.',
    '모바일은 오른쪽 위 💬 버튼으로 대화창을 연다. 왼쪽의 빠른 대사를 누르면 바로 보낸다.']],
];

const FEEDBACK_URL = 'https://forms.gle/T2pcd9yCjqrEZGep8';

/** 말풍선 그림 (도트 느낌, 커피잔과 같은 결). */
function bubbleIcon(size: number): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">
    <path d="M2 2h12v1h1v7h-1v1H7l-3 3v-3H2v-1H1V3h1z" fill="rgb(250,244,228)"/>
    <path d="M4 5h8v1H4zM4 8h6v1H4z" fill="rgb(120,72,40)"/>
  </svg>`;
}

/** 패치노트 아이콘 (도트: 말린 종이에 글줄, 금빛 끈). */
function scrollIcon(size: number): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">
    <path d="M3 2h9v1h1v10h-1v1H3v-1H2V3h1z" fill="rgb(250,244,228)"/>
    <path d="M2 2h2v2H2zM12 12h2v2h-2z" fill="rgb(200,190,170)"/>
    <path d="M5 5h6v1H5zM5 7h6v1H5zM5 9h4v1H5z" fill="rgb(120,72,40)"/>
    <path d="M10 10h3v4h-1v-1h-1v1h-1z" fill="rgb(255,214,120)"/>
  </svg>`;
}

export class Lobby {
  readonly el = div('menu lobby');
  private help: HTMLDivElement | null = null;
  private coffee: HTMLDivElement | null = null;
  private patch: HTMLDivElement | null = null;
  private patchShown = false;                     // 페이지를 열고 이미 보였나 (판에서 돌아올 때마다 다시 띄우지 않게)
  private busyOpen = false;

  constructor(onStart: () => void, onMulti: () => void, onTutorial: () => void) {
    this.el.appendChild(pixelTitle('Pixel Territory', 4));
    div('subtitle', this.el, '자연 속에서 플레이하는 실시간 전략 RTS');
    const col = div('lobby-buttons', this.el);
    button(col, '싱글 플레이', onStart, { size: 20, w: 260, h: 50 });
    button(col, '멀티 플레이', onMulti, { size: 20, w: 260, h: 50 });
    button(col, '튜토리얼', onTutorial, { size: 20, w: 260, h: 50 });
    button(col, '게임 방법', () => this.showHelp(), { size: 20, w: 260, h: 50 });
    // 모바일만 (CSS: body.touch), 앱으로 열었으면 숨김: 게임 방법 아래 [앱 설치하기] (같은 크기, 커피 버튼 같은 갈색·금색으로 눈에 띄게)
    button(col, '앱 설치하기', () => void installApp(), { size: 20, w: 260, h: 50 }).classList.add('install-btn');
    div('footer', this.el, '자원지를 차지하고, 병사와 건물로 지키세요.');
    const cb = document.createElement('button');            // 오른쪽 아래: 개발자에게 커피
    cb.className = 'coffee-btn';
    cb.title = '개발자에게 커피 한 잔';
    cb.innerHTML = cupIcon(26);
    cb.addEventListener('click', () => this.showCoffee());
    this.el.appendChild(cb);
    const pb = document.createElement('button');            // 오른쪽 위: 패치노트 (커피 버튼과 같은 동그란 아이콘 버튼)
    pb.className = 'coffee-btn patch-btn';
    pb.title = '패치노트';
    pb.innerHTML = scrollIcon(26);
    pb.addEventListener('click', () => this.showPatch());
    this.el.appendChild(pb);
    const fb = document.createElement('button');            // 커피 버튼 왼쪽: 피드백 → 소개 창 → 구글 폼 (새 탭)
    fb.className = 'feedback-btn';
    fb.innerHTML = `${bubbleIcon(22)}<span>피드백 하기</span>`;
    fb.addEventListener('click', () => this.showFeedback());
    this.el.appendChild(fb);
  }

  showCoffee() {
    if (this.coffee) return;
    const back = (this.coffee = div('modal-back', this.el));
    const box = div('modal coffee', back);
    div('coffee-icon', box).innerHTML = cupIcon(56);
    div('modal-title', box, '커피 한 잔 사주세요!');
    div('coffee-text', box, '재미있게 즐기셨다면 커피 한 잔으로 개발자를 응원해 주세요.\n더 좋은 게임을 만드는 데 큰 힘이 됩니다.');
    box.appendChild(coffeeLink('커피 사주러 가기', 'coffee-link', 22));
    button(box, '닫기', () => this.closeCoffee(), { w: 120, h: 38 }).classList.add('coffee-close');
    back.addEventListener('mousedown', (e) => { if (e.target === back) this.closeCoffee(); });
  }

  closeCoffee() { this.coffee?.remove(); this.coffee = null; }

  /** 로비에 들어올 때: 페이지를 열고 처음이고, 그만보기로 지금 버전을 넘기지 않았으면 패치노트. */
  maybeShowPatch() {
    if (this.patchShown || !shouldShowPatch()) return;
    this.patchShown = true;
    this.showPatch();
  }

  /** 패치노트 창 (커피 창 모양을 넓게): 왼쪽 위 제목과 버전, 날짜마다 그림과 바뀐 점 (아래로 내리면 이전 패치),
   *  아래 [그만보기] 토글과 [닫기]. 그만보기를 켜고 닫으면 새 패치가 올라올 때까지 보이지 않는다 (쿠키). */
  showPatch() {
    if (this.patch) return;
    const back = (this.patch = div('modal-back patch-back', this.el));
    const box = div('modal coffee patch', back);
    const head = div('patch-head', box);
    const pt = pixelTitle('패치노트', 2);               // 로비 제목과 같은 도트 글꼴
    pt.classList.add('patch-title');
    head.appendChild(pt);
    div('patch-ver', head, `v${LATEST}`);
    const body = div('patch-body', box);
    for (const p of PATCHES) {
      const sec = div('patch-sec', body);
      const h = div('patch-date', sec, dateLabel(p.date));
      div('patch-tag', h, `v${p.version}`);
      sec.appendChild(patchBanner(p, p === PATCHES[0]));      // 꾸민 배너: 게임 화면 + 도트 글꼴 제목·태그 (menu/patchBanner.ts)
      const ul = document.createElement('ul');
      ul.className = 'patch-list';
      for (const t of p.items) {                                // '기능: 설명 (수치)' → 기능 이름은 굵게
        const li = document.createElement('li'), k = t.indexOf(': ');
        if (k > 0 && k < 14) { const b = document.createElement('b'); b.textContent = t.slice(0, k); li.append(b, ': ' + t.slice(k + 2)); }
        else li.textContent = t;
        ul.appendChild(li);
      }
      sec.appendChild(ul);
    }
    const foot = div('patch-foot', box);
    const tog = document.createElement('label');
    tog.className = 'patch-toggle';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    tog.append(cb, Object.assign(document.createElement('span'), { className: 'patch-switch' }), Object.assign(document.createElement('span'), { textContent: '그만보기' }));
    tog.title = '켜고 닫으면 새 패치노트가 올라올 때까지 보이지 않아요';
    foot.appendChild(tog);
    const close = () => { rememberSeen(cb.checked); this.closePatch(); };
    button(foot, '닫기', close, { w: 120, h: 38 });
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  }

  closePatch() { this.patch?.remove(); this.patch = null; }

  /** [피드백 하기]: 커피 창과 같은 모양의 소개 창. 안의 버튼을 눌러야 구글 폼으로 (새 탭). */
  showFeedback() {
    if (this.coffee) return;
    const back = (this.coffee = div('modal-back', this.el));   // 커피 창과 같은 자리 (한 번에 하나)
    const box = div('modal coffee', back);
    div('coffee-icon', box).innerHTML = bubbleIcon(52);
    div('modal-title', box, '의견을 들려주세요!');
    div('coffee-text', box, '버그, 불편한 점, 바라는 기능, 재미있었던 점까지 무엇이든 좋아요.\n짧은 설문으로 남겨 주시면 다음 업데이트에 반영할게요.');
    const a = document.createElement('a');
    a.className = 'coffee-link';
    a.href = FEEDBACK_URL;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.innerHTML = `${bubbleIcon(22)}<span>피드백 남기러 가기</span>`;
    a.addEventListener('click', () => this.closeCoffee());
    box.appendChild(a);
    button(box, '닫기', () => this.closeCoffee(), { w: 120, h: 38 }).classList.add('coffee-close');
    back.addEventListener('mousedown', (e) => { if (e.target === back) this.closeCoffee(); });
  }

  /** 서버 접속자가 꽉 찼으면 로비 위에 안내 ([다시 시도]: 자리가 났으면 닫힌다). */
  async checkBusy() {
    const busy = async () => { try { return !!(await (await fetch('/api/status')).json()).busy; } catch { return false; } };
    if (this.busyOpen || !(await busy())) return;
    this.busyOpen = true;
    const close = busyBox(this.el, '서버에 접속한 사람이 많아 지금은 게임을 열 수 없습니다. 잠시 뒤에 다시 시도해 주세요', [
      ['다시 시도', () => { void busy().then((b) => { if (!b) { close(); this.busyOpen = false; } }); return false; }],
      ['닫기', () => { this.busyOpen = false; }],
    ]);
  }

  showHelp() {
    if (this.help) return;
    const back = (this.help = div('modal-back', this.el));
    const box = div('modal howto', back);
    div('modal-title', box, '게임 방법');
    const body = div('howto-body', box);                     // 설명만 스크롤 (제목과 닫기 버튼은 그대로)
    const cols = div('howto-cols', body);                    // 두 단으로 고르게 (CSS columns)
    HOW_TO.forEach(([head, base]) => {
      const sec = div('howto-sec', cols);
      div('howto-head', sec, head);
      for (const line of base) div('howto-line', sec, line);
    });
    div('howto-divider', body);                              // 줄글 아래: 그림 조작법 (기기에 맞춰, 게임 안 설명 창과 같은 그림)
    div('howto-head howto-controls', body, '조작');
    if (touchMode()) fillTouchHelp(body, true, true); else fillHelp(body, true, true);
    const foot = div('modal-foot', box);
    button(foot, '닫기', () => this.closeHelp(), { w: 120, h: 40 });
    back.addEventListener('mousedown', (e) => { if (e.target === back) this.closeHelp(); });
  }

  closeHelp() { this.help?.remove(); this.help = null; }

  /** Esc: 게임 방법 창을 닫는다. */
  key(e: KeyboardEvent) { if (e.key === 'Escape') { this.closeHelp(); this.closeCoffee(); } }
}
