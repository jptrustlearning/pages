/* lib/jpt-freeze-v3.js — ล็อกรายชื่อหุ้น/สัญญาณของล็อตที่ออกโพยไปแล้ว · หลายชุด + ตระกูล Sniper (11 ธ.ค. 2026)
 *
 * ต่อจาก v1 (A193 · ชุดเดียว · ทุกตัวห่อ) และ v2 (หลายชุด · wrapRank อย่างเดียว) — ห้ามแก้ v1/v2 ทับ
 * ที่มา: ซ่อม SanDisk (SNDK) แตกพาร์ 8:1 วันที่ 20 พ.ย. 2026 (ราคาก่อนวันนั้น ÷ 8 · volume × 8)
 *        → ถ้าไม่ล็อก รายชื่อล็อตเก่าเปลี่ยน (เช่น ④ ล็อต 1 ธ.ค. 2025 F → SNDK) · จูนเลือกแก้ตามคู่มือแล้วล็อก (11 ธ.ค. 2026)
 *
 * ชุดทั้งหมด (เรียงตามวัน upto):
 *   20260831  upto 2026-08-31  ./freeze/*_freeze_20260831.csv  (ไฟล์เดิมของ v1 · 3 ไฟล์)
 *   20261030  upto 2026-10-30  ./freeze/input_sp500_daily_freeze_20261030.csv  (ไฟล์เดิมของ v2 · KVUE)
 *   20261210  upto 2026-12-10  ./freeze/input_sp500_daily_freeze_20261210.csv  (ค่า ณ sp500 `632632a` ก่อนแก้ SNDK · 445 แถว)
 * หน้าเลือกชุดเองด้วย data-sets บนแท็ก <script> (ไม่ใส่ = ทุกชุด) — ให้หน้าที่ย้ายจาก v1 ใช้ชุดเดิมของมัน + ชุดใหม่
 * ผลต่อหน้าไม่เปลี่ยน:  <script src="./lib/jpt-freeze-v3.js?v=1" data-sets="20260831,20261210"></script>
 *
 * กติกา (เหมือน v2): วัน d ใช้ทุกชุดที่ upto ≥ d · แถวเดียวกันมีหลายชุด = ชุดเก่ากว่าชนะ
 *   ระดับ L ของวัน d = ชุดแรก (เก่าสุด) ที่ครอบ d · มุมมองระดับ L = ข้อมูลจริง + แถวของชุด ≥ L
 * "เลือกหุ้นด้วยข้อมูลเดิม · คิดกำไรขาดทุนด้วยข้อมูลจริง" — ราคาซื้อขาย มูลค่าพอร์ต กราฟ DD = ข้อมูลจริงเสมอ
 * ตัวห่อ 3 แบบ (API เดียวกับ v1):
 *   wrapRank(fn, getState)        ตระกูล rank · argument แรก = index วันจัดอันดับใน state.sortedDates
 *   wrapSeriesRank(fn)            ตระกูล Sniper · (S, t, ...) · t = index ใน S.dates
 *   wrapSeriesBuild(fn, getState) ตระกูล Sniper · สัญญาณ/อาร์เรย์รายวันของวัน d เอาจากมุมมองระดับของ d · หลังชุดสุดท้าย = ข้อมูลจริง
 * โหลดไฟล์ล็อกไม่ได้ = throw "/freeze/ ..." (ไม่เงียบ)
 * ⚠️ ห้ามแก้ไฟล์นี้ทับ — เพิ่มชุดใหม่ = ทำ v4
 */
