// 로컬 패스키 흐름 검사 (Chrome 가상 인증기). 실행: node dev/pk.test.js  (pk-server가 5190에서 실행 중이어야 함)
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const fs = require('fs');
const BASE = 'http://localhost:5190';
const OUT = '/home/claude/pkout';
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const evidence = [];
const mask = (s) => String(s).replace(/(pk_session=)([A-Za-z0-9_-]{6})[A-Za-z0-9_-]+/g, '$1$2…(가림)');
const ok = (id, name, cond, detail = '') => { results.push([cond ? '통과' : '실패', id, name, detail]); };

async function authenticator(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const add = async (transport = 'internal') => (await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport, hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })).authenticatorId;
  const presence = (id, on) => cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId: id, enabled: on });
  const creds = async (id) => (await cdp.send('WebAuthn.getCredentials', { authenticatorId: id })).credentials;
  return { add, presence, creds, cdp };
}

// 브라우저 안에서 API를 직접 부르고 상태·본문을 기록
async function req(page, label, path, body) {
  const r = await page.evaluate(async ([path, body]) => {
    const res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    return { status: res.status, body: await res.text() };
  }, [path, body]);
  evidence.push({ label, request: `${body ? 'POST' : 'GET'} ${path}${body ? ' ' + JSON.stringify(body) : ''}`, status: r.status, response: r.body.slice(0, 400) });
  return { status: r.status, json: JSON.parse(r.body) };
}

