// 서버 전용: WebAuthn(패스키) 검증 + Supabase 함수 호출 + 세션 쿠키.
// 외부 라이브러리 없이 Node 기본 crypto로 서명을 검증합니다. 비밀키·세션 값은 응답·로그에 남기지 않습니다.
const crypto = require('crypto');

class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; this.userFacing = true; }
}

// ───────── Supabase 함수 호출 ─────────
function config() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !key) throw new UserError('서버 설정이 끝나지 않았습니다.', 503);
  return { url, key };
}
function toUserError(message) {
  const m = /PDS(\d{3})?:(.+)$/.exec(String(message || ''));
  return m ? new UserError(m[2].trim(), m[1] ? Number(m[1]) : 400) : null;
}
const db = {
  async callRpc(fn, args) {
    const { url, key } = config();
    const headers = { apikey: key, 'Content-Type': 'application/json' };
    if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
    let res;
    try {
      res = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify({ p: args || {} }), signal: AbortSignal.timeout(8000) });
    } catch { throw new UserError('데이터베이스에 연결하지 못했습니다.', 503); }
    const text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* 아래 */ }
    if (!res.ok) {
      const ue = toUserError(body && body.message);
      if (ue) throw ue;
      console.error('rpc failed', fn, res.status, body && body.code);
      throw new UserError('서버에서 처리하지 못했습니다.', 502);
    }
    return body;
  },
};
async function call(fn, args) {
  try { return await db.callRpc(fn, args); } catch (e) {
    if (e.userFacing) throw e;
    const ue = toUserError(e.message);
    if (ue) throw ue;
    throw new UserError('서버에서 처리하지 못했습니다.', 500);
  }
}

// ───────── 쿠키 세션 ─────────
const COOKIE = 'pk_session';
function readCookie(req) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return '';
}
const isLocal = (req) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '');
function setCookie(req, res, token, maxAge) {
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly;${isLocal(req) ? '' : ' Secure;'} SameSite=Strict; Max-Age=${maxAge}`);
}
async function currentUser(req) {
  const token = readCookie(req);
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  try { return await call('pk_session_get', { token }); } catch (e) { if (e.status === 401) return null; throw e; }
}
async function requireUser(req) {
  const u = await currentUser(req);
  if (!u) throw new UserError('패스키로 들어가야 볼 수 있습니다.', 401);
  return u;
}

// ───────── 출처(origin)와 RP ID ─────────
// PK_ORIGIN 환경변수가 있으면 그 값만, 없으면 요청 호스트가 vercel.app 또는 localhost일 때만 허용합니다.
function relyingParty(req) {
  const host = String(req.headers.host || '').toLowerCase();
  const fixed = (process.env.PK_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (fixed.length) {
    const origin = fixed.find((o) => new URL(o).host === host);
    if (!origin) throw new UserError('허용되지 않은 주소입니다.', 400);
    return { origin, rpId: new URL(origin).hostname };
  }
  if (/^[a-z0-9-]+\.vercel\.app$/.test(host)) return { origin: `https://${host}`, rpId: host };
  if (/^localhost(:\d+)?$/.test(host)) return { origin: `http://${host}`, rpId: 'localhost' };
  throw new UserError('허용되지 않은 주소입니다.', 400);
}

// ───────── base64url · CBOR · COSE ─────────
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) throw new UserError('응답 형식이 올바르지 않습니다.');
  return Buffer.from(s, 'base64url');
};
const randomB64u = (n) => b64u(crypto.randomBytes(n));

