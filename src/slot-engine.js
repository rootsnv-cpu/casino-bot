'use strict';

// ============================================================
// 슬롯 엔진 — 5게임 공통 순수 로직 (렌더링/DB 없음)
// 배당 단위: 총 베팅 배수(float). 최종 지급 = floor(bet × win × scale)
// scale = calib(기본RTP 96% 보정) × (목표RTP ÷ 96)
// ============================================================

// ---------- 페이라인 정의 ----------
// 5x3 25라인 (row index per column)
const LINES_5X3_25 = [
  [1,1,1,1,1],[0,0,0,0,0],[2,2,2,2,2],[0,1,2,1,0],[2,1,0,1,2],
  [1,0,0,0,1],[1,2,2,2,1],[0,0,1,2,2],[2,2,1,0,0],[1,0,1,2,1],
  [1,2,1,0,1],[0,1,1,1,0],[2,1,1,1,2],[0,1,0,1,0],[2,1,2,1,2],
  [1,1,0,1,1],[1,1,2,1,1],[0,0,2,0,0],[2,2,0,2,2],[0,2,0,2,0],
  [2,0,2,0,2],[1,0,2,0,1],[1,2,0,2,1],[0,2,2,2,0],[2,0,0,0,2],
];
const LINES_5X3_10 = LINES_5X3_25.slice(0, 10);
// 5x4 20라인
const LINES_5X4_20 = [
  [0,0,0,0,0],[1,1,1,1,1],[2,2,2,2,2],[3,3,3,3,3],
  [0,1,2,3,3],[3,2,1,0,0],[0,1,1,1,0],[3,2,2,2,3],
  [1,2,3,2,1],[2,1,0,1,2],[0,0,1,2,3],[3,3,2,1,0],
  [1,0,0,0,1],[2,3,3,3,2],[0,2,0,2,0],[3,1,3,1,3],
  [1,1,2,3,3],[2,2,1,0,0],[0,3,0,3,0],[3,0,3,0,3],
];

