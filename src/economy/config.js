'use strict';

// ─────────────────────────────────────────────────────────────
//  경제 config 로더 + 확률합 검증
//  · config/*.json 을 전부 로드해 이름(파일명 stem)으로 접근.
//  · 각 json에 "__checks__": [{ "path":"grades", "key":"chance", "sum":100 }]
//    를 넣으면 validateAll()이 path 배열의 key 합계가 sum(±tol)인지 검사, 아니면 throw.
//    path는 점표기(a.b.c) 지원. 값이 배열이면 각 원소의 key를 합산.
// ─────────────────────────────────────────────────────────────

const fs   = require('fs');
const path = require('path');

const DIR = path.join(__dirname, 'config');
const _cache = new Map();

function load(name) {
  if (_cache.has(name)) return _cache.get(name);
  const file = path.join(DIR, name + '.json');
  const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
  _cache.set(name, obj);
  return obj;
}

// 캐시 버스트: 관리툴이 config/*.json 을 디스크에서 바꾼 뒤 호출하면
// 다음 load() 가 디스크를 다시 읽어 핫리로드됨(봇 재시작 불필요).
// 주의: lazy 하게 매번 load() 를 호출하는 모듈(무기/마카롱/땅파기/던전/알바/상자/물음표)은
//       즉시 반영. inventory.js 처럼 모듈 최상단에서 load('general') 결과를 붙잡아 캐시한
//       소비자만 재시작 전까지 옛 값을 유지한다.
function clearCache(name) {
  if (name) _cache.delete(name);
  else _cache.clear();
}

// 점표기 경로로 중첩 값 추출
function dig(obj, p) {
  return p.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
}

function sumKey(node, key) {
  if (Array.isArray(node)) return node.reduce((s, e) => s + (Number(e[key]) || 0), 0);
  if (node && typeof node === 'object') return Object.values(node).reduce((s, e) => s + (Number(e && e[key]) || 0), 0);
  return NaN;
}

// 모든 config의 __checks__ 실행. 하나라도 어긋나면 throw (부팅 차단).
function validateAll(tol = 0.0001) {
  const names = fs.readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5));
  for (const name of names) {
    const cfg = load(name);
    const checks = cfg.__checks__ || [];
    for (const c of checks) {
      const node = dig(cfg, c.path);
      if (node == null) throw new Error(`[eco config] ${name}.json: 경로 '${c.path}' 없음`);
      const got = sumKey(node, c.key);
      if (!(Math.abs(got - c.sum) <= tol)) {
        throw new Error(`[eco config] ${name}.json: '${c.path}'.${c.key} 합계 ${got} ≠ ${c.sum} (확률표 오류)`);
      }
    }
  }
  return names;
}

module.exports = { load, validateAll, clearCache };
