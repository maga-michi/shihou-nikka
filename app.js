// 司法書士 日課帳：画面とロジック
const START = '2026-12-19';            // 出題開始日（この日が1日目）
const PER_WEEK_TEST = 10;              // 週次テストの最大問数
const WD = ['日', '月', '火', '水', '木', '金', '土'];
const QMAP = {};
TOPICS.forEach(t => t.qs.forEach(q => { QMAP[q.id] = q; }));
const TOPIC_BY_ID = Object.fromEntries(TOPICS.map(t => [t.id, t]));
const SUBJ_BY_ID = Object.fromEntries(SUBJECTS.map(s => [s.id, s]));

/* ---------- 日付 ---------- */
const pad = n => String(n).padStart(2, '0');
const fmt = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const dayNum = s => { const [y, m, d] = s.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return fmt(d); };
const today = () => { const t = fmt(new Date()); return t < START ? START : t; };
const wdOf = s => parse(s).getDay();
const weekStart = s => addDays(s, -((wdOf(s) + 6) % 7));
const jdate = s => { const d = parse(s); return (d.getMonth() + 1) + '月' + d.getDate() + '日（' + WD[d.getDay()] + '）'; };
const jshort = s => { const d = parse(s); return (d.getMonth() + 1) + '/' + d.getDate(); };
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s);