// ---------- 게임 정의 ----------
// pays: 클러스터 게임 → [[최소개수, 배수], ...] 내림차순 / 라인 게임 → {3:x,4:x,5:x}
// calib: 시뮬 캘리브레이션 값 (scripts/sim_slot.js 가 산출, 세전 RTP 96% 기준)
const GAMES = {
  sugarpop: {
    id: 'sugarpop', name: '슈가팝 보난자', emoji: '🍭', color: 0xec4899,
    cols: 6, rows: 5, payType: 'cluster', tumble: true,
    calib: 1.6932, // v2 상후하박 페이 + 리트리거 27.9% — FS 25만 세션 직접 캘리브
    vol: 4, // 변동성 ⚡4 — 상후하박 페이테이블 (v2)
    symbols: [
      { id: 'banana',  weight: 105, pays: [[12, 4],   [10, 0.9],  [8, 0.15]] },
      { id: 'grape',   weight: 95,  pays: [[12, 6],   [10, 1.2],  [8, 0.2]] },
      { id: 'melon',   weight: 85,  pays: [[12, 8],   [10, 1.5],  [8, 0.3]] },
      { id: 'plum',    weight: 75,  pays: [[12, 12],  [10, 2],    [8, 0.5]] },
      { id: 'apple',   weight: 65,  pays: [[12, 15],  [10, 2.5],  [8, 0.6]] },
      { id: 'bluejel', weight: 42,  pays: [[12, 20],  [10, 5],    [8, 1]] },
      { id: 'greenjel',weight: 36,  pays: [[12, 25],  [10, 6],    [8, 1.2]] },
      { id: 'purpjel', weight: 30,  pays: [[12, 40],  [10, 12],   [8, 1.6]] },
      { id: 'heart',   weight: 24,  pays: [[12, 100], [10, 40],   [8, 8]] },
    ],
    // 리트리거 v2: 세션당 ~25% 목표 (스캐터 4개 요구 + fsBoost 1.8)
    scatter: { id: 'lolly', weight: 11, trigger: 4, freespins: 10, retrigger: 5, retriggerAt: 4, fsBoost: 1.8,
               freespinsBy: { 4: 10, 5: 12, 6: 15 },
               pays: { 4: 3, 5: 5, 6: 100 } },
    // 프리스핀 전용 멀티폭탄: 텀블 그리드마다 셀당 확률로 등장, 체인 승리에 합산 곱
    bombs: { cellChance: 0.02, fsOnly: true,
             values:  [2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 50, 100],
             weights: [40, 25, 15, 10, 8, 6, 5, 4, 3, 3, 2, 1, 0.5] },
    buyCost: 73.5, // 구매세션 8만회 직접실측 EV x70.6 기준 (RTP 96.0%)
  },

  thunder: {
    id: 'thunder', name: '갓 오브 썬더', emoji: '⚡', color: 0xf59e0b,
    cols: 6, rows: 5, payType: 'cluster', tumble: true,
    calib: 0.4818, // v3 비선형(누적멀티) 보정 — 자연/구매 세션 각 20만회 직접실측
    symbols: [
      { id: 'ring',    weight: 100, pays: [[12, 2],   [10, 0.75], [8, 0.25]] },
      { id: 'chalice', weight: 90,  pays: [[12, 4],   [10, 0.9],  [8, 0.4]] },
      { id: 'hglass',  weight: 80,  pays: [[12, 5],   [10, 1.2],  [8, 0.5]] },
      { id: 'bluegem', weight: 70,  pays: [[12, 8],   [10, 1.5],  [8, 0.8]] },
      { id: 'greengem',weight: 62,  pays: [[12, 10],  [10, 2],    [8, 1]] },
      { id: 'redgem',  weight: 44,  pays: [[12, 12],  [10, 4],    [8, 1.5]] },
      { id: 'helmet',  weight: 34,  pays: [[12, 15],  [10, 5],    [8, 2]] },
      { id: 'crown',   weight: 22,  pays: [[12, 50],  [10, 25],   [8, 10]] },
    ],
    vol: 5, // 변동성 ⚡5 — 오브 상위값 강화 (v2)
    scatter: { id: 'zeus', weight: 7, trigger: 4, freespins: 12, retrigger: 5, retriggerAt: 3, fsBoost: 1.5,
               freespinsBy: { 4: 12, 5: 15, 6: 20 },
               pays: { 4: 3, 5: 5, 6: 100 } },
    // 멀티 오브: 베이스+FS 모두 등장. 체인 승리 시 오브 합산 곱. FS는 누적 멀티 가산
    orbs: { cellChance: 0.0035, fsCellChance: 0.010,
            values:  [2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 50, 100, 250, 500],
            weights: [50, 25, 12, 8, 5, 3, 2, 1.5, 1, 0.7, 0.3, 0.15, 0.06, 0.02] },
    buyCost: 94.2, // v3 구매 fsEV x187.65 직접실측 (RTP 96.0%)
  },

  wolfmoon: {
    id: 'wolfmoon', name: '와일드 문', emoji: '🐺', color: 0x8b5cf6,
    cols: 5, rows: 3, payType: 'lines', lines: LINES_5X3_25,
    calib: 1.7968, // v2 freespinsBy 반영 — FS 20만 세션 직접 캘리브
    vol: 3, // 변동성 ⚡3
    symbols: [
      { id: 'j',      weight: 110, pays: { 3: 0.4,  4: 1.6,  5: 6 } },
      { id: 'q',      weight: 105, pays: { 3: 0.4,  4: 1.6,  5: 6 } },
      { id: 'k',      weight: 95,  pays: { 3: 0.6,  4: 2.4,  5: 8 } },
      { id: 'a',      weight: 90,  pays: { 3: 0.6,  4: 2.4,  5: 8 } },
      { id: 'cactus', weight: 60,  pays: { 3: 1.2,  4: 4.8,  5: 16 } },
      { id: 'eagle',  weight: 52,  pays: { 3: 1.6,  4: 6.4,  5: 20 } },
      { id: 'horse',  weight: 46,  pays: { 3: 2,    4: 8,    5: 24 } },
      { id: 'puma',   weight: 40,  pays: { 3: 2.4,  4: 9.6,  5: 32 } },
      { id: 'wolf',   weight: 30,  pays: { 3: 4,    4: 16,   5: 64 } },
    ],
    wild: { id: 'wild', weight: 14, cols: [1, 2, 3] }, // 2~4릴만
    scatter: { id: 'tepee', weight: 14, trigger: 3, freespins: 8, retrigger: 3, fsBoost: 2,
               freespinsBy: { 3: 8, 4: 10, 5: 12 },
               pays: { 3: 1.5, 4: 5, 5: 20 } },
    fsWinMult: 2, // 프리스핀 중 모든 승리 x2
    // 문 심볼: 금액 부착(베팅 배수). 6개+ → 머니 리스핀 (3회, 신규 문 등장 시 리셋)
    moon: { weight: 85, trigger: 6, respins: 3, respinCellChance: 0.08,
            fullGridBonus: 100, // 15칸 전부 문 → 그랜드 보너스
            values:  [0.5, 1, 1.5, 2, 3, 5, 8, 10, 15, 20, 30, 50],
            weights: [30, 25, 15, 10, 8, 5, 3, 2, 1.2, 0.6, 0.3, 0.1] },
    buyCost: 16,
  },

  sevens: {
    id: 'sevens', name: '슈퍼 세븐', emoji: '🔥', color: 0xef4444,
    cols: 5, rows: 3, payType: 'lines', lines: LINES_5X3_10,
    calib: 3.1663, // v2 freespinsBy 반영 — FS 20만 세션 직접 캘리브
    vol: 5, // 변동성 ⚡5 — 클래식 초고변동
    highVol: true,
    symbols: [
      { id: 'cherry', weight: 120, pays: { 3: 0.4, 4: 1.2,  5: 4 } },
      { id: 'lemon',  weight: 110, pays: { 3: 0.4, 4: 1.2,  5: 4 } },
      { id: 'orange', weight: 95,  pays: { 3: 0.6, 4: 2,    5: 6 } },
      { id: 'plum2',  weight: 85,  pays: { 3: 0.6, 4: 2,    5: 6 } },
      { id: 'melon2', weight: 55,  pays: { 3: 1.6, 4: 6,    5: 20 } },
      { id: 'bell',   weight: 40,  pays: { 3: 3,   4: 12,   5: 40 } },
      { id: 'bar',    weight: 26,  pays: { 3: 8,   4: 30,   5: 120 } },
      { id: 'seven',  weight: 13,  pays: { 3: 20,  4: 100,  5: 600 } },
    ],
    scatter: { id: 'star', weight: 13, trigger: 3, freespins: 10, retrigger: 3, fsBoost: 2,
               freespinsBy: { 3: 10, 4: 12, 5: 15 },
               pays: { 3: 2, 4: 10, 5: 50 } },
    fsWinMult: 3, // 프리스핀 중 모든 승리 x3
    buyCost: 29.6, // 구매세션 직접실측 EV x28.4 기준 (RTP 96.0%)
  },

  gemrush: {
    id: 'gemrush', name: '젬 러시', emoji: '💎', color: 0x06b6d4,
    cols: 5, rows: 4, payType: 'lines', lines: LINES_5X4_20,
    calib: 0.7246, // v2 freespinsBy 반영 — FS 20만 세션 직접 캘리브
    vol: 2, // 변동성 ⚡2 — 입문용 저변동
    symbols: [
      { id: 'amber',    weight: 105, pays: { 3: 0.3,  4: 1,    5: 4 } },
      { id: 'topaz',    weight: 95,  pays: { 3: 0.3,  4: 1,    5: 4 } },
      { id: 'emerald',  weight: 80,  pays: { 3: 0.5,  4: 1.6,  5: 6 } },
      { id: 'sapphire', weight: 68,  pays: { 3: 0.8,  4: 2.4,  5: 8 } },
      { id: 'ruby',     weight: 52,  pays: { 3: 1.2,  4: 4,    5: 14 } },
      { id: 'diamond',  weight: 34,  pays: { 3: 2.4,  4: 10,   5: 40 } },
      { id: 'crown2',   weight: 22,  pays: { 3: 5,    4: 20,   5: 80 } },
    ],
    // 확장 와일드: 2~4릴 착지 시 릴 전체 확장 → 확장 그리드로 1회 재평가(리스핀 프레임)
    wild: { id: 'wild', weight: 10, cols: [1, 2, 3], expanding: true },
    scatter: { id: 'prism', weight: 8, trigger: 3, freespins: 8, retrigger: 3, fsBoost: 2,
               freespinsBy: { 3: 8, 4: 10, 5: 12 },
               pays: { 3: 2, 4: 8, 5: 40 } },
    fsWildBoost: 2.2, // 프리스핀 중 와일드 가중치 배수
    buyCost: 17.4, // 구매세션 직접실측 EV x16.7 기준 (RTP 96.0%)
  },
};

