// functions/members-video/[[path]].js  (A454 · 27 ธ.ค. 2026 · ล็อกวิดีโอเฉพาะสมาชิก)
//
// ทำไมต้องมี: repo นี้เป็น public และ jp-gate.js กันแค่ในเบราว์เซอร์ → ไฟล์วิดีโอที่วางไว้เฉยๆ ใครรู้ที่อยู่ก็โหลดได้
// วิธีล็อก: ไฟล์คลิป (.ts) ใน repo ถูกเข้ารหัส AES-128 ไว้แล้ว เปิดตรงๆ ไม่ได้ · กุญแจให้เฉพาะคนที่ระบบสมาชิกยืนยันว่ายังใช้ได้
//   กุญแจแต่ละตอนถูกห่อด้วยกุญแจสาธารณะ (RSA) เก็บใน lock.json ข้างคลิป · กุญแจแกะ (RSA private) เกิดในนี้เอง
//   และอยู่ใน R2 เท่านั้น (binding เดิม MARKET_DATA · key members-video/keys-v1.json ไม่ใช่ .csv ทาง /data/ จึงไม่เสิร์ฟ)
//   ห้ามลบไฟล์นั้นใน R2 — หายแล้วทุกตอนที่ล็อกไว้เปิดไม่ได้ ต้องเข้ารหัสใหม่ทั้งหมด
//
// เส้นทาง
//   GET  /members-video/pub                       กุญแจสาธารณะ ใช้ตอนเข้ารหัสตอนใหม่ (สร้างครั้งแรกครั้งเดียว)
//   GET  /members-video/check/<ซีรีส์>/<ตอน>       ตอนนี้แกะกุญแจได้ไหม (ตอบแค่ ok ไม่ส่งกุญแจ)
//   POST /members-video/ticket/<ซีรีส์>/<ตอน>      ส่ง Authorization: Bearer <token สมาชิก> → ได้ที่อยู่คลิปอายุ 2 ชั่วโมง
//   GET  /members-video/play/<ซีรีส์>/<ตอน>/v.m3u8?t=…   รายการท่อนคลิป (ต้องมีตั๋ว)
//   GET  /members-video/key/<ซีรีส์>/<ตอน>?t=…     กุญแจถอดรหัส 16 ไบต์ (ต้องมีตั๋ว)
// เพิ่มตอนใหม่ไม่ต้องแก้ไฟล์นี้: ใช้ tools/lock_video.py ใน jptrustdocs (app/members-video-lock-20261227/README.md)

const SERIES = { momentum: '/ebook/momentum-members/video' };   // ซีรีส์ที่ล็อก → โฟลเดอร์คลิปบนเว็บ
const EP = /^(ep\d{2}|sp\d)$/;
const STORE = 'members-video/keys-v1.json';
const TICKET_SEC = 7200;
const SUPA = 'https://rcdukwwcbyryauhqlzmx.supabase.co';
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJjZHVrd3djYnlyeWF1aHFsem14Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njk5MTY0MDAsImV4cCI6MjA4NTQ5MjQwMH0.rprPmudJYyb6dyhXb9Z9GrtQWEeIX99A2Wrj55PvS54';   // ตัวเดียวกับ jp-gate.js (เปิดเผยได้)
const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' };
// บัญชีที่ไม่มีข้อมูลสมาชิกเลยและเปิดหลังวันนี้ = ไม่ได้ผ่านการอนุมัติ → ไม่ให้ดู · บัญชีเดิมก่อนหน้านี้ใช้กติกาเดียวกับแอป
const LEGACY_BEFORE = Date.parse('2026-12-27T00:00:00Z');

const te = new TextEncoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const b64u = buf => b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const hex = buf => [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');

const NOSTORE = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...NOSTORE, 'content-type': 'application/json; charset=utf-8' } });
const no = (status, code) => json({ ok: false, code }, status);

