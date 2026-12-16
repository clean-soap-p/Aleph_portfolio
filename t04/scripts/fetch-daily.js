'use strict';
/* GitHub Actions에서 하루 한 번 실행: 대구 현재 기온을 조회해 일별 기록(Asia/Seoul 날짜 키)에 저장합니다.
 * 비밀키가 필요 없는 공개 API만 사용합니다. 실패하면 기존 행은 그대로 두고 상태만 stale로 바꿉니다. */
const fs = require('fs');
const path = require('path');
const T04 = require('../adapter.js');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DAILY = path.join(DATA_DIR, 'daily.json');
const MAX_DATES = 2; // 과제 기준: 서로 다른 실제 날짜 기록 정확히 2건

function load() {
  if (!fs.existsSync(DAILY)) return T04.resetState();
  return JSON.parse(fs.readFileSync(DAILY, 'utf8'));
}
function save(st) {
  st.signal = { signal_id: T04.LIVE.signal_id, source_name: T04.LIVE.source_name, source_url: T04.LIVE.source_url, record_timezone: T04.TZ, max_dates: MAX_DATES };
  fs.writeFileSync(DAILY, JSON.stringify(st, null, 2) + '\n');
}

(async () => {
  let st = load();
  const fetchedAt = new Date().toISOString();
  const today = T04.kstDate(fetchedAt);
  const hasToday = st.daily_readings.some(r => r.record_date === today);
  if (hasToday) {
    // 하루 한 번만 기록: 이미 낸 그날 값이 늦게 온 예약 실행으로 바뀌지 않게 합니다.
    console.log(`${today} 기록이 이미 있어 다시 조회하지 않습니다.`);
    return;
  }
  if (!hasToday && st.daily_readings.length >= MAX_DATES) {
    console.log(`이미 서로 다른 날짜 ${MAX_DATES}건이 있어 ${today} 기록을 추가하지 않습니다.`);
    return;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), T04.LIVE.deadline_ms);
  let res, raw;
  try {
    res = await fetch(T04.LIVE.source_url, { signal: ctrl.signal, headers: { accept: 'application/json' } });
  } catch (e) {
    clearTimeout(timer);
    const code = e.name === 'AbortError' ? 'timeout' : 'offline';
    save(T04.applyError(st, code, { virtual_now: fetchedAt, detail: String(e.message || e) }));
    console.log('조회 실패:', code); return;
  }
  clearTimeout(timer);
  const httpCode = T04.classifyHttp(res.status);
  if (httpCode) {
    const ra = res.headers.get('retry-after');
    save(T04.applyError(st, httpCode, { virtual_now: fetchedAt, retry_after_seconds: ra ? Number(ra) : null, detail: 'HTTP ' + res.status }));
    console.log('조회 실패:', httpCode, res.status); return;
  }
  const text = await res.text();
  try {
    raw = JSON.parse(text);
    const reading = T04.normalizeOpenMeteo(raw, fetchedAt);
    const rawRel = `data/raw/${reading.record_date}.json`;
    fs.mkdirSync(path.join(DATA_DIR, 'raw'), { recursive: true });
    fs.writeFileSync(path.join(__dirname, '..', rawRel), JSON.stringify({ fetched_at: fetchedAt, http_status: res.status, request_url: T04.LIVE.source_url, body: raw }, null, 2) + '\n');
    st = T04.applySuccess(st, reading, { id_prefix: 'live', raw_file: rawRel });
    save(st);
    console.log(`저장: ${reading.record_date} ${reading.normalized_value}${reading.unit} (${st.last_run.row_action}), 행 ${st.daily_readings.length}건`);
  } catch (e) {
    save(T04.applyError(st, 'schema_error', { virtual_now: fetchedAt, detail: String(e.message || e) }));
    console.log('형식 오류:', e.message);
  }
})();
