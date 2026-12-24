#!/usr/bin/env python3
"""
scanner_daily.py — อัปเดต scanner-summary.json อัตโนมัติทุกวันทำการ (workflow .github/workflows/scanner_summary.yml · A418)
รุ่นต่อจาก tools/scanner_weekly.py (A342.1 · เก็บไว้ ไม่ใช้แล้ว) · ครอบ tools/gen_scanner_summary.py (ไม่แก้สูตร ไม่แก้ไฟล์นั้น)

ทำไมต้องมีรุ่นนี้: SNDK แตกพาร์ 8:1 (20 พ.ย. 2026) ราคาเก่ายังไม่ถูกปรับ → การ์ด 20 พ.ย. – 4 ธ.ค. โชว์ SNDK −90% ผิด
พอซ่อมราคา (sp500 86d3e40 · 12 ธ.ค.) ตัวเทียบกับการ์ดเดิมไม่ตรง → รุ่นเดิมหยุดทุกรอบแบบไม่มีวันหลุดเอง การ์ดค้าง 4 ธ.ค. 19 วัน

ขั้นตอน
  1) ข้อมูลสด: วันล่าสุดห่างจากวันนี้ไม่เกิน MAX_AGE_DAYS · จำนวนหุ้นวันล่าสุด >= MIN_TICKERS
  2) กันราคาแตกพาร์ที่ยังไม่ซ่อม: หุ้นที่ราคาปิดวันเดียวเหลือ < JUMP_LO เท่า หรือ > JUMP_HI เท่า ใน 253 แท่งล่าสุด
     = พักออกจากการ์ดชั่วคราว (ไม่แตะข้อมูล sp500) · ซ่อมราคาแล้วกลับเข้ามาเอง
  3) เทียบการ์ดเดิม: ตัดข้อมูลที่ as_of เดิม คำนวณซ้ำ
       ตรงเป๊ะ = ผ่าน
       ต่างไม่เกิน MAX_REVISED ตัว และจำนวนต่างไม่เกิน MAX_COUNT_DIFF = ราคาย้อนหลังถูกซ่อมบางตัว → จดไว้แล้วไปต่อ
       ต่างมากกว่านั้น = หยุด (สูตรเปลี่ยน / ข้อมูลเสียทั้งไฟล์) ให้คนตรวจ
  4) วันที่ข้อมูลเท่าการ์ดเดิม: ผลตรงเดิม = จบเฉยๆ · ราคาถูกซ่อมหลังออกการ์ด = ออกการ์ดวันเดิมใหม่ให้ถูก
  5) ผลใหม่สมเหตุสมผล: total ในช่วง TOTAL_RANGE · counts รวม = total · 3 ตาราง ตารางละ TOPN แถว
  6) backup ไฟล์เดิม → scanner-backup/scanner-summary-backup-as-of-YYYYMMDD.json (ไม่ทับของเดิม ชนชื่อต่อ -2) แล้วค่อยเขียน

env:
  SP500_DIR      โฟลเดอร์ที่มี input_sp500_daily.csv (+ output_combined_score_sp500.csv · all_profiles.csv)
  CONSTITUENTS   path ของ constituents.csv (datasets/s-and-p-500-companies)
  DRY_RUN        true = ตรวจ + คำนวณ แต่ไม่เขียนไฟล์
  MAX_AGE_DAYS   ค่าเริ่มต้น 5 · TODAY (YYYY-MM-DD) ไว้ทดสอบ
exit 0 = เขียนแล้ว / ไม่มีอะไรเปลี่ยน (ดู GITHUB_OUTPUT changed) · exit 1 = ด่านไม่ผ่าน (ไม่แตะไฟล์)
"""
import os, sys, json, shutil, tempfile, datetime, importlib.util
import pandas as pd
sys.dont_write_bytecode = True  # ไม่ทิ้ง tools/__pycache__ ไว้ใน working tree

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SP500 = os.environ.get('SP500_DIR', os.path.join(ROOT, '..', 'sp500'))
SRC = os.path.join(SP500, 'input_sp500_daily.csv')
CUR = os.path.join(ROOT, 'scanner-summary.json')
DRY = os.environ.get('DRY_RUN', '').strip().lower() in ('1', 'true', 'yes')
MAX_AGE_DAYS = int(os.environ.get('MAX_AGE_DAYS', '5'))
TODAY = datetime.date.fromisoformat(os.environ['TODAY']) if os.environ.get('TODAY') else datetime.datetime.now(datetime.UTC).date()
MIN_TICKERS = 490          # วันปกติมี 500–501 ตัว
TOTAL_RANGE = (470, 505)   # รอบที่ผ่านมา 481–484
JUMP_LO, JUMP_HI = 0.58, 3.0   # MRNA 19 ส.ค. 2026 ขึ้นจริง 2.77 เท่า ต้องไม่โดนตัด · แตกพาร์ 2:1 = 0.5
MAX_REVISED = 10           # หุ้นที่ตัวเลขย้อนหลังเปลี่ยนได้ โดยยังถือว่าเป็นการซ่อมราคารายตัว
MAX_COUNT_DIFF = 10        # total / bullish / neutral / bearish ต่างจากการ์ดเดิมได้ไม่เกินนี้
BACKUP_DIR = 'scanner-backup'
LISTS = ('rows_bullish', 'rows_neutral', 'rows_bearish')
VAL_KEYS = ['trend', 'ret1m', 'ret3m', 'ret6m', 'ret1y', 'rsi']  # ตัวเลขของหุ้นเอง (อันดับ/momentum ขยับตามตัวอื่นได้)
ROW_KEYS = ['rank', 'ticker', 'trend', 'momentum', 'ret1m', 'ret3m', 'ret6m', 'ret1y', 'rsi']  # ไม่รวม company