/* ---------- 出題スケジュール ---------- */
// 1日3トピック（3科目から1つずつ）。各科目の中では、まだ出していないトピックからランダムに選ぶ（日付ごとに固定）。
// 先に解き終えた（3問すべて回答した）トピックは、定期出題をスキップする。
// 出題済みの日付は S.issued に固定して、あとから変わらないようにする。
let SCHED = null;
const earlyDone = tp => { const a = S.daily['x-' + tp.id] || {}; return tp.qs.every(q => q.id in a); };
function buildSched() {
  const t = today(), horizon = addDays(t, 450);
  const map = {}, used = new Set(), last = {};
  const bySubj = {}; SUBJECTS.forEach(x => { bySubj[x.id] = TOPICS.filter(tp => tp.subj === x.id); });
  let changed = false;
  for (let d = START; d <= horizon; d = addDays(d, 1)) {
    const v = S.issued[d], fixed = (Array.isArray(v) ? v : (v ? [v] : [])).map(id => TOPIC_BY_ID[id]).filter(Boolean);
    const picks = SUBJECTS.map(sj => {
      const list = bySubj[sj.id];
      let tp = fixed.find(x => x.subj === sj.id);
      if (!tp) {
        const cands = list.filter(x => !used.has(x.id) && !earlyDone(x));
        if (cands.length) tp = cands[Math.floor(rng(d + '|' + sj.id)() * cands.length)];
        else tp = list.reduce((best, x) => ((last[x.id] || '') < (last[best.id] || '') ? x : best), list[0]);
      }
      used.add(tp.id); last[tp.id] = d; return tp;
    });
    if (d <= t && (!Array.isArray(v) || v.length !== picks.length)) { S.issued[d] = picks.map(x => x.id); changed = true; }
    map[d] = picks;
  }
  if (changed) flush();
  return map;
}
function topicsFor(date) {
  if (date < START) return [];
  if (!SCHED) SCHED = buildSched();
  return SCHED[date] || [];
}
function topicFor(date, subj) { return topicsFor(date).find(x => x.subj === subj) || null; }
function datesUpTo(end) {
  const out = [];
  for (let d = START; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

/* ---------- 乱数（週ごとに同じ並びにする） ---------- */
function rng(seedStr) {
  let h = 1779033703 ^ seedStr.length;
  for (let i = 0; i < seedStr.length; i++) { h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function shuffle(arr, r) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

/* ---------- 状態 ---------- */
const LS_KEY = 'shihou-nikka-v1';
let S = { daily: {}, weekly: {}, sets: {}, issued: {}, log: {}, rv: {}, flags: {} };
let remote = null, saveTimer = null;

function loadLocal() {
  try { const r = localStorage.getItem(LS_KEY); if (r) { const o = JSON.parse(r); S = Object.assign({ daily: {}, weekly: {}, sets: {}, issued: {}, log: {}, rv: {}, flags: {} }, o); } } catch (e) { /* 保存なしで続行 */ }
  migrateLog(); SCHED = null;
}
function persistLocal() { try { localStorage.setItem(LS_KEY, JSON.stringify(S)); } catch (e) { /* 無視 */ } }
function mergeInto(a, b) {
  for (const k of ['daily', 'weekly']) {
    a[k] = a[k] || {};
    for (const key in (b[k] || {})) a[k][key] = Object.assign({}, b[k][key], a[k][key] || {});
  }
  a.sets = Object.assign({}, b.sets || {}, a.sets || {});
  a.issued = Object.assign({}, b.issued || {}, a.issued || {});
  a.rv = a.rv || {};
  a.flags = Object.assign({}, b.flags || {}, a.flags || {});
  for (const dt in (b.rv || {})) a.rv[dt] = Object.assign({}, b.rv[dt], a.rv[dt] || {});
  a.log = a.log || {};
  for (const id in (b.log || {})) {
    const L = a.log[id] = a.log[id] || [];
    b.log[id].forEach(e => { if (!L.some(x => x.k === e.k && x.d === e.d && x.ok === e.ok)) L.push(e); });
  }
  migrateLog(); SCHED = null;
}
function save() { SCHED = null; flush(); }
function flush() {
  persistLocal();
  clearTimeout(saveTimer);
  if (!remote) return;
  saveTimer = setTimeout(() => {
    try { Promise.resolve(remote.set(JSON.parse(JSON.stringify(S)))).catch(() => {}); } catch (e) { /* 無視 */ }
  }, 600);
}
async function initRemote() {
  if (!(window.claude && window.claude.use)) return;
  try {
    const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
    if (!db || !user) return;
    const id = await user.id();
    if (!id) return;
    const ref = db.doc('data/users/' + id + '/state');
    const snap = await ref.get();
    if (snap.metadata && snap.metadata.fromCache && !snap.exists) return;   // 未確認のまま上書きしない
    remote = ref;
    const before = JSON.stringify(S);
    if (snap.exists) mergeInto(S, snap.data());
    persistLocal();
    const hasData = Object.keys(S.daily).length || Object.keys(S.weekly).length;
    if (hasData) await ref.set(JSON.parse(JSON.stringify(S)));
    if (JSON.stringify(S) !== before) route();
  } catch (e) { /* 端末内の保存だけで続行 */ }
}

/* ---------- 解答履歴と復習（誤答→3日後、正解後→1週間後、2連続正解で定着） ---------- */
// ログの1件：{ d: 解いた日, ok: 正解したか, k: どの出題か（日付／x-トピック／w:週／r:日） }
function ensureLog(id, ok, k, d) {
  const L = S.log[id] = S.log[id] || [];
  if (!L.some(e => e.k === k)) L.push({ d, ok, k });
}
function addLog(id, val, k, correct) { ensureLog(id, val === (correct === undefined ? QMAP[id].a : correct), k, today()); }
function dropLog(k) {
  for (const id in S.log) { S.log[id] = S.log[id].filter(e => e.k !== k); if (!S.log[id].length) delete S.log[id]; }
}
function migrateLog() {
  for (const key in S.daily) for (const id in S.daily[key]) {
    if (!QMAP[id]) continue;
    ensureLog(id, S.daily[key][id] === QMAP[id].a, key, isDate(key) ? key : today());
    if (isDate(key) && !S.issued[key]) S.issued[key] = QMAP[id].topic;
  }
  for (const wk in S.weekly) for (const id in S.weekly[wk]) if (QMAP[id]) ensureLog(id, S.weekly[wk][id] === QMAP[id].a, 'w:' + wk, today());
  for (const dt in S.rv) for (const id in S.rv[dt]) if (QMAP[id]) ensureLog(id, S.rv[dt][id] === QMAP[id].a, 'r:' + dt, dt);
}
// 履歴を順に追って、いまの状態を求める。
//  ok=合格（初回正解、または誤答のあと2連続正解で定着）／wrong=誤答→3日後／rec1=誤答のあと1回正解→1週間後
function qState(id) {
  const L = (S.log[id] || []).slice().sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  let st = 'new', due = null, healed = false;
  for (const e of L) {
    if (e.ok) {
      if (st === 'new' || st === 'ok') st = 'ok';
      else if (st === 'wrong') { st = 'rec1'; due = addDays(e.d, 7); }
      else if (st === 'rec1') { st = 'ok'; healed = true; due = null; }
    } else { st = 'wrong'; due = addDays(e.d, 3); healed = false; }
  }
  return { st, due, healed, log: L };
}
const isFlag = id => !!(S.flags && S.flags[id]);
function setFlag(id, v) { S.flags = S.flags || {}; S.flags[id] = !!v; save(); }
const solvedToday = id => (S.log[id] || []).some(e => e.d === today());
function okStreak(id) { let n = 0; const L = qState(id).log; for (let i = L.length - 1; i >= 0 && L[i].ok; i--) n++; return n; }
// ランダム出題の対象：当日に解いた問題がなく、4回連続正解で外れていない（フラグ付きは外れない）
function randEligible(t) {
  if (t.qs.some(q => solvedToday(q.id))) return false;
  return t.qs.some(q => isFlag(q.id) || okStreak(q.id) < 4);
}
const good = (id, v) => v !== undefined && (v === QMAP[id].a || qState(id).st === 'ok');
const QORDER = {}; Object.keys(QMAP).forEach((id, i) => { QORDER[id] = i; });
function reviewState(date) {
  const due = [], later = [];
  for (const id in S.log) {
    if (!QMAP[id]) continue;
    const q = qState(id);
    if (q.st === 'wrong' || q.st === 'rec1') (q.due <= date ? due : later).push({ id, due: q.due, st: q.st });
  }
  const done = Object.keys((S.rv || {})[date] || {}).filter(id => QMAP[id]);
  const ids = Array.from(new Set(due.map(x => x.id).concat(done))).sort((a, b) => QORDER[a] - QORDER[b]);
  const answered = ids.filter(id => id in ((S.rv || {})[date] || {})).length;
  const nextDue = later.filter(x => !ids.includes(x.id)).sort((a, b) => (a.due < b.due ? -1 : 1));
  return { ids, answered, later: nextDue };
}

/* ---------- 集計 ---------- */
function dailyScore(date, subj) {
  const ans = S.daily[date] || {};
  let n = 0, c = 0, total = 0;
  topicsFor(date).filter(t => !subj || t.subj === subj).forEach(t => t.qs.forEach(q => { total++; if (q.id in ans) { n++; if (good(q.id, ans[q.id])) c++; } }));
  return { n, c, total, done: total > 0 && n === total };
}
function subjectStats(subjId) {
  let issued = 0, n = 0, c = 0;
  datesUpTo(today()).forEach(d => {
    if (!topicFor(d, subjId)) return;
    issued++;
    const s = dailyScore(d, subjId); n += s.n; c += s.c;
  });
  const tps = TOPICS.filter(t => t.subj === subjId);
  const mastered = tps.filter(t => t.qs.every(q => qState(q.id).st === 'ok')).length;
  return { issued, n, c, rate: n ? Math.round(c / n * 100) : null, total: tps.length, mastered, pct: tps.length ? Math.round(mastered / tps.length * 100) : 0 };
}
function streak() {
  const t = today();
  let d = dailyScore(t).done ? t : addDays(t, -1);
  let n = 0;
  while (d >= START && dailyScore(d).done) { n++; d = addDays(d, -1); }
  return n;
}

/* ---------- 週次テスト ---------- */
function weekDates(wk) {
  const out = [], end = today();
  for (let i = 0; i < 7; i++) { const d = addDays(wk, i); if (d >= START && d <= end) out.push(d); }
  return out;
}
function weeklySet(wk) {
  if (S.sets[wk]) return S.sets[wk];
  const r = rng('week-' + wk);
  const lists = shuffle(weekDates(wk).flatMap(d => topicsFor(d)), r).map(t => shuffle(t.qs.map(q => q.id), r));
  const picked = [];
  for (let round = 0; picked.length < PER_WEEK_TEST; round++) {
    let added = false;
    for (const l of lists) {
      if (round < l.length && picked.length < PER_WEEK_TEST) { picked.push(l[round]); added = true; }
    }
    if (!added) break;
  }
  return shuffle(picked, r);
}
function weekAvailable(wk) {
  const t = today();
  if (wk < weekStart(t)) return true;               // 過去の週はいつでも
  const w = wdOf(t); return w === 6 || w === 0;     // 今週は土日だけ
}
function weeklyScore(wk) {
  const set = weeklySet(wk), ans = S.weekly[wk] || {};
  let n = 0, c = 0;
  set.forEach(id => { if (id in ans) { n++; if (good(id, ans[id])) c++; } });
  return { n, c, total: set.length, done: set.length > 0 && n === set.length };
}

/* ---------- 小さなDOMヘルパー ---------- */
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) { if (c == null || c === false) continue; e.append(c.nodeType ? c : document.createTextNode(String(c))); }
  return e;
}
const link = (href, cls, ...kids) => h('a', { href, class: cls }, ...kids);
const chip = subjId => h('span', { class: 'chip', style: '--c:var(--c-' + subjId + ')' }, SUBJ_BY_ID[subjId].name);
const pct = (c, n) => n ? Math.round(c / n * 100) + '%' : '–';

/* ---------- 問題カード ---------- */
const SRC = k => (k.startsWith('p:') ? '解き直し' : k.startsWith('r:') ? '復習' : k.startsWith('w:') ? '週次' : k.startsWith('x-') ? '先取り' : '日次');
function statusText(s) {
  if (s.st === 'wrong') return '→ 次の復習 ' + jshort(s.due) + '（3日後）';
  if (s.st === 'rec1') return '→ 念押し ' + jshort(s.due) + '（1週間後）。もう一度正解で定着';
  if (s.st === 'ok' && s.healed) return '→ 2連続正解で定着';
  return '';
}
function histChips(s) { return s.log.map(e => h('span', { class: 'hchip ' + (e.ok ? 'ok' : 'ng'), title: SRC(e.k) }, jshort(e.d) + ' ' + SRC(e.k) + ' ' + (e.ok ? '正' : '誤'))); }
function histLine(id) {
  const s = qState(id);
  if (s.log.length < 2 && s.st === 'ok') return null;
  return h('div', { class: 'hline' }, h('span', { class: 'hlabel' }, '履歴'), histChips(s), h('span', { class: 'hstat' }, statusText(s)));
}

function QCard(q, idx, get, set, meta, onChange) {
  const root = h('section', { class: 'qcard' });
  let fresh = false;
  function opt(val) {
    const ans = get(), done = ans !== undefined;
    const chosen = done && ans === val, correct = q.a === val;
    const cls = 'ox' + (chosen ? (correct ? ' is-right' : ' is-wrong') : '') + (done && !chosen && correct ? ' is-answer' : '');
    return h('button', {
      type: 'button', class: cls, disabled: done,
      'aria-label': val ? '○' : '×',
      onclick: () => { set(val); fresh = true; draw(); if (onChange) onChange(); }
    }, h('span', { class: 'glyph' }, val ? '○' : '×'));
  }
  function draw() {
    const ans = get(), done = ans !== undefined, ok = done && ans === q.a;
    root.replaceChildren(...[
      h('div', { class: 'qhead' }, h('span', { class: 'qno' }, '問' + (idx + 1)), meta,
        h('button', { type: 'button', class: 'flagbtn' + (isFlag(q.id) ? ' on' : ''), 'aria-pressed': isFlag(q.id) ? 'true' : 'false', 'aria-label': 'フラグ', onclick: () => { setFlag(q.id, !isFlag(q.id)); draw(); } }, '⚑')),
      h('p', { class: 'qtext' }, q.t),
      h('div', { class: 'btns', role: 'group', 'aria-label': '○か×で答える' }, opt(true), opt(false)),
      done ? h('div', { class: 'result ' + (ok ? 'ok' : 'ng') + (fresh ? ' pop' : ''), 'aria-live': 'polite' },
        h('div', { class: 'rbody' },
          h('p', { class: 'rhead' }, ok ? '正解' : '不正解'),
          h('p', { class: 'rexp' }, q.e))) : null,
      done ? histLine(q.id) : null
    ].filter(Boolean));
    fresh = false;
  }
  draw();
  return root;
}

/* ---------- ホーム ---------- */
function Home() {
  for (const k in RSESS) delete RSESS[k];
  const t = today(), tps = topicsFor(t), sc = dailyScore(t), wk = weekStart(t);
  const ws = weeklyScore(wk), avail = weekAvailable(wk), st = streak();

  const strip = h('div', { class: 'strip', role: 'list', 'aria-label': '今週の実施状況' });
  for (let i = 0; i < 7; i++) {
    const d = addDays(wk, i), inRange = d >= START && d <= t;
    let state = 'off';
    if (inRange) { const s = dailyScore(d); state = s.done ? 'done' : (s.n ? 'part' : (d === t ? 'todo' : 'miss')); }
    else if (d > t) state = 'future';
    const cell = h('div', { class: 'day ' + state + (d === t ? ' now' : ''), role: 'listitem' },
      h('span', { class: 'dw' }, WD[parse(d).getDay()]),
      h('span', { class: 'dn' }, String(parse(d).getDate())),
      h('span', { class: 'dm', 'aria-hidden': 'true' }, state === 'done' ? '✓' : state === 'part' ? '△' : state === 'miss' ? '–' : ''));
    strip.append(inRange ? link('#d-' + d, 'daylink', cell) : cell);
  }

  const todayCard = h('section', { class: 'hero' },
    h('div', { class: 'hero-top' }, h('span', { class: 'hero-date' }, '今日の出題（' + tps.length + '単元）')),
    h('ul', { class: 'todaylist' }, tps.map(tp => {
      const s1 = dailyScore(t, tp.subj);
      return h('li', null, link('#d-' + t + '-' + tp.subj, 'todayrow', chip(tp.subj), h('span', { class: 'tr-title' }, tp.title),
        h('span', { class: 'tr-prog' }, s1.done ? s1.c + '/' + s1.total : (s1.n ? s1.n + '/' + s1.total : '未'))));
    })),
    h('div', { class: 'hero-foot' },
      h('span', { class: 'prog' }, sc.done ? sc.c + ' / ' + sc.total + ' 正解' : sc.n + ' / ' + sc.total + ' 回答済み')));

  let weeklyCard;
  if (avail) {
    weeklyCard = h('section', { class: 'wcard' },
      h('div', { class: 'wtext' },
        h('h3', null, '今週の振り返りテスト'),
        h('p', null, ws.total + '問　' + (ws.done ? ws.c + ' / ' + ws.total + ' 正解' : ws.n + ' / ' + ws.total + ' 回答済み'))),
      link('#weekly', 'btn', ws.done ? '結果を見る' : (ws.n ? '続きを解く' : '解く')));
  } else {
    const w = wdOf(t), left = (6 - w + 7) % 7;
    weeklyCard = h('section', { class: 'wcard locked' },
      h('div', { class: 'wtext' }, h('h3', null, '今週の振り返りテスト'), h('p', null, '土曜日に開きます（あと' + left + '日）')),
      link('#weekly', 'btn ghost', '内容を見る'));
  }

  const rv = reviewState(t);
  let reviewCard;
  if (rv.ids.length) {
    reviewCard = h('section', { class: 'wcard review' },
      h('div', { class: 'wtext' }, h('h3', null, '復習'),
        h('p', null, rv.ids.length + '問　' + (rv.answered === rv.ids.length ? '今日の分は完了' : rv.answered + ' / ' + rv.ids.length + ' 回答済み'))),
      link('#review', 'btn', rv.answered === rv.ids.length ? '結果を見る' : (rv.answered ? '続きを解く' : '解く')));
  } else {
    reviewCard = h('section', { class: 'wcard locked' },
      h('div', { class: 'wtext' }, h('h3', null, '復習'),
        h('p', null, rv.later.length ? '次の復習は ' + jdate(rv.later[0].due) + '（' + rv.later.filter(x => x.due === rv.later[0].due).length + '問）' : '復習する問題はありません。')),
      link('#review', 'btn ghost', '内容を見る'));
  }

  const grid = h('div', { class: 'subjgrid' });
  SUBJECTS.forEach(s => {
    const k = subjectStats(s.id);
    grid.append(link('#s-' + s.id, 'subj', h('span', { class: 'bar', style: '--c:var(--c-' + s.id + ')' }),
      h('span', { class: 'sname' }, s.name),
      h('span', { class: 'smeta' }, '全問正解 ' + k.mastered + ' / ' + k.total + ' 単元（' + k.pct + '%）')));
  });

  return h('main', { class: 'page' },
    h('header', { class: 'top' },
      h('p', { class: 'eyebrow' }, '司法書士試験'),
      h('h1', null, '日課帳'),
      h('p', { class: 'date' }, jdate(t) + (st ? '　連続 ' + st + '日' : ''))),
    todayCard,
    reviewCard,
    h('section', null, h('h3', { class: 'sec' }, '今週'), strip),
    weeklyCard,
    h('section', null, h('h3', { class: 'sec' }, '科目別の出題履歴'), grid),
    Footer());
}

/* ---------- 日次テスト ---------- */
function Daily(date, subj, from) {
  const when = (date === today() ? '今日　' : '') + jdate(date);
  return TopicPage(topicFor(date, subj), date, from, when);
}
function DayIndex(date) {
  const sc = dailyScore(date);
  return h('main', { class: 'page' }, link('#home', 'back', '← トップ'),
    h('header', { class: 'thead' }, h('div', { class: 'meta-row' }, h('span', { class: 'when' }, (date === today() ? '今日　' : '') + jdate(date))), h('h1', { class: 'ttitle' }, 'この日の出題（' + topicsFor(date).length + '単元）')),
    h('ul', { class: 'hist' }, topicsFor(date).map(tp => {
      const s = dailyScore(date, tp.subj);
      const badge = s.done ? h('span', { class: 'badge ' + (s.c === s.total ? 'full' : 'bad') }, s.c + '/' + s.total) : (s.n ? h('span', { class: 'badge' }, s.n + '/' + s.total + ' 回答済み') : h('span', { class: 'badge none' }, '未回答'));
      return h('li', null, link('#d-' + date + '-' + tp.subj, 'rowlink', h('span', { class: 'rl-main' }, h('span', { class: 'rl-date' }, SUBJ_BY_ID[tp.subj].name), h('span', { class: 'rl-title' }, tp.title)), badge));
    })), Footer());
}
// 予定より先に解くページ（科目ページの「未出題」から開く）
function EarlyPage(tp) { return TopicPage(tp, 'x-' + tp.id, '#s-' + tp.subj, '未出題（先に解く）'); }

function TopicPage(tp, key, from, whenText, opts) {
  opts = opts || {};
  const attempt = !!opts.attempt, A = {};
  // ランダム出題・解き直しでは、正誤を入れ替えた別の言い回しがある問題を、半々で出す（記録は同じ問題として残る）
  const qv = tp.qs.map(q => (attempt && q.alt && Math.random() < 0.5) ? Object.assign({}, q, { t: q.alt.t, a: q.alt.a, e: q.alt.e }) : q);
  const scoreOf = () => {
    const ans = attempt ? A : (S.daily[key] || {}); let n = 0, c = 0;
    qv.forEach(q => { if (q.id in ans) { n++; if (ans[q.id] === q.a) c++; } });
    return { n, c, total: tp.qs.length, done: n === tp.qs.length };
  };
  const resultBox = h('div', { class: 'summary-box', 'aria-live': 'polite' });
  function refreshResult() {
    const sc = scoreOf();
    resultBox.replaceChildren();
    if (sc.done) {
      resultBox.className = 'summary-box';
      if (opts.onDone) opts.onDone();
    } else resultBox.className = 'summary-box';
    refreshNext();
  }
  const nextBox = h('div', { class: 'nextbox' });
  function nextTopic() {
    const issuedSet = new Set(datesUpTo(today()).flatMap(d => topicsFor(d).map(x => x.id)));
    const list = TOPICS.filter(x => x.subj === tp.subj);
    const i = list.findIndex(x => x.id === tp.id);
    return list.slice(i + 1).find(x => !issuedSet.has(x.id) && !earlyDone(x)) || null;
  }
  function refreshNext() {
    nextBox.replaceChildren();
    if (!scoreOf().done) return;
    if (opts.nextFn) {
      nextBox.append(h('button', { type: 'button', class: 'btn primary nextbtn bignext', onclick: opts.nextFn }, h('span', { class: 'nx-l' }, '次に進む'), h('span', { class: 'nx-t' }, 'ランダムで、まだ解いていない単元へ')));
      return;
    }
    nextBox.append(h('button', { type: 'button', class: 'btn retrybtn', onclick: restart }, 'もう一度解く'));
    const nt = nextTopic();
    if (nt) nextBox.append(link('#t-' + nt.id, 'btn nextbtn', h('span', { class: 'nx-l' }, '次に進む'), h('span', { class: 'nx-t' }, (nt.ch ? nt.ch + '　' : '') + nt.title)));
    else nextBox.append(h('p', { class: 'hint' }, 'この科目で先に解ける単元は、これで最後です。'));
  }
  function restart() {
    app.replaceChildren(TopicPage(tp, newAttemptKey(), from, whenText.replace(/（解き直し）$/, '') + '（解き直し）', { attempt: true }));
    window.scrollTo(0, 0);
  }
  const resetBtn = h('button', { type: 'button', class: 'linkbtn' }, '解答をリセット');
  let armed = false;
  resetBtn.addEventListener('click', () => {
    if (!armed) { armed = true; resetBtn.textContent = 'もう一度押すとリセット'; return; }
    const ids = new Set(tp.qs.map(q => q.id));
    if (S.daily[key]) { ids.forEach(id => { delete S.daily[key][id]; }); if (!Object.keys(S.daily[key]).length) delete S.daily[key]; }
    for (const id of ids) if (S.log[id]) { S.log[id] = S.log[id].filter(e => e.k !== key); if (!S.log[id].length) delete S.log[id]; }
    save(); route();
  });
  const qs = qv.map((q, i) => QCard(q, i,
    () => (attempt ? A : (S.daily[key] || {}))[q.id],
    v => { if (attempt) A[q.id] = v; else (S.daily[key] = S.daily[key] || {})[q.id] = v; addLog(q.id, v, key, q.a); save(); },
    null, refreshResult));
  refreshResult();
  const backHref = from || '#home';
  return h('main', { class: 'page' },
    link(backHref, 'back', '← ' + (from && from.startsWith('#s-') ? SUBJ_BY_ID[tp.subj].name + 'の一覧' : from && from.startsWith('#d-') ? 'この日の出題' : 'トップ')),
    h('header', { class: 'thead' },
      h('div', { class: 'meta-row' }, chip(tp.subj), tp.ch ? h('span', { class: 'when' }, tp.ch) : null, h('span', { class: 'when' }, whenText)),
      h('h1', { class: 'ttitle' }, tp.title)),
    h('section', { class: 'notes' },
      h('h3', { class: 'sec' }, '要点'),
      h('ul', null, tp.summary.map(s => h('li', null, s)))),
    h('h3', { class: 'sec' }, '確認テスト'),
    h('p', { class: 'hint' }, '正しければ○、誤りなら×を押すと、すぐに正誤と解説が出ます。'),
    h('div', { class: 'qlist' }, qs),
    resultBox,
    nextBox,
    h('div', { class: 'nav-row' }, link('#s-' + tp.subj, opts.nextFn ? 'btn ghost' : 'btn', SUBJ_BY_ID[tp.subj].name + 'の一覧へ')),
    attempt ? null : h('div', { class: 'center' }, resetBtn),
    Footer());
}

/* ---------- ランダム出題 ---------- */
function randomPage(subjId, ci) {
  const cats = catList(subjId), c = cats[ci];
  if (!c) return Home();
  const rkey = subjId + '|' + c, st = RSESS[rkey] = RSESS[rkey] || { done: new Set(), cur: null, key: null };
  const label = CHL[c] || c;
  const pool = TOPICS.filter(t => t.subj === subjId && chOf(t) === c && !st.done.has(t.id) && (t.id === st.cur || randEligible(t)));
  if (!st.cur || !pool.some(t => t.id === st.cur)) {
    if (!pool.length) {
      return h('main', { class: 'page' }, link('#s-' + subjId, 'back', '← ' + SUBJ_BY_ID[subjId].name + 'の一覧'),
        h('header', { class: 'thead' }, h('div', { class: 'meta-row' }, chip(subjId), h('span', { class: 'when' }, label + '　ランダム')), h('h1', { class: 'ttitle' }, '出題できる単元がありません')),
        h('p', { class: 'hint' }, '「' + label + '」では、ランダムで ' + st.done.size + ' 単元を解きました。当日に解いた問題と、4回連続で正解した問題（フラグ付きを除く）は、ランダム出題に出ません。'),
        h('div', { class: 'nav-row' }, link('#s-' + subjId, 'btn', SUBJ_BY_ID[subjId].name + 'の一覧へ')), Footer());
    }
    st.cur = pool[Math.floor(Math.random() * pool.length)].id; st.key = newAttemptKey();
  }
  const tp = TOPIC_BY_ID[st.cur];
  return TopicPage(tp, st.key, '#s-' + subjId, label + '　ランダム（未解答 ' + pool.length + ' 単元）', {
    attempt: true,
    onDone: () => { st.done.add(tp.id); },
    nextFn: () => { st.done.add(tp.id); st.cur = null; st.key = null; app.replaceChildren(randomPage(subjId, ci)); window.scrollTo(0, 0); }
  });
}

/* ---------- 週次テスト ---------- */
function Weekly(wk) {
  const t = today();
  const isCurrent = wk === weekStart(t);
  const dates = weekDates(wk), end = addDays(wk, 6);
  const range = jshort(wk) + '（月）〜 ' + jshort(end) + '（日）';
  const avail = weekAvailable(wk);

  const pastWeeks = [];
  for (let w = weekStart(t); w >= weekStart(START); w = addDays(w, -7)) pastWeeks.push(w);
  const pastList = h('ul', { class: 'weeklist' }, pastWeeks.map(w => {
    const sc = weeklyScore(w), cur = w === weekStart(t);
    const label = jshort(w) + ' 〜 ' + jshort(addDays(w, 6)) + (cur ? '（今週）' : '');
    const stat = !weekAvailable(w) ? '土曜に開きます' : (sc.done ? sc.c + ' / ' + sc.total : (sc.n ? sc.n + ' / ' + sc.total + ' 回答済み' : '未実施'));
    return h('li', null, link('#w-' + w, 'rowlink' + (w === wk ? ' cur' : ''), h('span', null, label), h('span', { class: 'badge' }, stat)));
  }));

  const back = link('#home', 'back', '← トップ');
  const head = h('header', { class: 'thead' },
    h('div', { class: 'meta-row' }, h('span', { class: 'when' }, range)),
    h('h1', { class: 'ttitle' }, '週の振り返りテスト'));

  if (!avail) {
    const left = (6 - wdOf(t) + 7) % 7;
    return h('main', { class: 'page' }, back, head,
      h('section', { class: 'notes lockedbox' },
        h('p', null, '今週の振り返りテストは、土曜日に開きます（あと' + left + '日）。'),
        h('p', null, '開くと、この週に出題したトピックから最大' + PER_WEEK_TEST + '問が出ます。')),
      h('h3', { class: 'sec' }, '週ごとの記録'), pastList, Footer());
  }

  const set = weeklySet(wk);
  const resultBox = h('div', { class: 'summary-box', 'aria-live': 'polite' });
  function refreshResult() {
    const sc = weeklyScore(wk);
    resultBox.replaceChildren();
    if (sc.done) {
      resultBox.className = 'summary-box show';
      const byS = {};
      set.forEach(id => { const q = QMAP[id], s = TOPIC_BY_ID[q.topic].subj; (byS[s] = byS[s] || { n: 0, c: 0 }).n++; if (good(id, (S.weekly[wk] || {})[id])) byS[s].c++; });
      resultBox.append(
        h('p', { class: 'big' }, sc.c + ' / ' + sc.total),
        h('p', null, SUBJECTS.filter(s => byS[s.id]).map(s => s.name + ' ' + byS[s.id].c + '/' + byS[s.id].n).join('　')));
    } else resultBox.className = 'summary-box';
  }
  const qs = set.map((id, i) => {
    const q = QMAP[id], tp = TOPIC_BY_ID[q.topic];
    return QCard(q, i,
      () => (S.weekly[wk] || {})[id],
      v => { S.sets[wk] = set; (S.weekly[wk] = S.weekly[wk] || {})[id] = v; addLog(id, v, 'w:' + wk); save(); },
      h('span', { class: 'qmeta' }, chip(tp.subj), h('span', { class: 'qtopic' }, tp.title)),
      refreshResult);
  });
  refreshResult();

  const resetBtn = h('button', { type: 'button', class: 'linkbtn' }, '解答をリセット');
  let armed = false;
  resetBtn.addEventListener('click', () => {
    if (!armed) { armed = true; resetBtn.textContent = 'もう一度押すとリセット'; return; }
    delete S.weekly[wk]; dropLog('w:' + wk); save(); route();
  });

  return h('main', { class: 'page' }, back, head,
    h('p', { class: 'hint' }, 'この週に出題された ' + dates.length + ' トピックから ' + set.length + ' 問。' + (isCurrent && dates.length < 7 && t < end ? '日曜にもう1トピック増えますが、出題内容は最初に解いた時点で固定されます。' : '')),
    set.length ? h('div', { class: 'qlist' }, qs) : h('p', { class: 'hint' }, 'この週はまだ出題がありません。'),
    resultBox,
    set.length ? h('div', { class: 'center' }, resetBtn) : null,
    h('h3', { class: 'sec' }, '週ごとの記録'), pastList, Footer());
}

/* ---------- 科目ページ ---------- */
const TABSEL = {};
const CHL = { '総則': 'A 総則', '物権': 'B 物権', '担保物権': 'C 担保物権', '債権総論': 'D 債権総論', '契約総論': 'E 契約総論', '契約各論': 'F 契約各論', '法定債権': 'G 法定債権', '親族': 'H 親族', '相続': 'I 相続', '不動産登記制度': 'A 不動産登記制度', '所有権に関する登記': 'B 所有権に関する登記', '担保権に関する登記': 'C 担保権に関する登記', '用益権に関する登記': 'D 用益権に関する登記', '仮登記': 'E 仮登記', 'その他の登記': 'F その他の登記', 'その他の手続': 'G その他の手続', '改正不登法': 'H 改正不登法',
  '株式及び新株予約権': '商A 株式・新株予約権', '株式会社の機関': '商B 機関', '計算・定款変更': '商C 計算・定款', '株式会社の設立': '商D 設立', '解散・清算・社債': '商E 解散・清算・社債', '組織再編等': '商F 組織再編', '持分会社': '商G 持分会社', '商法総則・商行為': '商H 商法総則・商行為',
  '登:商業登記総論': '登A 総論', '登:株式及び新株予約権に関する登記': '登B 株式・新株予約権', '登:役員等に関する登記': '登C 役員等', '登:資本金・定款変更等に関する登記': '登D 資本金・定款変更', '登:設立に関する登記': '登E 設立', '登:解散清算継続に関する登記': '登F 解散・清算・継続', '登:組織再編に関する登記': '登G 組織再編', '登:本店支店支配人に関する登記': '登H 本店・支店・支配人', '登:その他の登記': '登I その他' };
const chOf = t => t.ch || 'その他';
const chIdx = c => Object.keys(CHL).indexOf(c);
const chCmp = (x, y) => chIdx(x) - chIdx(y);
const RSESS = {};
const newAttemptKey = () => 'p:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function catList(subjId) { const cs = []; TOPICS.forEach(t => { if (t.subj === subjId && !cs.includes(chOf(t))) cs.push(chOf(t)); }); return cs.sort(chCmp); }
function Subject(id) {
  const s = SUBJ_BY_ID[id];
  const k = subjectStats(id);
  const issuedOn = {}; datesUpTo(today()).forEach(d => { const t = topicFor(d, id); if (t && !issuedOn[t.id]) issuedOn[t.id] = d; });
  const upcoming = TOPICS.filter(t => t.subj === id);
  const nextDate = t => { for (let d = addDays(today(), 1), i = 0; i < 400; i++, d = addDays(d, 1)) if (topicsFor(d).some(x => x.id === t.id)) return d; return null; };
  const rowFor = t => {
    let n = 0, c = 0;
    t.qs.forEach(q => { const lg = S.log[q.id]; if (lg && lg.length) { n++; if (lg[lg.length - 1].ok) c++; } });
    const badge = n === t.qs.length ? h('span', { class: 'badge ' + (c === n ? 'full' : 'bad') }, c + '/' + n)
      : (n ? h('span', { class: 'badge' }, n + '/' + t.qs.length + ' 回答済み') : h('span', { class: 'badge none' }, '未解答'));
    const d = issuedOn[t.id], nd = d ? null : nextDate(t);
    const sub = d ? '出題済み ' + jdate(d) : (nd ? '出題予定 ' + jdate(nd) : (earlyDone(t) ? '先に解答済み' : ''));
    return h('li', null, link(d ? '#d-' + d + '-from-' + id : '#t-' + t.id, 'rowlink', h('span', { class: 'rl-main' }, sub ? h('span', { class: 'rl-date' }, sub) : null, h('span', { class: 'rl-title' }, t.title)), badge));
  };
  const chs = []; upcoming.forEach(t => { if (!chs.includes(chOf(t))) chs.push(chOf(t)); }); chs.sort(chCmp);
  const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': '単元' }), upBox = h('div'), randBox = h('div', { class: 'randbox' });
  function drawUp() {
    const sel = chs.includes(TABSEL[id]) ? TABSEL[id] : chs[0];
    tabs.replaceChildren(...chs.map(c => h('button', {
      type: 'button', role: 'tab', class: 'tab' + (c === sel ? ' on' : ''), 'aria-selected': c === sel ? 'true' : 'false',
      onclick: () => { TABSEL[id] = c; drawUp(); }
    }, CHL[c] || c, h('span', { class: 'tn' }, String(upcoming.filter(t => chOf(t) === c).length)))));
    const ci = catList(id).indexOf(sel), tot = TOPICS.filter(t => t.subj === id && chOf(t) === sel).length;
    randBox.replaceChildren(h('a', { href: '#rand-' + id + '-' + ci, class: 'randbtn', onclick: () => { delete RSESS[id + '|' + sel]; } },
      h('span', { class: 'rb-l' }, '🎲 ランダム出題'), h('span', { class: 'rb-n' }, (chs.length > 1 ? (CHL[sel] || sel) + '　' : '') + '全' + tot + '単元からランダムに出題')));
    upBox.replaceChildren(h('ul', { class: 'hist' }, upcoming.filter(t => chOf(t) === sel).map(rowFor)));
  }
  (function () {
    let down = false, sx = 0, sl = 0, moved = false;
    tabs.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') return; down = true; moved = false; sx = e.clientX; sl = tabs.scrollLeft; });
    window.addEventListener('pointermove', e => { if (!down) return; const dx = e.clientX - sx; if (Math.abs(dx) > 4) moved = true; if (moved) { tabs.scrollLeft = sl - dx; tabs.classList.add('drag'); } });
    window.addEventListener('pointerup', () => { down = false; setTimeout(() => tabs.classList.remove('drag'), 0); });
    tabs.addEventListener('click', e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
    tabs.addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { tabs.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  })();
  if (upcoming.length) drawUp();
  setTimeout(() => { const on = tabs.querySelector('.tab.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'center' }); }, 0);
  const upList = upcoming.length ? h('div', null, chs.length > 1 ? tabs : null, randBox, upBox) : h('p', { class: 'hint' }, '単元がありません。');
  return h('main', { class: 'page' },
    link('#home', 'back', '← トップ'),
    h('header', { class: 'thead subj-head', style: '--c:var(--c-' + id + ')' },
      h('h1', { class: 'ttitle' }, s.name),
      h('div', { class: 'stats' },
        h('div', null, h('b', null, String(k.total)), h('span', null, '単元')),
        h('div', null, h('b', null, String(k.mastered)), h('span', null, '全問正解')),
        h('div', null, h('b', null, k.pct + '%'), h('span', null, '全問正解の割合')))),
    link('#f-' + id, 'btn flaglink', '⚑　フラグ付きの問題（' + TOPICS.filter(t => t.subj === id).reduce((n, t) => n + t.qs.filter(q => isFlag(q.id)).length, 0) + '）'),
    h('h3', { class: 'sec' }, '単元一覧（' + upcoming.length + '）'),
    h('p', { class: 'hint' }, 'どの単元も、いつでも何度でも解けます。正誤の履歴は、解いたあとに表示されます。'),
    upList, Footer());
}

/* ---------- フラグ付きの問題 ---------- */
function FlagPage(subjId) {
  const s = SUBJ_BY_ID[subjId];
  const items = [];
  TOPICS.filter(t => t.subj === subjId).forEach(t => t.qs.forEach((q, i) => { if (isFlag(q.id)) items.push({ t, q, i }); }));
  const cards = items.map(({ t, q, i }) => {
    const box = h('section', { class: 'qcard' });
    const draw = () => box.replaceChildren(
      h('div', { class: 'qhead' }, link('#t-' + t.id, 'flagtopic', (t.ch ? (CHL[t.ch] || t.ch) + '　' : '') + t.title),
        h('button', { type: 'button', class: 'flagbtn' + (isFlag(q.id) ? ' on' : ''), 'aria-pressed': isFlag(q.id) ? 'true' : 'false', 'aria-label': 'フラグ', onclick: () => { setFlag(q.id, !isFlag(q.id)); draw(); } }, '⚑')),
      h('p', { class: 'qtext' }, q.t),
      h('div', { class: 'result ' + (q.a ? 'ok' : 'ng') },
        h('div', { class: 'rbody' }, h('p', { class: 'rhead' }, '答え　' + (q.a ? '○' : '×')), h('p', { class: 'rexp' }, q.e))),
      histLine(q.id));
    draw();
    return box;
  });
  return h('main', { class: 'page' }, link('#s-' + subjId, 'back', '← ' + s.name + 'の一覧'),
    h('header', { class: 'thead' }, h('div', { class: 'meta-row' }, chip(subjId)), h('h1', { class: 'ttitle' }, 'フラグ付きの問題（' + items.length + '）')),
    items.length ? h('p', { class: 'hint' }, '旗を押すと、フラグを外せます（外してもこのページを離れるまでは表示されたままです）。単元名を押すと、その単元を解けます。')
      : h('p', { class: 'hint' }, 'フラグを付けた問題は、まだありません。問題の右上の旗を押すと、ここに集まります。'),
    h('div', { class: 'qlist' }, cards), Footer());
}

/* ---------- 復習ページ ---------- */
function Review() {
  const t = today(), rv = reviewState(t);
  const ans = () => (S.rv[t] = S.rv[t] || {});
  const resultBox = h('div', { class: 'summary-box', 'aria-live': 'polite' });
  function refresh() {
    const n = rv.ids.filter(id => id in (S.rv[t] || {})).length;
    resultBox.replaceChildren();
    if (rv.ids.length && n === rv.ids.length) {
      const c = rv.ids.filter(id => (S.rv[t] || {})[id] === QMAP[id].a).length;
      resultBox.className = 'summary-box show';
      resultBox.append(h('p', { class: 'big' }, c + ' / ' + rv.ids.length),
        h('p', null, c === rv.ids.length ? '復習した問題はすべて正解でした。' : '間違えた問題は、3日後にまた出ます。'));
    } else resultBox.className = 'summary-box';
  }
  const label = { wrong: '誤答の再出題', rec1: '正解後の念押し' };
  const qs = rv.ids.map((id, i) => {
    const q = QMAP[id], tp = TOPIC_BY_ID[q.topic], st = qState(id);
    const fresh = !(id in (S.rv[t] || {}));
    return QCard(q, i, () => (S.rv[t] || {})[id], v => { ans()[id] = v; addLog(id, v, 'r:' + t); save(); },
      h('span', { class: 'qmeta' }, chip(tp.subj), h('span', { class: 'qtopic' }, tp.title), fresh && label[st.st] ? h('span', { class: 'badge' }, label[st.st]) : null),
      refresh);
  });
  refresh();

  const later = rv.later.length
    ? h('ul', { class: 'hist' }, rv.later.map(x => {
      const q = QMAP[x.id], tp = TOPIC_BY_ID[q.topic];
      return h('li', null, h('div', { class: 'rowlink static' },
        h('span', { class: 'rl-main' }, h('span', { class: 'rl-date' }, jdate(x.due) + '　' + label[x.st]), h('span', { class: 'rl-title' }, q.t.length > 44 ? q.t.slice(0, 44) + '…' : q.t)),
        h('span', { class: 'badge' }, tp.title.length > 10 ? tp.title.slice(0, 10) + '…' : tp.title)));
    }))
    : h('p', { class: 'hint' }, '予定されている復習はありません。');

  const missed = Object.keys(S.log).filter(id => QMAP[id] && S.log[id].some(e => !e.ok))
    .sort((a, b) => { const la = qState(a).log, lb = qState(b).log; return (lb[lb.length - 1].d < la[la.length - 1].d ? -1 : 1); });
  const healedN = missed.filter(id => qState(id).st === 'ok').length;
  const hist = missed.length
    ? h('div', { class: 'hdets' }, missed.map(id => {
      const q = QMAP[id], tp = TOPIC_BY_ID[q.topic], s = qState(id);
      const tag = s.st === 'ok' ? '定着' : (s.st === 'rec1' ? '念押し' : '復習中');
      return h('details', { class: 'hdet' },
        h('summary', null, h('span', { class: 'badge ' + (s.st === 'ok' ? 'full' : '') }, tag), h('span', { class: 'hsum' }, q.t)),
        h('div', { class: 'hbody' },
          h('p', { class: 'qtopic' }, SUBJ_BY_ID[tp.subj].name + '　' + tp.title),
          h('p', { class: 'hfull' }, q.t),
          h('div', { class: 'hline' }, h('span', { class: 'hlabel' }, '履歴'), histChips(s), h('span', { class: 'hstat' }, statusText(s)))));
    }))
    : h('p', { class: 'hint' }, 'まだ間違えた問題はありません。');

  return h('main', { class: 'page' },
    link('#home', 'back', '← トップ'),
    h('header', { class: 'thead' },
      h('div', { class: 'meta-row' }, h('span', { class: 'when' }, '今日　' + jdate(t))),
      h('h1', { class: 'ttitle' }, '復習')),
    h('section', { class: 'notes' },
      h('ul', null,
        h('li', null, '間違えた問題は、3日後に出ます。また間違えたら、さらに3日後。'),
        h('li', null, '間違えたあとに正解した問題は、1週間後にもう一度出ます。'),
        h('li', null, 'そこで2連続正解になれば「定着」です。最初から正解した問題と同じ扱いで、成績にも正解として数えます。'),
        h('li', null, '日次・週次・先取りのどのテストで間違えた問題も、対象になります。'))),
    h('h3', { class: 'sec' }, '今日の復習（' + rv.ids.length + '問）'),
    rv.ids.length ? h('div', { class: 'qlist' }, qs) : h('p', { class: 'hint' }, '今日の復習はありません。'),
    resultBox,
    h('h3', { class: 'sec' }, '復習の予定（' + rv.later.length + '問）'), later,
    h('h3', { class: 'sec' }, '間違えた問題の履歴（' + missed.length + '問・定着 ' + healedN + '問）'),
    h('p', { class: 'hint' }, 'タップすると、正誤の履歴が見られます。'), hist,
    Footer());
}

let BKMSG = '';
function Footer() {
  const ta = h('textarea', { class: 'bk-ta', rows: '4', placeholder: 'ここに、書き出した記録を貼り付けて「読み込む」を押します。', 'aria-label': '記録のテキスト' });
  const msg = h('p', { class: 'hint bk-msg', 'aria-live': 'polite' }, BKMSG); BKMSG = '';
  const say = t => { msg.textContent = t; };
  const stamp = () => { const d = new Date(); return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0'); };
  const dump = () => JSON.stringify({ app: 'shihou-nikka', v: 1, state: S });
  const bExport = h('button', { type: 'button', class: 'btn ghost small' }, '記録を書き出す');
  bExport.addEventListener('click', () => {
    const txt = dump(); ta.value = txt;
    try {
      const url = URL.createObjectURL(new Blob([txt], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = 'shihou-nikka-' + stamp() + '.json';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { /* 下のテキストからコピーできます */ }
    try { if (navigator.clipboard) navigator.clipboard.writeText(txt).catch(() => {}); } catch (e) { /* 無視 */ }
    say('書き出しました。ファイルとして保存されない場合は、下の枠の文字をすべてコピーしてください。');
  });
  const bImport = h('button', { type: 'button', class: 'btn ghost small' }, '読み込む');
  function doImport(txt) {
    try {
      const o = JSON.parse(txt);
      const st = o && o.app === 'shihou-nikka' ? o.state : null;
      if (!st || typeof st !== 'object') throw new Error('形式が違います');
      mergeInto(S, st); save(); BKMSG = '読み込みました。いまの記録に、重ねて統合しています。'; route();
    } catch (e) { say('読み込めませんでした。書き出した記録を、そのまま貼り付けてください。'); }
  }
  bImport.addEventListener('click', () => doImport(ta.value.trim()));
  const file = h('input', { type: 'file', accept: '.json,application/json', class: 'bk-file', 'aria-label': 'ファイルから読み込む' });
  file.addEventListener('change', () => {
    const f = file.files && file.files[0]; if (!f) return;
    const r = new FileReader(); r.onload = () => doImport(String(r.result || '')); r.readAsText(f);
  });
  return h('footer', { class: 'foot' },
    h('p', null, '数値・条文は学習用の要約です。試験前には、六法とテキストで確認してください。'),
    h('details', { class: 'bk' },
      h('summary', null, '記録のバックアップ'),
      h('p', { class: 'hint' }, '記録は、この端末のブラウザの中にだけ保存されています。機種変更や、ブラウザのデータ削除の前に、書き出しておくと安心です。'),
      h('div', { class: 'bk-row' }, bExport, bImport),
      h('label', { class: 'bk-lbl' }, 'ファイルから読み込む', file),
      ta, msg));
}

/* ---------- ルーター ---------- */
const app = document.getElementById('app');
function route() {
  const hash = location.hash.replace(/^#/, '');
  const t = today();
  let m, view;
  if (hash === 'review') view = Review();
  else if (hash === 'weekly') view = Weekly(weekStart(t));
  else if ((m = hash.match(/^w-(\d{4}-\d{2}-\d{2})$/)) && isDate(m[1]) && m[1] >= weekStart(START) && m[1] <= weekStart(t)) view = Weekly(m[1]);
  else if ((m = hash.match(/^rand-([a-z]+)-(\d+)$/)) && SUBJ_BY_ID[m[1]]) view = randomPage(m[1], Number(m[2]));
  else if ((m = hash.match(/^f-([a-z]+)$/)) && SUBJ_BY_ID[m[1]]) view = FlagPage(m[1]);
  else if ((m = hash.match(/^s-([a-z]+)$/)) && SUBJ_BY_ID[m[1]]) view = Subject(m[1]);
  else if ((m = hash.match(/^t-([a-z0-9-]+)$/)) && TOPIC_BY_ID[m[1]]) view = EarlyPage(TOPIC_BY_ID[m[1]]);
  else if ((m = hash.match(/^d-(\d{4}-\d{2}-\d{2})(?:-(from-)?([a-z]+))?$/)) && m[1] >= START && m[1] <= t) view = m[3] && SUBJ_BY_ID[m[3]] && topicFor(m[1], m[3]) ? Daily(m[1], m[3], m[2] ? '#s-' + m[3] : '#d-' + m[1]) : DayIndex(m[1]);
  else view = Home();
  app.replaceChildren(view);
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
loadLocal();
route();
initRemote();