const GAME_ORDER = ['sugarpop', 'thunder', 'wolfmoon', 'sevens', 'gemrush'];
const BASE_RTP = 96; // calib 기준 RTP (%)

// ---------- 유틸 ----------
function weightedPick(rng, items, weights) {
  let total = 0;
  for (const w of weights) total += w;
  let r = rng() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r <= 0) return items[i];
  }
  return items[items.length - 1];
}

// 심볼 추첨 테이블 (스캐터/와일드/문 포함) 캐시
const _drawCache = new Map();
function drawTable(game, opts) {
  const key = game.id + '|' + ((opts && opts.fs) ? 'fs' : 'base');
  if (_drawCache.has(key)) return _drawCache.get(key);
  const ids = [], ws = [];
  for (const s of game.symbols) { ids.push({ t: 'sym', id: s.id }); ws.push(s.weight); }
  if (game.scatter) {
    let sw = game.scatter.weight;
    // 프리스핀 중 스캐터 등장 부스트 → 리트리거(스핀 추가) 체감 상향
    if (opts && opts.fs && game.scatter.fsBoost) sw *= game.scatter.fsBoost;
    ids.push({ t: 'scatter', id: game.scatter.id }); ws.push(sw);
  }
  if (game.wild) {
    let w = game.wild.weight;
    if (opts && opts.fs && game.fsWildBoost) w *= game.fsWildBoost;
    ids.push({ t: 'wild', id: game.wild.id }); ws.push(w);
  }
  if (game.moon) { ids.push({ t: 'moon', id: 'moon' }); ws.push(game.moon.weight); }
  const table = { ids, ws };
  _drawCache.set(key, table);
  return table;
}