function cborDecode(buf, pos = 0) {
  const ib = buf[pos++];
  if (ib === undefined) throw new UserError('CBOR 데이터가 잘렸습니다.');
  const major = ib >> 5, info = ib & 31;
  let len = info;
  if (info === 24) { len = buf.readUInt8(pos); pos += 1; }
  else if (info === 25) { len = buf.readUInt16BE(pos); pos += 2; }
  else if (info === 26) { len = buf.readUInt32BE(pos); pos += 4; }
  else if (info === 27) { len = Number(buf.readBigUInt64BE(pos)); pos += 8; }
  else if (info > 27) throw new UserError('지원하지 않는 CBOR 형식입니다.');
  switch (major) {
    case 0: return { value: len, pos };
    case 1: return { value: -1 - len, pos };
    case 2: { if (pos + len > buf.length) throw new UserError('CBOR 데이터가 잘렸습니다.'); return { value: buf.subarray(pos, pos + len), pos: pos + len }; }
    case 3: { if (pos + len > buf.length) throw new UserError('CBOR 데이터가 잘렸습니다.'); return { value: buf.toString('utf8', pos, pos + len), pos: pos + len }; }
    case 4: { const a = []; for (let i = 0; i < len; i++) { const r = cborDecode(buf, pos); a.push(r.value); pos = r.pos; } return { value: a, pos }; }
    case 5: { const m = new Map(); for (let i = 0; i < len; i++) { const k = cborDecode(buf, pos); const v = cborDecode(buf, k.pos); m.set(k.value, v.value); pos = v.pos; } return { value: m, pos }; }
    case 7: if (info === 20) return { value: false, pos }; if (info === 21) return { value: true, pos }; if (info === 22) return { value: null, pos };
      throw new UserError('지원하지 않는 CBOR 값입니다.');
    default: throw new UserError('지원하지 않는 CBOR 형식입니다.');
  }
}

function coseToJwk(cose) {
  const kty = cose.get(1), alg = cose.get(3);
  if (kty === 2 && alg === -7 && cose.get(-1) === 1) {
    const x = cose.get(-2), y = cose.get(-3);
    if (!Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.length !== 32 || y.length !== 32) throw new UserError('공개키 형식이 올바르지 않습니다.');
    return { alg: -7, jwk: { kty: 'EC', crv: 'P-256', x: b64u(x), y: b64u(y) } };
  }
  if (kty === 3 && alg === -257) {
    return { alg: -257, jwk: { kty: 'RSA', n: b64u(cose.get(-1)), e: b64u(cose.get(-2)) } };
  }
  throw new UserError('지원하지 않는 공개키 알고리즘입니다 (ES256·RS256만 지원).');
}

function parseAuthData(ad) {
  if (!Buffer.isBuffer(ad) || ad.length < 37) throw new UserError('인증기 데이터가 올바르지 않습니다.');
  const out = { rpIdHash: ad.subarray(0, 32), flags: ad[32], signCount: ad.readUInt32BE(33) };
  out.up = !!(out.flags & 0x01); out.uv = !!(out.flags & 0x04); out.at = !!(out.flags & 0x40);
  if (out.at) {
    const idLen = ad.readUInt16BE(53);
    out.credentialId = ad.subarray(55, 55 + idLen);
    const r = cborDecode(ad, 55 + idLen);
    out.cose = r.value;
  }
  return out;
}

function parseClientData(b64) {
  const raw = fromB64u(b64);
  let cd;
  try { cd = JSON.parse(raw.toString('utf8')); } catch { throw new UserError('clientDataJSON 형식이 올바르지 않습니다.'); }
  return { raw, cd };
}

function checkClientData(cd, type, rp) {
  if (cd.type !== type) throw new UserError('요청 종류가 맞지 않습니다.', 401);
  if (cd.origin !== rp.origin) throw new UserError('허용되지 않은 출처에서 온 응답입니다.', 401);
  if (cd.crossOrigin === true) throw new UserError('다른 사이트 안에서 온 응답은 받지 않습니다.', 401);
}

function checkRpId(auth, rp) {
  const want = crypto.createHash('sha256').update(rp.rpId).digest();
  if (!crypto.timingSafeEqual(want, auth.rpIdHash)) throw new UserError('다른 사이트용 패스키입니다.', 401);
  if (!auth.up) throw new UserError('사용자 확인(터치·생체 인증)이 없었습니다.', 401);
}