out_lines, summary = {}, []

def say(msg):
    print(msg)
    summary.append(msg)

def finish(code):
    gh_out, gh_sum = os.environ.get('GITHUB_OUTPUT'), os.environ.get('GITHUB_STEP_SUMMARY')
    if gh_out:
        with open(gh_out, 'a', encoding='utf-8') as f:
            for k, v in out_lines.items():
                f.write(f'{k}={v}\n')
    if gh_sum:
        with open(gh_sum, 'a', encoding='utf-8') as f:
            f.write('## Scanner summary (daily)\n\n' + '\n'.join(f'- {s}' for s in summary) + '\n')
    sys.exit(code)

def fail(msg):
    say('FAIL: ' + msg)
    out_lines['changed'] = 'false'
    finish(1)

def load_gen():
    spec = importlib.util.spec_from_file_location('gen_scanner_summary', os.path.join(ROOT, 'tools', 'gen_scanner_summary.py'))
    g = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(g)
    return g

def run_gen(g, src, out):
    g.SRC, g.OUT = src, out
    g.main()
    with open(out, encoding='utf-8') as f:
        return json.load(f)

def fingerprint(d):
    fp = {k: d[k] for k in ('as_of', 'total', 'counts', 'pct')}
    for k in ('rows_bullish', 'rows_neutral', 'rows_bearish'):
        fp[k] = [[r[x] for x in ROW_KEYS] for r in d[k]]
    return fp

def suspects(df):
    """หุ้นที่ราคาปิดกระโดดแบบแตก/รวมพาร์ที่ยังไม่ปรับ ใน 253 แท่งล่าสุด -> {ticker: 'วันที่ ×อัตรา'}"""
    d = df.sort_values(['Ticker', 'Date'])
    r = d['Close'] / d.groupby('Ticker')['Close'].shift(1)
    back = d.groupby('Ticker').cumcount(ascending=False)
    alive = d.groupby('Ticker')['Date'].transform('max') >= (
        datetime.date.fromisoformat(d['Date'].max()) - datetime.timedelta(days=7)).isoformat()
    hit = d[alive & (back < 252) & ((r < JUMP_LO) | (r > JUMP_HI))]
    return {t: f'{dt} ×{r[i]:.2f}' for i, t, dt in zip(hit.index, hit['Ticker'], hit['Date'])}

def build(g, df, tmp, tag):
    """คำนวณการ์ดจาก df (พักหุ้นราคากระโดดผิดปกติออกก่อน) -> (json, path, suspects)"""
    sus = suspects(df)
    src, out = os.path.join(tmp, tag + '.csv'), os.path.join(tmp, tag + '.json')
    df[~df['Ticker'].isin(sus)].to_csv(src, index=False)
    return run_gen(g, src, out), out, sus

def compare(old, rep):
    """'same' | 'repaired' | 'broken' + คำอธิบาย"""
    a, b = fingerprint(old), fingerprint(rep)
    if a == b:
        return 'same', ''
    va = {r['ticker']: [r[k] for k in VAL_KEYS] for l in LISTS for r in old[l]}
    vb = {r['ticker']: [r[k] for k in VAL_KEYS] for l in LISTS for r in rep[l]}
    revised = sorted(t for t in va if t in vb and va[t] != vb[t])
    gone = sorted(t for t in va if t not in vb)
    dc = max(abs(old['total'] - rep['total']), *(abs(old['counts'][k] - rep['counts'][k]) for k in old['counts']))
    msg = (f'ตัวเลขเปลี่ยน {revised[:12]} · หลุดจากตาราง {gone[:12]} · '
           f'counts เดิม {old["counts"]} คำนวณซ้ำ {rep["counts"]}')
    ok = len(revised) + len(gone) <= MAX_REVISED and dc <= MAX_COUNT_DIFF
    return ('repaired' if ok else 'broken'), msg