function rollCell(rng, game, col, opts) {
  const { ids, ws } = drawTable(game, opts);
  for (let guard = 0; guard < 50; guard++) {
    const pick = weightedPick(rng, ids, ws);
    // 열 제한 (와일드 2~4릴, 스캐터 특정릴 등) — 위반 시 재추첨
    if (pick.t === 'wild' && game.wild.cols && !game.wild.cols.includes(col)) continue;
    if (pick.t === 'scatter' && game.scatter.colsOnly && !game.scatter.colsOnly.includes(col)) continue;
    return pick;
  }
  return { t: 'sym', id: game.symbols[0].id };
}

function makeCell(rng, game, col, opts) {
  const pick = rollCell(rng, game, col, opts);
  const cell = { id: pick.id, t: pick.t };
  if (pick.t === 'moon') {
    const raw = weightedPick(rng, game.moon.values, game.moon.weights);
    cell.v = Math.round(raw * (opts.scale || 1) * 100) / 100; // 표시값 = 지급값
  }
  return cell;
}

function buildGrid(rng, game, opts) {
  const grid = [];
  for (let c = 0; c < game.cols; c++) {
    const colArr = [];
    for (let r = 0; r < game.rows; r++) colArr.push(makeCell(rng, game, c, opts));
    grid.push(colArr);
  }
  return grid;
}

function cloneGrid(grid) { return grid.map(col => col.map(cell => ({ ...cell }))); }

function countScatters(grid, game) {
  if (!game.scatter) return 0;
  let n = 0;
  for (const col of grid) for (const cell of col) if (cell.t === 'scatter') n++;
  return n;
}

// ---------- 클러스터(스캐터페이) 평가 ----------
function clusterPay(game, symId, count, scale) {
  const sym = game.symbols.find(s => s.id === symId);
  if (!sym) return 0;
  for (const [min, pay] of sym.pays) if (count >= min) return pay * (scale || 1);
  return 0;
}