// 등록 응답 검증 → 저장할 공개키 정보. 챌린지는 호출하는 쪽이 DB에서 한 번만 꺼내 씁니다.
function verifyRegistration(credential, rp) {
  const r = credential && credential.response;
  if (!r || credential.type !== 'public-key') throw new UserError('패스키 등록 응답이 아닙니다.');
  const { raw, cd } = parseClientData(r.clientDataJSON);
  checkClientData(cd, 'webauthn.create', rp);
  const att = cborDecode(fromB64u(r.attestationObject)).value;
  if (!(att instanceof Map)) throw new UserError('attestationObject 형식이 올바르지 않습니다.');
  const fmt = att.get('fmt'), attStmt = att.get('attStmt'), authData = att.get('authData');
  const auth = parseAuthData(authData);
  checkRpId(auth, rp);
  if (!auth.at || !auth.credentialId) throw new UserError('공개키가 들어 있지 않습니다.');
  if (b64u(auth.credentialId) !== credential.id) throw new UserError('자격 증명 ID가 일치하지 않습니다.');
  const key = coseToJwk(auth.cose);
  if (fmt === 'packed') {
    // 자체 증명(self attestation)만 받습니다: 방금 받은 공개키로 서명 확인
    if (attStmt.get('x5c')) throw new UserError('인증서 기반 증명은 받지 않습니다. 다시 시도하세요.');
    const data = Buffer.concat([authData, crypto.createHash('sha256').update(raw).digest()]);
    if (!crypto.verify('sha256', data, { key: key.jwk, format: 'jwk' }, attStmt.get('sig'))) throw new UserError('등록 서명이 올바르지 않습니다.', 401);
  } else if (fmt !== 'none') {
    throw new UserError(`지원하지 않는 증명 형식입니다 (${String(fmt).slice(0, 20)}).`);
  }
  return {
    challenge: cd.challenge, credential_id: credential.id, public_key: key.jwk, alg: key.alg,
    sign_count: auth.signCount, transports: Array.isArray(r.transports) ? r.transports.filter((t) => typeof t === 'string').slice(0, 6) : [],
  };
}

// 로그인 응답 검증: 저장해 둔 공개키로 (authenticatorData ‖ SHA-256(clientDataJSON)) 서명을 확인합니다.
function verifyAssertion(credential, stored, rp) {
  const r = credential && credential.response;
  if (!r || credential.type !== 'public-key') throw new UserError('패스키 로그인 응답이 아닙니다.');
  const { raw, cd } = parseClientData(r.clientDataJSON);
  checkClientData(cd, 'webauthn.get', rp);
  const authData = fromB64u(r.authenticatorData);
  const auth = parseAuthData(authData);
  checkRpId(auth, rp);
  if (r.userHandle && r.userHandle !== stored.user_handle) throw new UserError('패스키와 계정이 일치하지 않습니다.', 401);
  const data = Buffer.concat([authData, crypto.createHash('sha256').update(raw).digest()]);
  let ok = false;
  try { ok = crypto.verify('sha256', data, { key: stored.public_key, format: 'jwk' }, fromB64u(r.signature)); } catch { ok = false; }
  if (!ok) throw new UserError('서명이 올바르지 않습니다.', 401);
  if (stored.sign_count > 0 && auth.signCount <= stored.sign_count) throw new UserError('복제된 패스키로 의심되어 거절했습니다.', 401);
  return { sign_count: auth.signCount };
}

function clientChallenge(credential) {
  try { return JSON.parse(fromB64u(credential.response.clientDataJSON).toString('utf8')).challenge; }
  catch { throw new UserError('clientDataJSON 형식이 올바르지 않습니다.'); }
}

function parseBody(req) {
  if (req.method !== 'POST') throw new UserError('POST로만 요청할 수 있습니다.', 405);
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new UserError('JSON으로 보내야 합니다.', 415);
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { throw new UserError('JSON 형식이 아닙니다.'); } }
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new UserError('요청 본문이 없습니다.');
  if (JSON.stringify(b).length > 20000) throw new UserError('요청이 너무 깁니다.', 413);
  return b;
}

function sendError(res, e) {
  res.status(e && e.userFacing ? e.status : 500).json({ ok: false, error: e && e.userFacing ? e.message : '서버 오류가 발생했습니다.' });
}

module.exports = {
  UserError, db, call, readCookie, setCookie, currentUser, requireUser, relyingParty, randomB64u,
  verifyRegistration, verifyAssertion, clientChallenge, parseBody, sendError, cborDecode, parseAuthData,
};