(async () => {
  const browser = await chromium.launch();
  const ctxA = await browser.newContext(); const pa = await ctxA.newPage();
  const ctxB = await browser.newContext(); const pb = await ctxB.newPage();
  const errors = [];
  for (const p of [pa, pb]) { p.on('pageerror', (e) => errors.push(String(e))); p.on('dialog', (d) => d.accept()); }
  const A = await authenticator(pa); const a1 = await A.add();
  const B = await authenticator(pb); await B.add();

  // C15·C16·C17·C18: 로그인 전
  await pa.goto(BASE + '/');
  await pa.waitForSelector('#pk-out:not([hidden])');
  ok('C15', '로그인 전 비공개 내용 화면에 없음', await pa.isHidden('#pk-in'));
  const anon = await req(pa, '로그인 없이 비공개 자료 요청', '/api/private');
  ok('C16·C17', '로그인 없이 직접 요청 → 401', anon.status === 401, anon.json.error);

  // C19~C24: 가입(등록)
  const regOpts = [];
  pa.on('request', (r) => { if (r.url().endsWith('/api/passkey') && /register-verify/.test(r.postData() || '')) regOpts.push(JSON.parse(r.postData())); });
  await pa.fill('#pk-signup [name=username]', 'alice_demo');
  await pa.fill('#pk-signup [name=keyname]', '가상 인증기 A1');
  await pa.click('#pk-signup button');
  await pa.waitForSelector('#pk-in:not([hidden])');
  ok('C21·C24', '등록 후 들어옴, 패스키 이름 표시', (await pa.textContent('#pk-keys')).includes('가상 인증기 A1'));
  const regBody = regOpts[0];
  ok('C23', '등록 요청 본문에 개인키 없음 (id·clientDataJSON·attestationObject·transports만)',
    regBody && Object.keys(regBody.credential.response).sort().join(',') === 'attestationObject,clientDataJSON,transports' && !/private|priv|"d"/i.test(JSON.stringify(regBody)));
  evidence.push({ label: '등록 요청 본문(키 이름)', request: 'POST /api/passkey register-verify', keys: Object.keys(regBody.credential.response), credential_id: regBody.credential.id.slice(0, 12) + '…' });

  // 챌린지가 매번 다른지 (등록·로그인 각 3회)
  const regCh = [], logCh = [];
  for (let i = 0; i < 3; i++) regCh.push((await req(pa, `등록 옵션 ${i + 1}`, '/api/passkey', { action: 'register-options' })).json.options.challenge);
  for (let i = 0; i < 3; i++) logCh.push((await req(pa, `로그인 옵션 ${i + 1}`, '/api/passkey', { action: 'login-options' })).json.options.challenge);
  ok('C20', '등록 챌린지 3회 모두 다름', new Set(regCh).size === 3, regCh.map((c) => c.slice(0, 8)).join(' / '));
  ok('C27·C28', '로그인 챌린지 3회 모두 다름', new Set(logCh).size === 3, logCh.map((c) => c.slice(0, 8)).join(' / '));

  // 비공개 항목 3개 (가상 내용)
  for (const [t, b] of [['준비 중인 프로젝트 메모', '가상: 방화벽 실습 자동화 스크립트 아이디어'], ['지원하려는 곳 목록', '가상: A사 보안관제, B사 클라우드 보안'], ['개인 회고', '가상: 이번 주 실습에서 배운 점']]) {
    await pa.fill('#pk-item-form [name=title]', t); await pa.fill('#pk-item-form [name=body]', b);
    await pa.click('#pk-item-submit'); await pa.waitForFunction((t) => document.querySelector('#pk-items').textContent.includes(t), t);
  }
  ok('C14', '비공개 항목 3개', (await pa.$$('#pk-items .pk-item')).length === 3);
  const html = await (await pa.request.get(BASE + '/')).text();
  ok('C18', '받은 페이지 소스에 비공개 내용 없음', !html.includes('지원하려는 곳 목록') && !html.includes('A사 보안관제'));
  await pa.screenshot({ path: `${OUT}/private-in.png`, fullPage: true });

  // C32·C33: 로그아웃 뒤 같은 세션 값으로 요청 → 401
  const cookieBefore = (await ctxA.cookies()).find((c) => c.name === 'pk_session');
  const ok1 = await req(pa, '로그인 상태에서 비공개 목록', '/api/private');
  await pa.click('#pk-logout'); await pa.waitForSelector('#pk-out:not([hidden])');
  await ctxA.addCookies([{ ...cookieBefore }]);
  const after = await req(pa, '로그아웃한 뒤 같은 세션 값으로 비공개 목록', '/api/private');
  ok('C33', '로그아웃 뒤 같은 값 → 401', ok1.status === 200 && after.status === 401, `${ok1.status} → ${after.status}`);
  await ctxA.clearCookies();

  // C29·C30·C31: 로그인 성공 / 서명 변조 실패 / 챌린지 재사용 거절
  let loginBody = null;
  await pa.route('**/api/passkey', async (route) => {
    const pd = route.request().postData() || '';
    if (/login-verify/.test(pd) && !loginBody) loginBody = JSON.parse(pd);
    if (/login-verify/.test(pd) && global.tamper) {
      const j = JSON.parse(pd); const sig = Buffer.from(j.credential.response.signature, 'base64url'); sig[sig.length - 1] ^= 0xff;
      j.credential.response.signature = sig.toString('base64url'); global.tamper = false;
      return route.continue({ postData: JSON.stringify(j) });
    }
    return route.continue();
  });
  global.tamper = true;
  await pa.click('#pk-login'); await pa.waitForTimeout(800);
  const tamperMsg = await pa.textContent('#pk-msg');
  ok('C30', '서명을 바꾼 로그인 → 거절', /서명이 올바르지 않습니다/.test(tamperMsg), tamperMsg);
  evidence.push({ label: '서명 변조 로그인', status: 401, response: tamperMsg });
  loginBody = null;
  await pa.click('#pk-login'); await pa.waitForSelector('#pk-in:not([hidden])');
  ok('C29', '정상 서명 로그인 → 성공', true);
  evidence.push({ label: '정상 로그인', status: 200, response: '비공개 영역 표시' });
  const replay = await req(pa, '같은 로그인 응답(사용한 챌린지) 재전송', '/api/passkey', loginBody);
  ok('C31', '사용한 챌린지 재사용 → 401', replay.status === 401, replay.json.error);
  await pa.unroute('**/api/passkey');

  // C42~C46: 두 번째 패스키(다른 인증기) → 첫 번째 삭제 → 남은 것으로 로그인, 지운 것은 거절
  const a2 = await A.add('usb'); await A.presence(a1, false);
  await pa.fill('#pk-add-key [name=keyname]', '가상 인증기 A2');
  await pa.click('#pk-add-key button'); await pa.waitForFunction(() => document.querySelectorAll('#pk-keys .pk-key').length === 2);
  ok('C42·C43', '패스키 2개, 이름·등록일 표시', /가상 인증기 A1[\s\S]*등록[\s\S]*가상 인증기 A2/.test(await pa.textContent('#pk-keys')));
  await pa.screenshot({ path: `${OUT}/keys-two.png` });
  const list2 = (await req(pa, '패스키 목록 (2개)', '/api/passkey', { action: 'list' })).json.items;
  const k1 = list2.find((k) => k.name === '가상 인증기 A1');
  const del = await req(pa, 'A1 패스키 삭제', '/api/passkey', { action: 'delete', id: k1.id });
  ok('C44', 'A1 삭제 성공', del.status === 200 && del.json.remaining === 1);
  await pa.click('#pk-logout'); await pa.waitForSelector('#pk-out:not([hidden])');
  await A.presence(a2, false); await A.presence(a1, true);
  await pa.click('#pk-login'); await pa.waitForTimeout(800);
  const deletedMsg = await pa.textContent('#pk-msg');
  ok('C45', '지운 패스키(A1)로 로그인 → 거절', /등록되지 않았거나 삭제된 패스키/.test(deletedMsg), deletedMsg);
  evidence.push({ label: '삭제한 패스키 A1로 로그인', status: 401, response: deletedMsg });
  await A.presence(a1, false); await A.presence(a2, true);
  await pa.click('#pk-login'); await pa.waitForSelector('#pk-in:not([hidden])');
  ok('C44', '남은 패스키(A2)로 로그인 → 성공', true);
  const k2 = (await req(pa, '패스키 목록 (1개)', '/api/passkey', { action: 'list' })).json.items[0];
  const last = await req(pa, '마지막 패스키 삭제 시도', '/api/passkey', { action: 'delete', id: k2.id });
  ok('C46', '마지막 패스키 삭제 → 거절', last.status === 409, last.json.error);

  // C36~C41: 두 번째 계정, 양방향 접근
  await pb.goto(BASE + '/'); await pb.waitForSelector('#pk-out:not([hidden])');
  await pb.fill('#pk-signup [name=username]', 'bob_demo'); await pb.fill('#pk-signup [name=keyname]', '가상 인증기 B1');
  await pb.click('#pk-signup button'); await pb.waitForSelector('#pk-in:not([hidden])');
  await pb.fill('#pk-item-form [name=title]', 'B 계정 비공개 메모'); await pb.fill('#pk-item-form [name=body]', '가상: B만 보는 내용');
  await pb.click('#pk-item-submit'); await pb.waitForFunction(() => document.querySelectorAll('#pk-items .pk-item').length === 1);
  const aList = (await req(pa, 'A 목록', '/api/private')).json.items;
  const bList = (await req(pb, 'B 목록', '/api/private')).json.items;
  const bItem = bList[0], aItem = aList[0];
  const countB0 = bList.length, countA0 = aList.length, bSnap = JSON.stringify(bList), aSnap = JSON.stringify(aList);
  const r1 = await req(pa, 'A가 B 항목 읽기', '/api/private', { action: 'get', id: bItem.id });
  const r2 = await req(pa, 'A가 B 항목 수정', '/api/private', { action: 'save', id: bItem.id, title: '조작', body: '조작' });
  const r3 = await req(pa, 'A가 B 항목 삭제', '/api/private', { action: 'delete', id: bItem.id });
  const r4 = await req(pb, 'B가 A 항목 읽기', '/api/private', { action: 'get', id: aItem.id });
  const r5 = await req(pb, 'B가 A 항목 수정', '/api/private', { action: 'save', id: aItem.id, title: '조작', body: '조작' });
  const r6 = await req(pb, 'B가 A 항목 삭제', '/api/private', { action: 'delete', id: aItem.id });
  ok('C37', 'A→B 읽기·수정·삭제 모두 404', [r1, r2, r3].every((r) => r.status === 404));
  ok('C38', 'B→A 읽기·수정·삭제 모두 404', [r4, r5, r6].every((r) => r.status === 404));
  const bAfter = (await req(pb, 'B 목록 (거절 후)', '/api/private')).json.items;
  const aAfter = (await req(pa, 'A 목록 (거절 후)', '/api/private')).json.items;
  ok('C39', '거절 앞뒤 반대편 자료 건수·내용 같음', bAfter.length === countB0 && aAfter.length === countA0 && JSON.stringify(bAfter) === bSnap && JSON.stringify(aAfter) === aSnap,
    `A ${countA0}→${aAfter.length}, B ${countB0}→${bAfter.length}`);
  const sneak = await req(pa, '본문에 B 사용자를 적어 A 세션으로 저장', '/api/private', { action: 'save', title: '본문에 다른 계정', body: 'x', _uid: 'bob', user_id: 'bob_demo', username: 'bob_demo' });
  const aNow = (await req(pa, 'A 목록 (끼워넣기 후)', '/api/private')).json;
  const bNow = (await req(pb, 'B 목록 (끼워넣기 후)', '/api/private')).json;
  ok('C40', '본문에 다른 계정을 적어도 내 자료로만 저장·조회', sneak.status === 200 && aNow.user.username === 'alice_demo'
    && aNow.items.some((i) => i.id === sneak.json.item.id) && !bNow.items.some((i) => i.id === sneak.json.item.id));
  ok('C36', '계정 2개, 서로 다른 비공개 내용', aNow.items.length !== bNow.items.length && !JSON.stringify(aNow).includes('B 계정 비공개 메모'));
  await req(pa, '끼워넣기 항목 정리', '/api/private', { action: 'delete', id: sneak.json.item.id });

  // C25: 등록 취소 → 안내, 서버 저장 없음
  await pa.click('#pk-logout'); await pa.waitForSelector('#pk-out:not([hidden])');
  await pa.evaluate(() => { navigator.credentials.create = () => Promise.reject(new DOMException('cancelled', 'NotAllowedError')); });
  await pa.fill('#pk-signup [name=username]', 'cancel_demo'); await pa.fill('#pk-signup [name=keyname]', '취소 테스트');
  await pa.click('#pk-signup button'); await pa.waitForTimeout(500);
  const cancelMsg = await pa.textContent('#pk-msg');
  ok('C25', '등록 취소 → 안내 표시', /패스키 등록을 취소했거나 시간이 지났습니다. 서버에는 아무것도 저장되지 않았습니다/.test(cancelMsg), cancelMsg);

  fs.writeFileSync(`${OUT}/evidence.json`, mask(JSON.stringify(evidence, null, 2)));
  fs.writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2));
  let failed = 0;
  for (const [r, id, n, d] of results) { if (r !== '통과') failed++; console.log(`${r}\t${id}\t${n}${d ? '  · ' + d : ''}`); }
  console.log(`\n${results.length - failed}/${results.length} 통과 · 페이지 오류 ${errors.length}`, errors);
  await browser.close();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('검사 실패:', e); process.exit(1); });
