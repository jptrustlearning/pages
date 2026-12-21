#!/usr/bin/env python3
"""A411 (21 ธ.ค. 2026) · ราคา ETF รายวันของหน้า QID Hedge (lab-qid-hedge.html) → qid-hedge/etf_daily.json
รันโดย .github/workflows/qid_hedge_etf.yml (เครื่อง GitHub · yfinance) — หน้าเว็บโหลดไฟล์นี้คู่กับ input_sp500_daily.csv (/dataz/)

ในไฟล์: วันเทรดตาม Nasdaq-100 (d) · NDX = ราคาปิดดัชนี · SPYa/RSPa/QIDa = Adj Close (รวมปันผล) · QID = ราคาปิด
กติกา (ห้ามให้ไฟล์เสียหาย):
  - ต่อท้ายเฉพาะวันใหม่ ไม่แก้แถวเก่า · วันใหม่ต้องมีครบทั้ง 4 ตัว (^NDX SPY RSP QID) ไม่ครบ = รอรอบหน้า
  - Adj Close ต่อแบบลูกโซ่: ค่าใหม่ = ค่าเก่าวันล่าสุด × (Yahoo วันใหม่ ÷ Yahoo วันล่าสุด) → ผลตอบแทนถูกแม้ Yahoo ปรับปันผลย้อนหลัง
  - QID แตก/รวมหุ้น (ราคาปิดวันล่าสุดของ Yahoo ต่างจากในไฟล์ > 2%) → สำรองไฟล์เดิมใน qid-hedge/backup/ ก่อน แล้วปรับราคาปิดย้อนหลังของ QID ทั้งชุดด้วยอัตราเดียว
  - NDX วันล่าสุดต่างจากในไฟล์ > 0.5% · ขยับวันเดียวเกินเพดาน · วันใหม่ถอยหลัง → หยุด ไม่แตะไฟล์ (workflow แดง)
ทดลองไม่เขียนไฟล์: DRY_RUN=true · ทุกรอบเช็คช่วงทับ 10 วันกับ Yahoo แม้ไม่มีวันใหม่ (ทดสอบการเชื่อมต่อ)"""
import os, sys, json, datetime as dt
import pandas as pd, yfinance as yf

F = os.environ.get('ETF_FILE', 'qid-hedge/etf_daily.json')
BK = os.path.join(os.path.dirname(F), 'backup')
DRY = os.environ.get('DRY_RUN', '').lower() == 'true'
TK = {'NDX': '^NDX', 'SPY': 'SPY', 'RSP': 'RSP', 'QID': 'QID'}
MAXMOVE = {'NDX': 0.20, 'SPYa': 0.20, 'RSPa': 0.20, 'QIDa': 0.45, 'QID': 0.45}


def out(k, v):
    p = os.environ.get('GITHUB_OUTPUT')
    if p:
        with open(p, 'a') as f: f.write(f'{k}={v}\n')
    print(f'::{k}={v}')


def die(msg):
    print('หยุด:', msg); out('changed', 'false'); sys.exit(1)


def g10(v): return float(f'{float(v):.10g}')


E = json.load(open(F, encoding='utf-8'))
D = E['d']; last = D[-1]; n0 = len(D)
for k in ('NDX', 'SPYa', 'RSPa', 'QID', 'QIDa'): assert len(E[k]) == n0, k
before = json.dumps(E, ensure_ascii=False, separators=(',', ':'))
start = (dt.date.fromisoformat(last) - dt.timedelta(days=14)).isoformat()
end = os.environ.get('END_DATE') or dt.datetime.now(dt.timezone.utc).date().isoformat()   # yfinance: end ไม่รวม → ไม่เอาแท่งของวันที่ตลาดยังเปิดอยู่ · END_DATE ใช้ทดสอบ
print('ในไฟล์', n0, 'วัน ถึง', last, '· ดึง Yahoo', start, '→', end, '(ไม่รวม)')

Y = {}
for name, tk in TK.items():
    df = None
    for attempt in range(3):
        try:
            df = yf.download(tk, start=start, end=end, interval='1d', auto_adjust=False, actions=False, progress=False)
            if df is not None and len(df): break
        except Exception as e:
            print(' ', tk, 'ลองใหม่', attempt + 1, str(e)[:120])
    if df is None or not len(df): die(f'{tk} ดึงไม่ได้')
    if isinstance(df.columns, pd.MultiIndex): df.columns = df.columns.get_level_values(0)
    df.index = pd.to_datetime(df.index).strftime('%Y-%m-%d')
    df = df[~df.index.duplicated(keep='last')]
    Y[name] = df[['Close', 'Adj Close']].astype(float)
    print(' ', tk, len(df), 'แถว', df.index.min(), '→', df.index.max())