// 승리 심볼 그룹 반환: [{id, count, pay, cells:[[c,r]...]}]
function evalCluster(grid, game, scale) {
  const counts = {};
  for (let c = 0; c < game.cols; c++)
    for (let r = 0; r < game.rows; r++) {
      const cell = grid[c][r];
      if (cell.t === 'sym') (counts[cell.id] = counts[cell.id] || []).push([c, r]);
    }
  const wins = [];
  for (const [id, cells] of Object.entries(counts)) {
    const pay = clusterPay(game, id, cells.length, scale);
    if (pay > 0) wins.push({ id, count: cells.length, pay, cells });
  }
  return wins;
}

// 텀블: 승리 셀 제거 → 중력 낙하 → 위에서 신규 채움
function tumbleGrid(rng, grid, game, winCells, opts) {
  const remove = new Set(winCells.map(([c, r]) => c + ':' + r));
  const next = [];
  for (let c = 0; c < game.cols; c++) {
    const keep = [];
    for (let r = 0; r < game.rows; r++)
      if (!remove.has(c + ':' + r)) keep.push(grid[c][r]);
    while (keep.length < game.rows) keep.unshift(makeCell(rng, game, c, opts));
    next.push(keep);
  }
  return next;
}

// 오브/폭탄 오버레이 부착 (텀블 그리드마다 독립 추첨)
function attachOverlays(rng, grid, game, opts) {
  const list = [];
  const useSpec = game.orbs ? game.orbs : (game.bombs && (!game.bombs.fsOnly || opts.fs) ? game.bombs : null);
  if (!useSpec) return list;
  const chance = (opts.fs && useSpec.fsCellChance) ? useSpec.fsCellChance : useSpec.cellChance;
  for (let c = 0; c < game.cols; c++)
    for (let r = 0; r < game.rows; r++)
      if (rng() < chance) {
        const v = weightedPick(rng, useSpec.values, useSpec.weights);
        list.push({ c, r, v });
      }
  return list;
}

// ---------- 라인 평가 ----------
function evalLines(grid, game, scale) {
  const wins = [];
  for (let li = 0; li < game.lines.length; li++) {
    const line = game.lines[li];
    let symId = null, count = 0;
    const cells = [];
    for (let c = 0; c < game.cols; c++) {
      const cell = grid[c][line[c]];
      const isWild = cell.t === 'wild';
      if (c === 0) {
        if (isWild) { symId = null; count = 1; cells.push([c, line[c]]); continue; }
        if (cell.t !== 'sym') break;
        symId = cell.id; count = 1; cells.push([c, line[c]]);
      } else {
        if (isWild) { count++; cells.push([c, line[c]]); continue; }
        if (cell.t === 'sym' && (symId === null || cell.id === symId)) {
          if (symId === null) symId = cell.id;
          count++; cells.push([c, line[c]]);
        } else break;
      }
    }
    if (count < 3) continue;
    // 전부 와일드면 최고가 심볼로 취급
    const sym = symId ? game.symbols.find(s => s.id === symId) : game.symbols[game.symbols.length - 1];
    if (!sym || !sym.pays[count]) continue;
    wins.push({ id: sym.id, line: li, count, pay: sym.pays[count] * (scale || 1), cells: cells.slice(0, count) });
  }
  return wins;
}

// 확장 와일드 (gemrush): 와일드 착지 릴 전체 와일드화
function expandWilds(grid, game) {
  const cols = [];
  for (let c = 0; c < game.cols; c++)
    if (grid[c].some(cell => cell.t === 'wild')) cols.push(c);
  if (!cols.length) return null;
  const next = cloneGrid(grid);
  for (const c of cols)
    for (let r = 0; r < game.rows; r++) next[c][r] = { id: game.wild.id, t: 'wild' };
  return { grid: next, cols };
}

// 문 머니 리스핀 (wolfmoon): 자동 해결 서브 피처
function runMoonRespin(rng, grid, game, scale) {
  const moons = [];
  for (let c = 0; c < game.cols; c++)
    for (let r = 0; r < game.rows; r++)
      if (grid[c][r].t === 'moon') moons.push({ c, r, v: grid[c][r].v });
  const frames = [];
  let respins = game.moon.respins;
  const total = game.cols * game.rows;
  while (respins > 0 && moons.length < total) {
    respins--;
    const landed = [];
    for (let c = 0; c < game.cols; c++)
      for (let r = 0; r < game.rows; r++) {
        if (moons.some(m => m.c === c && m.r === r)) continue;
        if (rng() < game.moon.respinCellChance) {
          const raw = weightedPick(rng, game.moon.values, game.moon.weights);
          landed.push({ c, r, v: Math.round(raw * (scale || 1) * 100) / 100 });
        }
      }
    if (landed.length) { moons.push(...landed); respins = game.moon.respins; }
    frames.push({ moons: moons.map(m => ({ ...m })), landed: landed.length, respinsLeft: respins });
    if (frames.length > 40) break; // 안전장치
  }
  let sum = moons.reduce((a, m) => a + m.v, 0);
  const full = moons.length >= total;
  if (full) sum += game.moon.fullGridBonus * (scale || 1);
  return { moons, frames, sum, full };
}