def main():
    if not os.path.exists(CUR):
        fail('ไม่พบ scanner-summary.json เดิม')
    with open(CUR, encoding='utf-8') as f:
        old = json.load(f)
    old_asof = old['as_of']
    out_lines['old_asof'] = old_asof

    df = pd.read_csv(SRC, usecols=['Ticker', 'Date', 'Close'])
    df['Date'] = df['Date'].astype(str)
    latest = df['Date'].max()
    n_latest = int((df['Date'] == latest).sum())
    age = (TODAY - datetime.date.fromisoformat(latest)).days
    say(f'ข้อมูล sp500 ล่าสุด {latest} ({n_latest} ตัว · ห่างวันนี้ {age} วัน) · การ์ดเดิม as_of {old_asof}')
    if age > MAX_AGE_DAYS:
        fail(f'ข้อมูล sp500 ค้าง (ล่าสุด {latest} เกิน {MAX_AGE_DAYS} วัน) — เช็ค workflow ของ sp500')
    if n_latest < MIN_TICKERS:
        fail(f'วันล่าสุด {latest} มีหุ้นแค่ {n_latest} ตัว (< {MIN_TICKERS}) — ข้อมูลอาจยังเข้าไม่ครบ')

    if latest < old_asof:
        fail(f'ข้อมูล sp500 ({latest}) เก่ากว่าการ์ดเดิม ({old_asof})')

    g = load_gen()
    with tempfile.TemporaryDirectory() as tmp:
        # เทียบการ์ดเดิม ณ วันเดิม
        rep, rep_path, _ = build(g, df[df['Date'] <= old_asof], tmp, 'replay')
        state, msg = compare(old, rep)
        if state == 'broken':
            say(msg)
            fail(f'คำนวณการ์ดวันที่ {old_asof} ซ้ำแล้วต่างจากเดิมมาก — สูตรหรือข้อมูลย้อนหลังเปลี่ยนทั้งไฟล์ ต้องให้คนตรวจก่อน · ไม่แตะไฟล์')
        say(f'เทียบการ์ดเดิม {old_asof}: ' + ('ตรงเป๊ะ' if state == 'same' else 'ราคาย้อนหลังถูกซ่อมบางตัว ไปต่อได้ · ' + msg))

        if latest == old_asof:
            if state == 'same':
                say('ไม่มีข้อมูลใหม่กว่าการ์ดเดิม — ไม่เปลี่ยนอะไร')
                out_lines['changed'] = 'false'
                finish(0)
            say('วันที่ข้อมูลเท่าเดิม แต่ราคาถูกซ่อมหลังออกการ์ด — ออกการ์ดวันเดิมใหม่')

        new, new_path, sus = build(g, df, tmp, 'new')
        if sus:
            say(f'พักออกจากการ์ดชั่วคราว (ราคากระโดดแบบแตกพาร์ที่ยังไม่ปรับ — ควรซ่อมใน sp500): {sus}')
        c, t = new['counts'], new['total']
        if not (TOTAL_RANGE[0] <= t <= TOTAL_RANGE[1]):
            fail(f'total {t} นอกช่วง {TOTAL_RANGE}')
        if sum(c.values()) != t:
            fail(f'counts รวม {sum(c.values())} ไม่เท่ากับ total {t}')
        for k in LISTS:
            if len(new[k]) != g.TOPN:
                fail(f'{k} มี {len(new[k])} แถว (ต้อง {g.TOPN})')
        noname = [r['ticker'] for k in LISTS for r in new[k] if r['company'] == r['ticker']]
        top5 = ' '.join(r['ticker'] for r in new['rows_bullish'][:5])
        stats = f'{t} · {c["bullish"]}/{c["neutral"]}/{c["bearish"]}'
        say(f'ใหม่ as_of {new["as_of"]} · total {stats} · pct {new["pct"]} · Top 5 Bullish {top5}'
            + (f' · ชื่อบริษัทหาย {noname}' if noname else ''))
        out_lines.update(new_asof=new['as_of'], stats=stats)

        if DRY:
            say('DRY_RUN — ไม่เขียนไฟล์')
            out_lines['changed'] = 'false'
            finish(0)

        os.makedirs(os.path.join(ROOT, BACKUP_DIR), exist_ok=True)
        stem = f'{BACKUP_DIR}/scanner-summary-backup-as-of-{old_asof.replace("-", "")}'
        bname, i = stem + '.json', 2
        while os.path.exists(os.path.join(ROOT, bname)):
            bname, i = f'{stem}-{i}.json', i + 1
        shutil.copyfile(CUR, os.path.join(ROOT, bname))
        say(f'backup ไฟล์เดิม -> {bname}')
        shutil.copyfile(new_path, CUR)
        say('เขียน scanner-summary.json ใหม่แล้ว')
        out_lines.update(changed='true', backup=bname)
        finish(0)

if __name__ == '__main__':
    main()