(function () {
  'use strict';
  if (window.jptFreeze && window.jptFreeze.version === 3) return;

  var ALL = [
    { upto: '2026-08-31', tag: '20260831', files: {
        'input_sp500_daily.csv': './freeze/input_sp500_daily_freeze_20260831.csv',
        'input_sp500_daily_since2001.csv': './freeze/input_sp500_daily_since2001_freeze_20260831.csv',
        'input_sp500_daily_since1996.csv': './freeze/input_sp500_daily_since1996_freeze_20260831.csv' } },
    { upto: '2026-10-30', tag: '20261030', files: {
        'input_sp500_daily.csv': './freeze/input_sp500_daily_freeze_20261030.csv' } },
    { upto: '2026-12-10', tag: '20261210', files: {
        'input_sp500_daily.csv': './freeze/input_sp500_daily_freeze_20261210.csv' } }
  ];

  // ชุดที่หน้านี้ใช้ (data-sets="tag,tag") · ไม่ระบุ = ทุกชุด · tag ที่ไม่รู้จัก = error ตอน load (ไม่เงียบ)
  var want = null, badTags = [];
  try {
    var cs = document.currentScript;
    var ds = cs && cs.getAttribute('data-sets');
    if (ds) want = ds.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  } catch (e) { /* ไม่มี document = ใช้ทุกชุด */ }
  var SETS = ALL.filter(function (s) { return !want || want.indexOf(s.tag) >= 0; });
  if (want) want.forEach(function (t) { if (!ALL.some(function (s) { return s.tag === t; })) badTags.push(t); });
  var UPTO = SETS.length ? SETS[SETS.length - 1].upto : '';

  var over = SETS.map(function () { return null; });         // ชุด k: { date: { ticker: {o,h,l,c,v} } }
  var overTickers = SETS.map(function () { return {}; });    // ชุด k: ticker → 1
  var loaded = {};
  var info = { rows: 0, files: [], sets: SETS.map(function (s) { return { tag: s.tag, upto: s.upto, rows: 0 }; }) };

  function baseName(u) { return String(u || '').split('?')[0].split('/').pop(); }

  async function fetchText(path, tag) {
    var lastErr;
    for (var attempt = 0; attempt < 3; attempt++) {
      try {
        var r = await fetch(path + '?v=' + tag, attempt ? { cache: 'reload' } : undefined);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        var t = await r.text();
        if (!/^﻿?\s*Ticker,Date,/i.test(t.slice(0, 100))) throw new Error('ไม่ใช่ไฟล์ล็อก (อาจเป็นหน้า HTML)');
        return t;
      } catch (e) {
        lastErr = e;
        await new Promise(function (res) { setTimeout(res, 800 * (attempt + 1)); });
      }
    }
    throw lastErr;
  }

  function parseInto(k, t) {
    var lines = t.split('\n'), n = 0, upto = SETS[k].upto;
    if (!over[k]) over[k] = {};
    for (var i = 1; i < lines.length; i++) {
      var row = lines[i].split(',');
      if (row.length < 7) continue;
      var tk = row[0].trim(), d = row[1].trim();
      if (d > upto) continue;
      if (!over[k][d]) over[k][d] = {};
      over[k][d][tk] = { o: parseFloat(row[2]), h: parseFloat(row[3]), l: parseFloat(row[4]), c: parseFloat(row[5]), v: parseFloat(row[6]) };
      overTickers[k][tk] = 1; n++;
    }
    return n;
  }

  async function load(dataUrls) {
    if (badTags.length) throw new Error('/freeze/ ไม่รู้จักชุดล็อก ' + badTags.join(','));
    var jobs = [];
    (dataUrls || []).forEach(function (u) {
      var b = baseName(u);
      SETS.forEach(function (s, k) {
        var p = s.files[b];
        if (p && !loaded[p] && !jobs.some(function (j) { return j.path === p; })) jobs.push({ k: k, path: p, tag: s.tag });
      });
    });
    if (!jobs.length) return info;
    var texts;
    try {
      texts = await Promise.all(jobs.map(function (j) { return fetchText(j.path, j.tag); }));
    } catch (e) {
      throw new Error('/freeze/ โหลดไฟล์ล็อกรายชื่อไม่สำเร็จ · ' + ((e && e.message) || e));
    }
    texts.forEach(function (t, i) {
      var j = jobs[i], n = parseInto(j.k, t);
      info.rows += n; info.sets[j.k].rows += n; loaded[j.path] = true; info.files.push(j.path);
    });
    viewCache = {}; prefixCache = {};
    return info;
  }

  function anyLoaded() { for (var k = 0; k < SETS.length; k++) if (over[k]) return true; return false; }
  // ชุดแรก (เก่าสุด) ที่ครอบวัน d · -1 = ไม่ล็อก
  function levelOf(d) {
    if (!d) return -1;
    for (var k = 0; k < SETS.length; k++) if (over[k] && d <= SETS[k].upto) return k;
    return -1;
  }
  function active(dateStr) { return levelOf(dateStr) >= 0; }

  // ---- มุมมองระดับ L (ตระกูล rank: state.marketData = { date: { ticker: {o,h,l,c,v} } }) ----
  var viewCache = {};
  var prefixCache = {};

  function makeView(M, L) {
    var merged = new Map();
    return new Proxy(M, {
      get: function (target, key) {
        var real = target[key];
        if (typeof key !== 'string' || !real) return real;
        var hit = false;
        for (var k = L; k < SETS.length; k++) if (over[k] && over[k][key]) { hit = true; break; }
        if (!hit) return real;
        var m = merged.get(key);
        if (!m) {
          m = Object.assign({}, real);
          for (var k2 = SETS.length - 1; k2 >= L; k2--) {     // ใหม่ → เก่า · ชุดเก่ากว่าเขียนทีหลังจึงชนะ
            var o = over[k2] && over[k2][key];
            if (!o) continue;
            for (var tk in o) if (real[tk]) m[tk] = Object.assign({}, real[tk], o[tk]);
          }
          merged.set(key, m);
        }
        return m;
      }
    });
  }
  function viewOf(M, L) {
    var c = viewCache[L];
    if (!c || c.src !== M) { c = viewCache[L] = { src: M, view: makeView(M, L) }; }
    return c.view;
  }
  function frozenPrefix(P, M, dates, L) {
    var c = prefixCache[L];
    if (c && c.src === P && c.md === M && c.dates === dates) return c.prefix;
    var V = viewOf(M, L), out = Object.assign({}, P), tks = {};
    for (var k = L; k < SETS.length; k++) for (var t in overTickers[k]) tks[t] = 1;
    Object.keys(tks).forEach(function (t) {
      if (!P[t]) return;
      var N = dates.length, cum = new Float64Array(N), total = 0;
      for (var i = 0; i < N; i++) { var dd = V[dates[i]]; if (dd && dd[t]) total += dd[t].v; cum[i] = total; }
      out[t] = cum;
    });
    prefixCache[L] = { src: P, md: M, dates: dates, prefix: out };
    return out;
  }

  function withView(state, L, fn) {
    if (typeof L === 'function') { fn = L; L = 0; }        // แบบ v1: withView(state, fn) = ระดับเก่าสุด
    var M = state.marketData, P = state.volPrefix;
    state.marketData = viewOf(M, L);
    if (P) state.volPrefix = frozenPrefix(P, M, state.sortedDates, L);
    try { return fn(); }
    finally { state.marketData = M; state.volPrefix = P; }
  }

  function wrapRank(fn, getState) {
    if (fn && fn.__jptFrozen) return fn;
    var w = function (endIdx) {
      var st = getState(), self = this, args = arguments;
      var d = st && st.sortedDates ? st.sortedDates[endIdx] : null;
      var L = levelOf(d);
      if (L < 0) return fn.apply(self, args);
      return withView(st, L, function () { return fn.apply(self, args); });
    };
    w.__jptFrozen = true;
    return w;
  }

  // ---- ตระกูล Sniper: S = { dates, tickers, m, closeA, volA, ... } (buildSniperSeries) ----
  // สำเนา closeA/volA ระดับ L (ใช้ตอนจัดอันดับเท่านั้น · S ตัวจริงไม่ถูกแตะ)
  function frozenSeries(S, L) {
    if (!S.__jptFrozenV3) Object.defineProperty(S, '__jptFrozenV3', { value: {}, enumerable: false, configurable: true });
    if (S.__jptFrozenV3[L]) return S.__jptFrozenV3[L];
    var m = S.m, tIdx = {}, closeA = S.closeA.slice(), volA = S.volA ? S.volA.slice() : S.volA;
    S.tickers.forEach(function (t, j) { tIdx[t] = j; });
    for (var k = SETS.length - 1; k >= L; k--) {              // ใหม่ → เก่า · ชุดเก่ากว่าชนะ
      if (!over[k]) continue;
      var upto = SETS[k].upto;
      for (var i = 0; i < S.dates.length; i++) {
        var d = S.dates[i];
        if (d > upto) break;
        var o = over[k][d];
        if (!o) continue;
        for (var tk in o) {
          var j = tIdx[tk];
          if (j === undefined) continue;
          if (isFinite(closeA[i * m + j]) && isFinite(o[tk].c)) closeA[i * m + j] = o[tk].c;
          if (volA && isFinite(o[tk].v)) volA[i * m + j] = o[tk].v;
        }
      }
    }
    var F = Object.assign({}, S, { closeA: closeA, volA: volA });
    S.__jptFrozenV3[L] = F;
    return F;
  }
  function wrapSeriesRank(fn) {
    if (fn && fn.__jptFrozen) return fn;
    var w = function (S, t) {
      var L = (S && S.dates) ? levelOf(S.dates[t]) : -1;
      if (L < 0) return fn.apply(this, arguments);
      var args = Array.prototype.slice.call(arguments);
      args[0] = frozenSeries(S, L);
      return fn.apply(this, args);
    };
    w.__jptFrozen = true;
    return w;
  }

  // สัญญาณ index t ใช้มุมมองระดับ levelOf(dates[t]) · หลังชุดสุดท้าย = R (ข้อมูลจริง)
  // อาร์เรย์รายวันยาว n (breadth/ddArr/dipArr/...) ทำแบบเดียวกันทีละวัน · closeA/openA/volA/สถานะล่าสุด = R เสมอ
  var IDX_KEYS = ['signals', 'ddSignals', 'conflSignals'];
  var PAR_KEYS = { signals: ['sigKinds'], conflSignals: ['conflReasons'] };
  function mergeSignals(R, Fs) {
    var lv = R.dates.map(function (d) { return levelOf(d); });
    function src(L) { return L < 0 ? R : Fs[L]; }
    var out = {};
    IDX_KEYS.forEach(function (k) {
      if (!Array.isArray(R[k])) return;
      var ok = true;
      Object.keys(Fs).forEach(function (L) { if (!Array.isArray(Fs[L][k])) ok = false; });
      if (!ok) return;
      // เรียงตามระดับของช่วงวัน (ชุดเก่า → ชุดใหม่ → ข้อมูลจริง) · ภายในแต่ละแหล่งคงลำดับเดิม
      var order = Object.keys(Fs).map(Number).sort(function (a, b) { return a - b; }).concat([-1]);
      var sel = order.map(function (L) {
        var S = src(L), idx = [];
        S[k].forEach(function (t, i) { if (lv[t] === L) idx.push(i); });
        return { S: S, idx: idx };
      });
      out[k] = [];
      sel.forEach(function (x) { x.idx.forEach(function (i) { out[k].push(x.S[k][i]); }); });
      (PAR_KEYS[k] || []).forEach(function (p) {
        if (!Array.isArray(R[p])) return;
        var okp = true;
        Object.keys(Fs).forEach(function (L) { if (!Array.isArray(Fs[L][p])) okp = false; });
        if (!okp) return;
        out[p] = [];
        sel.forEach(function (x) { x.idx.forEach(function (i) { out[p].push(x.S[p][i]); }); });
      });
    });
    Object.keys(R).forEach(function (k) {
      if (k === 'dates' || k === 'tickers' || out[k]) return;
      var v = R[k];
      if (!v || typeof v.length !== 'number' || v.length !== R.n) return;
      if (!(Array.isArray(v) || ArrayBuffer.isView(v))) return;
      var okk = true;
      Object.keys(Fs).forEach(function (L) { var f = Fs[L][k]; if (!f || f.length !== R.n) okk = false; });
      if (!okk) return;
      for (var i = 0; i < R.n; i++) { var L = lv[i]; if (L >= 0) v[i] = Fs[L][k][i]; }
    });
    Object.keys(out).forEach(function (k) { R[k] = out[k]; });
    return R;
  }
  function wrapSeriesBuild(fn, getState) {
    if (fn && fn.__jptFrozen) return fn;
    var w = function () {
      var st = getState();
      if (!anyLoaded() || !st || st._sniper) return fn.apply(this, arguments);
      var R = fn.apply(this, arguments);
      var used = {};
      R.dates.forEach(function (d) { var L = levelOf(d); if (L >= 0) used[L] = 1; });
      var Fs = {};
      try {
        Object.keys(used).map(Number).forEach(function (L) {
          st._sniper = null;
          Fs[L] = withView(st, L, function () { return fn(); });
        });
      } finally { st._sniper = R; }
      return mergeSignals(R, Fs);
    };
    w.__jptFrozen = true;
    return w;
  }

  window.jptFreeze = {
    version: 3,
    UPTO: UPTO,
    SETS: SETS.map(function (s) { return { upto: s.upto, tag: s.tag }; }),
    load: load,
    active: active,
    levelOf: levelOf,
    withView: withView,
    wrapRank: wrapRank,
    wrapSeriesRank: wrapSeriesRank,
    wrapSeriesBuild: wrapSeriesBuild,
    info: info,
    isFreezeError: function (err) { return !!(err && /^\/freeze\//.test(err.message || '')); }
  };
})();