let KEYS = null;   // เก็บในหน่วยความจำของ worker ไม่ต้องอ่าน R2 ทุกครั้ง
async function keys(env) {
  if (KEYS) return KEYS;
  let obj = await env.MARKET_DATA.get(STORE);
  if (!obj) {
    const kp = await crypto.subtle.generateKey({ ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['encrypt', 'decrypt']);
    const body = JSON.stringify({ made: new Date().toISOString(), pub: await crypto.subtle.exportKey('jwk', kp.publicKey), priv: await crypto.subtle.exportKey('jwk', kp.privateKey) });
    // เขียนเฉพาะตอนที่ยังไม่มี: สองคำขอชนกัน คนมาทีหลังไม่ทับของคนแรก
    await env.MARKET_DATA.put(STORE, body, { onlyIf: new Headers({ 'if-none-match': '*' }), httpMetadata: { contentType: 'application/json' } });
    obj = await env.MARKET_DATA.get(STORE);
  }
  const k = JSON.parse(await obj.text());
  const priv = await crypto.subtle.importKey('jwk', k.priv, RSA, false, ['decrypt']);
  const seed = await crypto.subtle.digest('SHA-256', te.encode('jpt-members-video-ticket|' + k.priv.d));
  const mac = await crypto.subtle.importKey('raw', seed, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  return (KEYS = { pub: k.pub, made: k.made, priv, mac });
}

async function asset(context, path) {
  const r = await context.env.ASSETS.fetch(new URL(path, context.request.url));
  return r.ok ? r.text() : null;
}
async function epKey(context, k, base) {
  let lock; try { lock = JSON.parse(await asset(context, `${base}/lock.json`)); } catch (e) {}
  if (!lock || !lock.wrapped) return null;
  const raw = await crypto.subtle.decrypt(RSA, k.priv, unb64(lock.wrapped));
  if (raw.byteLength !== 16 || hex(await crypto.subtle.digest('SHA-256', raw)) !== lock.sha256) throw new Error('key mismatch');
  return raw;
}

// ---------- ตั๋ว: <หมดอายุ>.<ลายเซ็น> ผูกกับซีรีส์และตอน ----------
const claim = (s, ep, exp) => te.encode(`${s}/${ep}|${exp}`);
async function makeTicket(k, s, ep) {
  const exp = Math.floor(Date.now() / 1000) + TICKET_SEC;
  return { exp, t: `${exp}.${b64u(await crypto.subtle.sign('HMAC', k.mac, claim(s, ep, exp)))}` };
}
async function goodTicket(k, s, ep, t) {
  const m = /^(\d{10})\.([\w-]{43})$/.exec(t || '');
  if (!m || +m[1] < Date.now() / 1000) return false;
  return crypto.subtle.verify('HMAC', k.mac, unb64(m[2]), claim(s, ep, m[1]));
}

// ---------- ถามระบบสมาชิกตัวจริงทุกครั้ง (กติกาเดียวกับ enforceSubscription ใน member-dashboard.html) ----------
async function member(request) {
  const m = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(request.headers.get('authorization') || '');
  if (!m) return [401, 'no_login'];
  let r; try { r = await fetch(`${SUPA}/auth/v1/user`, { headers: { apikey: ANON, authorization: `Bearer ${m[1]}` } }); } catch (e) { return [503, 'auth_down']; }
  if (r.status === 400 || r.status === 401 || r.status === 403 || r.status === 404) {
    const e = await r.json().catch(() => ({}));
    return /api key/i.test(e.message || '') ? [503, 'auth_config'] : [401, 'bad_login'];
  }
  if (!r.ok) return [503, 'auth_down'];
  const u = await r.json().catch(() => null);
  if (!u || !u.id || u.is_anonymous) return [401, 'bad_login'];
  const a = u.app_metadata || {}, st = a.subscription_status, exp = a.subscription_expires_at, x = exp ? Date.parse(exp) : NaN;
  if (st === 'revoked' || st === 'expired' || (!isNaN(x) && Date.now() > x)) return [403, 'expired'];
  if (!st && !exp && !(Date.parse(u.created_at) < LEGACY_BEFORE)) return [403, 'not_member'];
  return [200, ''];
}

export async function onRequest(context) {
  const { request, env, params } = context;
  const [what, s, ep, file, more] = [].concat(params.path || []);
  try {
    if (!env.MARKET_DATA) return no(503, 'no_store');
    if (what === 'pub' && !s && request.method === 'GET') { const k = await keys(env); return json({ made: k.made, n: k.pub.n, e: k.pub.e }); }

    const dir = Object.hasOwn(SERIES, s || '') ? SERIES[s] : '';
    if (!dir || !EP.test(ep || '') || more) return no(404, 'not_found');
    const base = `${dir}/${ep}`;

    if (what === 'ticket' && !file) {
      if (request.method !== 'POST') return no(405, 'method');
      const [st, code] = await member(request);
      if (st !== 200) return no(st, code);
      const { exp, t } = await makeTicket(await keys(env), s, ep);
      return json({ ok: true, exp, url: `/members-video/play/${s}/${ep}/v.m3u8?t=${t}` });
    }
    if (request.method !== 'GET') return no(405, 'method');

    if (what === 'check' && !file) { const k = await epKey(context, await keys(env), base); return k ? json({ ok: true }) : no(404, 'not_found'); }

    const play = what === 'play' && file === 'v.m3u8', key = what === 'key' && !file;
    if (!play && !key) return no(404, 'not_found');
    const k = await keys(env), t = new URL(request.url).searchParams.get('t');
    if (!await goodTicket(k, s, ep, t)) return no(403, 'no_ticket');
    if (key) {
      const raw = await epKey(context, k, base);
      return raw ? new Response(raw, { headers: { ...NOSTORE, 'content-type': 'application/octet-stream' } }) : no(404, 'not_found');
    }
    const list = await asset(context, `${base}/v.m3u8`);
    if (!list || !list.startsWith('#EXTM3U') || !list.includes('URI="LOCKED"')) return no(404, 'not_found');
    const out = list.replaceAll('URI="LOCKED"', `URI="/members-video/key/${s}/${ep}?t=${t}"`).replace(/^(s\d+\.ts)\s*$/gm, `${base}/$1`);
    return new Response(out, { headers: { ...NOSTORE, 'content-type': 'application/vnd.apple.mpegurl' } });
  } catch (e) {
    console.error('members-video', what, String(e && e.message));
    return no(500, 'server');
  }
}
