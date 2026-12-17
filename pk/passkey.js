'use strict';
// 비공개 영역: 패스키(WebAuthn) 등록·로그인·로그아웃, 비공개 항목, 패스키 목록.
// 비공개 내용은 이 파일이나 HTML에 들어 있지 않고, 패스키로 들어간 뒤 서버에서만 받아 옵니다.
(function () {
  const $ = (s) => document.querySelector(s);
  const zone = $('#private');
  if (!zone) return;

  // GitHub Pages에는 서버가 없어 비공개 영역을 쓸 수 없습니다.
  if (/github\.io$/.test(location.hostname)) {
    $('#pk-out').hidden = true;
    $('#pk-pages-note').hidden = false;
    return;
  }

  const enc = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const dec = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
  const fmt = (ts) => (ts ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ts)) : '-');
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return el;
  }
  const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
  function say(msg, kind) { const m = $('#pk-msg'); m.textContent = msg || ''; m.className = 'pk-msg ' + (kind || ''); }

  async function api(path, body) {
    const opt = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
    let res;
    try { res = await fetch(path, { credentials: 'same-origin', ...opt }); } catch { throw new Error('서버에 연결하지 못했습니다.'); }
    let j = null;
    try { j = await res.json(); } catch { /* 아래 */ }
    if (!j || !j.ok) { const e = new Error((j && j.error) || `서버 응답 오류 (${res.status})`); e.status = res.status; throw e; }
    return j;
  }

  function webauthnError(e, what) {
    if (e && (e.name === 'NotAllowedError' || e.name === 'AbortError')) return `${what} 취소했거나 시간이 지났습니다. 서버에는 아무것도 저장되지 않았습니다.`;
    if (e && e.name === 'InvalidStateError') return '이 인증기에는 이미 이 계정의 패스키가 있습니다. 다른 기기나 다른 비밀번호 관리자로 등록하세요.';
    if (e && e.name === 'SecurityError') return '이 주소에서는 패스키를 쓸 수 없습니다 (https 필요).';
    return (e && e.message) || `${what} 마치지 못했습니다.`;
  }

  // ───────── 등록 ─────────
  async function register(username, name) {
    const { options: o } = await api('/api/passkey', { action: 'register-options', username });
    const publicKey = {
      ...o, challenge: dec(o.challenge), user: { ...o.user, id: dec(o.user.id) },
      excludeCredentials: (o.excludeCredentials || []).map((c) => ({ ...c, id: dec(c.id) })),
    };
    const cred = await navigator.credentials.create({ publicKey });
    const r = cred.response;
    const payload = {
      id: cred.id, rawId: enc(cred.rawId), type: cred.type,
      response: {
        clientDataJSON: enc(r.clientDataJSON), attestationObject: enc(r.attestationObject),
        transports: typeof r.getTransports === 'function' ? r.getTransports() : [],
      },
    };
    return api('/api/passkey', { action: 'register-verify', credential: payload, name });
  }

  // ───────── 로그인 ─────────
  async function login() {
    const { options: o } = await api('/api/passkey', { action: 'login-options' });
    const cred = await navigator.credentials.get({ publicKey: { ...o, challenge: dec(o.challenge), allowCredentials: [] } });
    const r = cred.response;
    return api('/api/passkey', { action: 'login-verify', credential: {
      id: cred.id, rawId: enc(cred.rawId), type: cred.type,
      response: { clientDataJSON: enc(r.clientDataJSON), authenticatorData: enc(r.authenticatorData), signature: enc(r.signature), userHandle: r.userHandle ? enc(r.userHandle) : null },
    } });
  }

  // ───────── 화면 ─────────
  function showOut() {
    $('#pk-out').hidden = false; $('#pk-in').hidden = true;
    clear($('#pk-items')); clear($('#pk-keys'));
  }

  async function showIn() {
    const [items, keys] = await Promise.all([api('/api/private'), api('/api/passkey', { action: 'list' })]);
    $('#pk-out').hidden = true; $('#pk-in').hidden = false;
    $('#pk-who').textContent = `${items.user.username} 님의 비공개 영역`;
    const ul = clear($('#pk-items'));
    if (!items.items.length) ul.append(h('li', { class: 'pk-empty' }, '아직 항목이 없습니다. 아래에서 추가하세요.'));
    for (const it of items.items) {
      ul.append(h('li', { class: 'pk-item' },
        h('div', null, h('h4', null, it.title), it.body ? h('p', null, it.body) : null, h('p', { class: 'pk-meta' }, `수정 ${fmt(it.updated_at)}`)),
        h('div', { class: 'pk-row' },
          h('button', { type: 'button', class: 'pk-btn ghost', onclick: () => editItem(it) }, '수정'),
          h('button', { type: 'button', class: 'pk-btn ghost danger', onclick: () => delItem(it) }, '삭제'))));
    }
    const kl = clear($('#pk-keys'));
    for (const k of keys.items) {
      kl.append(h('li', { class: 'pk-key' },
        h('div', null, h('strong', null, k.name), h('p', { class: 'pk-meta' }, `등록 ${fmt(k.created_at)} · 마지막 사용 ${fmt(k.last_used_at)} · ID ${k.credential_id_short}…`)),
        h('button', { type: 'button', class: 'pk-btn ghost danger', onclick: () => delKey(k, keys.items.length) }, '삭제')));
    }
    $('#pk-key-note').textContent = keys.items.length <= 1
      ? '패스키가 하나뿐입니다. 이 기기를 잃어버리면 들어올 수 없으니 다른 기기나 보안 키로 하나 더 등록해 두세요. 마지막 패스키는 지울 수 없습니다.'
      : `패스키 ${keys.items.length}개. 하나를 지워도 남은 패스키로 들어올 수 있습니다. 마지막 하나는 지울 수 없습니다.`;
  }

  function editItem(it) {
    const f = $('#pk-item-form');
    f.id_.value = it.id; f.title.value = it.title; f.body.value = it.body;
    $('#pk-item-submit').textContent = '수정 저장';
    f.title.focus();
  }
  async function delItem(it) {
    if (!confirm(`'${it.title}' 항목을 지울까요?`)) return;
    try { await api('/api/private', { action: 'delete', id: it.id }); say('항목을 지웠습니다.', 'ok'); await showIn(); } catch (e) { say(e.message, 'err'); }
  }
  async function delKey(k, count) {
    if (count <= 1) { say('마지막 패스키는 지울 수 없습니다. 지우면 이 계정에 다시 들어올 방법이 없습니다.', 'err'); return; }
    if (!confirm(`'${k.name}' 패스키를 지울까요? 지운 패스키로는 더 이상 들어올 수 없습니다.`)) return;
    try { await api('/api/passkey', { action: 'delete', id: k.id }); say(`'${k.name}' 패스키를 지웠습니다. 남은 패스키로 들어올 수 있습니다.`, 'ok'); await showIn(); } catch (e) { say(e.message, 'err'); }
  }

  $('#pk-login').addEventListener('click', async () => {
    say('패스키를 확인하는 중…');
    try { await login(); say('들어왔습니다.', 'ok'); await showIn(); } catch (e) { say(webauthnError(e, '패스키 로그인을'), 'err'); }
  });
  $('#pk-signup').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    say('패스키를 만드는 중… 기기의 안내를 따라 주세요.');
    try {
      await register(f.username.value.trim().toLowerCase(), f.keyname.value.trim());
      f.reset(); say('패스키를 등록하고 들어왔습니다.', 'ok'); await showIn();
    } catch (err) { say(webauthnError(err, '패스키 등록을'), 'err'); }
  });
  $('#pk-add-key').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    say('두 번째 패스키를 만드는 중…');
    try { await register('', f.keyname.value.trim()); f.reset(); say('패스키를 추가했습니다.', 'ok'); await showIn(); } catch (err) { say(webauthnError(err, '패스키 추가를'), 'err'); }
  });
  $('#pk-item-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('/api/private', { action: 'save', id: f.id_.value, title: f.title.value, body: f.body.value });
      f.reset(); f.id_.value = ''; $('#pk-item-submit').textContent = '항목 추가';
      say('저장했습니다.', 'ok'); await showIn();
    } catch (err) { say(err.message, 'err'); }
  });
  $('#pk-logout').addEventListener('click', async () => {
    try { await api('/api/passkey', { action: 'logout' }); } catch { /* 이미 끊김 */ }
    showOut(); say('나왔습니다. 비공개 내용은 화면에서 지웠습니다.', 'ok');
  });

  if (!window.PublicKeyCredential) { say('이 브라우저는 패스키를 지원하지 않습니다.', 'err'); }
  api('/api/passkey', { action: 'me' }).then(showIn).catch(showOut);
})();