// ---------- 스핀 실행 ----------
// opts: { fs: bool, accum: number (thunder FS 누적멀티), rng, scale }
// 반환 win 값들은 베팅 배수 (scale 적용됨 — 표시값 = 지급값)
function playSpin(gameId, opts = {}) {
  const game = GAMES[gameId];
  if (!game) throw new Error('unknown game: ' + gameId);
  const rng = opts.rng || Math.random;
  const fs = !!opts.fs;
  const scale = opts.scale || 1;
  const cellOpts = { fs, scale };
  const frames = [];
  let totalWin = 0;
  let scatters = 0;
  let accumAdd = 0;

  if (game.payType === 'cluster') {
    let grid = buildGrid(rng, game, cellOpts);
    let chainWin = 0;
    let overlaySum = 0; // 오브/폭탄 합
    let step = 0;
    while (true) {
      scatters = Math.max(scatters, countScatters(grid, game));
      const overlays = attachOverlays(rng, grid, game, { fs });
      for (const o of overlays) overlaySum += o.v;
      const wins = evalCluster(grid, game, scale);
      const stepWin = wins.reduce((a, w) => a + w.pay, 0);
      chainWin += stepWin;
      frames.push({
        grid: cloneGrid(grid), overlays, wins,
        stepWin, chainWin, step,
      });
      if (!wins.length || step > 20) break;
      grid = tumbleGrid(rng, grid, game, wins.flatMap(w => w.cells), cellOpts);
      step++;
    }
    // 멀티 적용: 체인 승리 있고 오버레이 있으면 합산 곱
    let mult = 0;
    if (chainWin > 0 && overlaySum > 0) {
      if (game.orbs) { // thunder
        mult = fs ? (opts.accum || 0) + overlaySum : overlaySum;
        accumAdd = overlaySum;
      } else { // sugarpop bombs
        mult = overlaySum;
      }
    } else if (fs && game.orbs && overlaySum > 0) {
      accumAdd = overlaySum; // 승리 없어도 FS 누적은 가산 (오브 착지 시)
    }
    totalWin = mult > 0 ? chainWin * mult : chainWin;
    frames[frames.length - 1].appliedMult = mult;
  } else {
    // 라인 게임
    const grid = buildGrid(rng, game, cellOpts);
    scatters = countScatters(grid, game);
    let wins = evalLines(grid, game, scale);
    let win = wins.reduce((a, w) => a + w.pay, 0);
    frames.push({ grid: cloneGrid(grid), wins, stepWin: win, step: 0 });

    // 확장 와일드 재평가 (gemrush)
    if (game.wild && game.wild.expanding) {
      const exp = expandWilds(grid, game);
      if (exp) {
        const wins2 = evalLines(exp.grid, game, scale);
        const win2 = wins2.reduce((a, w) => a + w.pay, 0);
        if (win2 > win) { // 확장 결과가 더 크면 대체
          win = win2; wins = wins2;
          frames.push({ grid: exp.grid, wins: wins2, stepWin: win2, step: 1, expandedCols: exp.cols });
        }
      }
    }
    totalWin = win;

    // 문 머니 리스핀 (wolfmoon)
    if (game.moon) {
      let moonCount = 0;
      for (const col of grid) for (const cell of col) if (cell.t === 'moon') moonCount++;
      if (moonCount >= game.moon.trigger) {
        const feat = runMoonRespin(rng, grid, game, scale);
        totalWin += feat.sum;
        frames.push({ grid: cloneGrid(grid), moonFeature: feat, stepWin: feat.sum, step: frames.length });
      }
    }
    // 프리스핀 승수 (sevens/wolfmoon)
    if (fs && game.fsWinMult) totalWin *= game.fsWinMult;
  }

  // 스캐터 배당
  let scatterPay = 0;
  if (game.scatter && game.scatter.pays) {
    const keys = Object.keys(game.scatter.pays).map(Number).sort((a, b) => b - a);
    for (const k of keys) if (scatters >= k) { scatterPay = game.scatter.pays[k] * scale; break; }
  }
  totalWin += scatterPay;

  const fsTriggered = !fs && game.scatter && scatters >= game.scatter.trigger;
  const retrigAt = game.scatter ? (game.scatter.retriggerAt || game.scatter.trigger) : 99;
  const fsRetrigger = fs && game.scatter && game.scatter.retrigger > 0 && scatters >= retrigAt;

  return {
    frames, totalWin, scatters, scatterPay,
    fsTriggered, fsCount: fsTriggered ? spinsForScatters(game, scatters) : 0,
    fsRetrigger, fsExtra: fsRetrigger ? game.scatter.retrigger : 0,
    accumAdd,
  };
}