for name in TK:
    if last not in Y[name].index: die(f'Yahoo ไม่มีวัน {last} ของ {TK[name]} (ต่อลูกโซ่ไม่ได้)')

# ช่วงทับ: NDX วันล่าสุดต้องตรง · QID ราคาปิดต่าง > 2% = แตก/รวมหุ้น
ndx_y = Y['NDX'].loc[last, 'Close']
if abs(ndx_y / E['NDX'][-1] - 1) > 0.005: die(f'NDX {last} Yahoo {ndx_y} ≠ ในไฟล์ {E["NDX"][-1]}')
qid_y = Y['QID'].loc[last, 'Close']; f = qid_y / E['QID'][-1]
rescale = abs(f - 1) > 0.02
print('เช็คช่วงทับ', last, ': NDX', ndx_y, 'vs', E['NDX'][-1], '· QID', qid_y, 'vs', E['QID'][-1], ('→ แตก/รวมหุ้น อัตรา %.6f' % f) if rescale else 'ตรง')

new = [d for d in Y['NDX'].index if d > last]
add = []
for d in sorted(new):
    if not all(d in Y[k].index and pd.notna(Y[k].loc[d, 'Close']) and pd.notna(Y[k].loc[d, 'Adj Close']) for k in TK): break
    add.append(d)
print('วันใหม่ที่ครบ 4 ตัว:', add if add else 'ไม่มี')

if not add and not rescale:
    out('changed', 'false'); out('asof', last); print('ไม่มีอะไรเปลี่ยน'); sys.exit(0)

if rescale:
    tag = dt.datetime.now(dt.timezone.utc).strftime('%Y%m%d')
    bk = os.path.join(BK, f'etf_daily-before-{tag}-QID-rescale.json')
    if os.path.exists(bk): die(f'มีไฟล์สำรอง {bk} อยู่แล้ว (รันซ้ำวันเดียวกัน) — ให้คนตรวจ')
    if not DRY:
        os.makedirs(BK, exist_ok=True); open(bk, 'w', encoding='utf-8').write(before); out('backup', bk)
    print('สำรอง', bk)
    E['QID'] = [None if v is None else g10(v * f) for v in E['QID']]

base = {k: Y[k].loc[last, 'Adj Close'] for k in ('SPY', 'RSP', 'QID')}
for d in add:
    E['d'].append(d)
    E['NDX'].append(g10(Y['NDX'].loc[d, 'Close']))
    E['QID'].append(g10(Y['QID'].loc[d, 'Close']))
    for k in ('SPY', 'RSP', 'QID'):
        E[k + 'a'].append(g10(E[k + 'a'][n0 - 1] * Y[k].loc[d, 'Adj Close'] / base[k]))

# ด่านตรวจ: วันเรียงขึ้น · ไม่มีค่าว่างในวันใหม่ · ขยับวันเดียวไม่เกินเพดาน · แถวเก่าไม่เปลี่ยน
assert all(a < b for a, b in zip(E['d'][n0 - 1:], E['d'][n0:])), 'วันไม่เรียง'
for k, cap in MAXMOVE.items():
    for i in range(n0, len(E['d'])):
        a, b = E[k][i - 1], E[k][i]
        if a is None or b is None: die(f'{k} ว่างวัน {E["d"][i]}')
        if abs(b / a - 1) > cap: die(f'{k} ขยับ {b / a - 1:+.1%} วัน {E["d"][i]} เกินเพดาน {cap:.0%}')
for k in ('d', 'NDX', 'SPYa', 'RSPa', 'QIDa') + (() if rescale else ('QID',)):
    old = json.loads(before)[k]
    assert E[k][:n0] == old, f'แถวเก่าของ {k} เปลี่ยน'
E['asof'] = E['d'][-1]
txt = json.dumps(E, ensure_ascii=False, separators=(',', ':'))
for d in add:
    i = E['d'].index(d)
    print(' ', d, 'NDX', E['NDX'][i], 'SPYa', E['SPYa'][i], 'RSPa', E['RSPa'][i], 'QID', E['QID'][i], 'QIDa', E['QIDa'][i])
if DRY:
    print('DRY_RUN: ไม่เขียนไฟล์'); out('changed', 'false'); sys.exit(0)
open(F, 'w', encoding='utf-8').write(txt)
out('changed', 'true'); out('asof', E['asof']); out('added', len(add)); out('rescale', 'true' if rescale else 'false')
print('เขียน', F, len(txt), 'ไบต์ ·', len(E['d']), 'วัน ถึง', E['asof'])
