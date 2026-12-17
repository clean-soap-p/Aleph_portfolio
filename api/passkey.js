// POST /api/passkey  { action: register-options | register-verify | login-options | login-verify | logout | me | list | delete }
const pk = require('./_lib/pk');
const { UserError } = pk;
const SESSION_TTL = 43200; // 12시간

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const b = pk.parseBody(req);
    switch (b.action) {
      // 등록 1단계: 서버가 챌린지를 만들어 DB에 보관하고 보냅니다.
      case 'register-options': {
        const rp = pk.relyingParty(req);
        const me = await pk.currentUser(req);
        const challenge = pk.randomB64u(32);
        let user, exclude = [];
        if (me) {
          // 이미 들어온 사용자가 두 번째 패스키를 추가: 같은 user.id로, 이미 등록된 패스키는 제외 목록에
          const ctx = await pk.call('pk_register_context', { _uid: me.id });
          await pk.call('pk_challenge_create', { purpose: 'register', _uid: me.id, challenge });
          user = { name: ctx.username, handle: ctx.user_handle };
          exclude = ctx.credential_ids;
        } else {
          const r = await pk.call('pk_challenge_create', { purpose: 'register', username: String(b.username || ''), challenge, user_handle: pk.randomB64u(16) });
          user = { name: r.username, handle: r.user_handle };
        }
        const handle = user.handle;
        res.status(200).json({ ok: true, options: {
          challenge, rp: { name: '박민우 포트폴리오', id: rp.rpId },
          user: { id: handle, name: user.name, displayName: user.name },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
          timeout: 120000, attestation: 'none',
          authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'preferred' },
          excludeCredentials: exclude.map((id) => ({ type: 'public-key', id })),
        } });
        return;
      }
      // 등록 2단계: 출처·RP·서명을 확인하고, 챌린지를 한 번만 꺼내 쓴 뒤 공개키를 저장합니다.
      case 'register-verify': {
        const rp = pk.relyingParty(req);
        const me = await pk.currentUser(req);
        const v = pk.verifyRegistration(b.credential, rp);
        const ch = await pk.call('pk_challenge_consume', { challenge: v.challenge, purpose: 'register' });
        if (me ? ch.user_id !== me.id : (ch.user_id || !ch.username)) throw new UserError('이 챌린지로는 등록할 수 없습니다.', 401);
        const name = String(b.name || '').trim() || '내 패스키';
        const r = await pk.call('pk_register_finish', {
          ...(me ? { _uid: me.id } : { username: ch.username, user_handle: ch.user_handle }),
          credential_id: v.credential_id, public_key: v.public_key, alg: v.alg, sign_count: v.sign_count, transports: v.transports, name,
        });
        if (r.session) pk.setCookie(req, res, r.session.token, SESSION_TTL);
        res.status(201).json({ ok: true, credential: r.credential, signed_in: true });
        return;
      }
      // 로그인 1단계: 매번 새 챌린지. 저장된 패스키 중 무엇이든 고를 수 있게 allowCredentials는 비움.
      case 'login-options': {
        const rp = pk.relyingParty(req);
        const challenge = pk.randomB64u(32);
        await pk.call('pk_challenge_create', { purpose: 'login', challenge });
        res.status(200).json({ ok: true, options: { challenge, rpId: rp.rpId, timeout: 120000, userVerification: 'preferred', allowCredentials: [] } });
        return;
      }
      // 로그인 2단계: 챌린지를 먼저 한 번만 꺼내 쓰고(재사용 거절), 저장된 공개키로 서명을 확인한 뒤에만 세션을 만듭니다.
      case 'login-verify': {
        const rp = pk.relyingParty(req);
        const cred = b.credential;
        if (!cred || typeof cred.id !== 'string') throw new UserError('패스키 로그인 응답이 아닙니다.');
        await pk.call('pk_challenge_consume', { challenge: pk.clientChallenge(cred), purpose: 'login' });
        const stored = await pk.call('pk_credential_lookup', { credential_id: cred.id });
        const v = pk.verifyAssertion(cred, stored, rp);
        const s = await pk.call('pk_login_finish', { credential_row_id: stored.id, sign_count: v.sign_count });
        pk.setCookie(req, res, s.token, SESSION_TTL);
        res.status(200).json({ ok: true, user: { username: stored.username }, expires_at: s.expires_at });
        return;
      }
      case 'logout': {
        const token = pk.readCookie(req);
        if (token) await pk.call('pk_session_delete', { token });
        pk.setCookie(req, res, '', 0);
        res.status(200).json({ ok: true });
        return;
      }
      case 'me': {
        const u = await pk.requireUser(req);
        res.status(200).json({ ok: true, user: { username: u.username }, expires_at: u.expires_at });
        return;
      }
      case 'list': {
        const u = await pk.requireUser(req);
        res.status(200).json({ ok: true, ...(await pk.call('pk_credentials_list', { _uid: u.id })) });
        return;
      }
      case 'delete': {
        const u = await pk.requireUser(req);
        res.status(200).json({ ok: true, ...(await pk.call('pk_credential_delete', { _uid: u.id, id: String(b.id || '') })) });
        return;
      }
      default: throw new UserError('알 수 없는 요청입니다.', 404);
    }
  } catch (e) {
    pk.sendError(res, e);
  }
};