// 스캐터 개수 → 프리스핀 횟수 (freespinsBy 테이블, 초과분은 최고값)
function spinsForScatters(game, scatters) {
  const tbl = game.scatter && game.scatter.freespinsBy;
  if (!tbl) return game.scatter ? game.scatter.freespins : 0;
  const keys = Object.keys(tbl).map(Number).sort((a, b) => a - b);
  let spins = game.scatter.freespins;
  for (const k of keys) if (scatters >= k) spins = tbl[k];
  return spins;
}

// 프리스핀 구매 시 진입 스캐터 추첨: 트리거 88% / +1개 10% / +2개 2% (개수만큼 스핀 보너스)
function rollBuyScatters(gameId, rng = Math.random) {
  const game = GAMES[gameId];
  const t = game.scatter.trigger;
  const r = rng();
  const scatters = r < 0.88 ? t : r < 0.98 ? t + 1 : t + 2;
  const spins = spinsForScatters(game, scatters);
  return { scatters, spins, bonus: spins - spinsForScatters(game, t) };
}

// ---------- 스케일/지급 ----------
// targetRtp: 관리자 설정 % (기본 96)
function scaleOf(game, targetRtp) {
  const t = Number(targetRtp);
  const rtp = Number.isFinite(t) && t >= 50 && t <= 99 ? t : BASE_RTP;
  return game.calib * (rtp / BASE_RTP);
}

function payout(bet, rawWin, scale) {
  return Math.floor(bet * rawWin * scale);
}

// 배당표 표시용: 스케일 적용 배수 (소수 2자리)
function displayPay(base, scale) {
  return Math.round(base * scale * 100) / 100;
}

// ---------- 프리스핀 세션 러너 (봇/시뮬 공용) ----------
// spin() 1회 = FS 1스핀. 리트리거/누적멀티/잔여횟수 관리. 총 100스핀 안전캡.
// opts.spins: 시작 스핀수 오버라이드 (스캐터 개수별 차등/구매 추첨용)
function createFsSession(gameId, opts = {}) {
  const game = GAMES[gameId];
  const init = opts.spins || game.scatter.freespins;
  const s = {
    gameId,
    left: init,
    total: init,
    played: 0,
    accum: 0,       // thunder 누적 멀티
    totalWin: 0,    // 베팅 배수 합 (raw)
    done: false,
    spin() {
      if (s.done || s.left <= 0) { s.done = true; return null; }
      s.left--; s.played++;
      const r = playSpin(gameId, { fs: true, accum: s.accum, rng: opts.rng, scale: opts.scale });
      s.accum += r.accumAdd || 0;
      if (r.fsRetrigger && s.played < 100) { s.left += r.fsExtra; s.total += r.fsExtra; }
      s.totalWin += r.totalWin;
      if (s.left <= 0 || s.played >= 100) s.done = true;
      return r;
    },
  };
  return s;
}

module.exports = {
  GAMES, GAME_ORDER, BASE_RTP,
  playSpin, scaleOf, payout, displayPay, createFsSession,
  spinsForScatters, rollBuyScatters,
  // 시뮬/테스트 노출
  buildGrid, evalCluster, evalLines, runMoonRespin, weightedPick,
};
