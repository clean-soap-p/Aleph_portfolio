/* 대구 기온 정보판 — live·replay 공통 저장 계층
 * GitHub Actions(Node)와 브라우저가 같은 함수로 정규화·일별 저장·오류 처리를 합니다.
 * 상태 전이는 ALEPH T04 공개 참조 코드(adapter-reset.example.js)와 같은 규칙을 따릅니다. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.T04 = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var NORMALIZED_KEYS = ['signal_id', 'normalized_value', 'unit', 'source_name', 'source_url', 'source_time', 'fetched_at', 'record_timezone', 'record_date'];
  var ERROR_CODES = ['timeout', 'auth', 'rate_limit', 'offline', 'schema_error'];
  var TZ = 'Asia/Seoul';

  /* 실제 원천: Open-Meteo 예보 API, 대구 현재 기온 */
  var LIVE = {
    signal_id: 'daegu-temperature-2m',
    source_name: 'Open-Meteo 예보 API · 대구 현재 기온(지상 2m)',
    source_url: 'https://api.open-meteo.com/v1/forecast?latitude=35.8714&longitude=128.6014&current=temperature_2m&timezone=Asia%2FSeoul',
    deadline_ms: 8000
  };

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function kstDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) throw new TypeError('fetched_at must be a valid ISO-8601 date-time');
    var parts = new Intl.DateTimeFormat('en', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
    var by = {}; parts.forEach(function (p) { by[p.type] = p.value; });
    return by.year + '-' + by.month + '-' + by.day;
  }

  function validateNormalizedReading(r) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) throw new TypeError('normalized reading must be an object');
    var a = Object.keys(r).sort(), e = NORMALIZED_KEYS.slice().sort();
    if (a.length !== e.length || a.some(function (k, i) { return k !== e[i]; })) throw new TypeError('normalized reading keys must be exactly: ' + NORMALIZED_KEYS.join(', '));
    if (typeof r.signal_id !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/.test(r.signal_id) || r.signal_id.length > 100) throw new TypeError('signal_id is invalid');
    if (typeof r.normalized_value !== 'number' || !isFinite(r.normalized_value)) throw new TypeError('normalized_value must be a finite number');
    ['unit', 'source_name'].forEach(function (f) { if (typeof r[f] !== 'string' || r[f].trim() === '') throw new TypeError(f + ' must be a non-empty string'); });
    var u; try { u = new URL(r.source_url); } catch (x) { throw new TypeError('source_url must be an absolute URL'); }
    if (u.protocol !== 'https:') throw new TypeError('source_url must use HTTPS');
    if (r.source_time !== null && isNaN(new Date(r.source_time).getTime())) throw new TypeError('source_time must be a valid date-time or null');
    if (isNaN(new Date(r.fetched_at).getTime())) throw new TypeError('fetched_at must be a valid date-time');
    if (r.record_timezone !== TZ) throw new TypeError('record_timezone must be Asia/Seoul');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.record_date) || r.record_date !== kstDate(r.fetched_at)) throw new TypeError('record_date must be the Asia/Seoul date derived from fetched_at');
    return true;
  }

  function resetState() {
    return { schema_version: 'aleph-t04-evaluation-state-v1', daily_readings: [], current_reading: null, status: null, last_delta: null,
             last_comparison: { state: 'insufficient', direction: null, magnitude: null, unit: null }, last_run: null, sequence: 0 };
  }

  function comparisonFor(rows, cur) {
    var prev = rows.filter(function (r) { return r.signal_id === cur.signal_id && r.record_date < cur.record_date; })
                   .sort(function (a, b) { return b.record_date.localeCompare(a.record_date); })[0];
    if (!prev) return { state: 'insufficient', direction: null, magnitude: null, unit: null, signed: null, previous_date: null };
    if (prev.unit !== cur.unit) return { state: 'unit_mismatch', direction: null, magnitude: null, unit: null, signed: null, previous_date: prev.record_date };
    var s = Math.round((cur.normalized_value - prev.normalized_value) * 1000) / 1000;
    return { state: 'comparable', direction: s > 0 ? 'increase' : s < 0 ? 'decrease' : 'unchanged', magnitude: Math.abs(s), unit: cur.unit, signed: s, previous_date: prev.record_date };
  }

  /* 같은 signal_id + record_date는 갱신, 새 날짜는 새 행 */
  function applySuccess(input, reading, meta) {
    meta = meta || {};
    validateNormalizedReading(reading);
    var st = clone(input);
    var idx = -1;
    for (var i = 0; i < st.daily_readings.length; i++) if (st.daily_readings[i].signal_id === reading.signal_id && st.daily_readings[i].record_date === reading.record_date) { idx = i; break; }
    var ex = idx >= 0 ? st.daily_readings[idx] : null;
    var row = { record_id: ex ? ex.record_id : (meta.id_prefix || 'rec') + '-' + reading.signal_id + '-' + reading.record_date,
                signal_id: reading.signal_id, record_date: reading.record_date, normalized_value: reading.normalized_value, unit: reading.unit,
                first_fetched_at: ex ? ex.first_fetched_at : reading.fetched_at, last_fetched_at: reading.fetched_at,
                update_count: ex ? (ex.update_count || 1) + 1 : 1, reading: clone(reading) };
    if (meta.raw_file) row.raw_file = meta.raw_file;
    if (idx >= 0) st.daily_readings[idx] = row; else st.daily_readings.push(row);
    st.daily_readings.sort(function (a, b) { return a.record_date.localeCompare(b.record_date); });
    st.current_reading = clone(reading);
    st.status = { freshness: 'fresh', error_code: 'none' };
    st.last_comparison = comparisonFor(st.daily_readings, row);
    st.last_delta = st.last_comparison.magnitude;
    st.sequence += 1;
    st.last_run = { fixture_id: meta.fixture_id || null, at: meta.virtual_now || reading.fetched_at, outcome: 'success', error_code: 'none', retry_after_seconds: null, row_action: ex ? 'updated' : 'inserted' };
    return st;
  }

  /* 실패: 마지막 정상값과 행은 그대로, 상태만 stale */
  function applyError(input, code, meta) {
    meta = meta || {};
    if (ERROR_CODES.indexOf(code) === -1) throw new TypeError('unsupported error code: ' + code);
    var st = clone(input);
    st.status = { freshness: 'stale', error_code: code };
    st.sequence += 1;
    st.last_run = { fixture_id: meta.fixture_id || null, at: meta.virtual_now || null, outcome: 'error', error_code: code,
                    retry_after_seconds: meta.retry_after_seconds == null ? null : meta.retry_after_seconds, detail: meta.detail || null };
    return st;
  }

  /* 합성 fixture 재생 */
  function runFixture(input, fx) {
    var h = fx.transport.headers || {};
    var meta = { fixture_id: fx.fixture_id, virtual_now: fx.virtual_now, id_prefix: 'demo', retry_after_seconds: h['retry-after'] ? Number(h['retry-after']) : null };
    var t = fx.transport;
    if (t.mode === 'timeout' || (t.delay_ms != null && t.deadline_ms != null && t.delay_ms > t.deadline_ms)) return applyError(input, 'timeout', meta);
    if (t.mode === 'offline') return applyError(input, 'offline', meta);
    if (t.status === 401 || t.status === 403) return applyError(input, 'auth', meta);
    if (t.status === 429) return applyError(input, 'rate_limit', meta);
    if (t.status >= 200 && t.status < 300) {
      try { return applySuccess(input, fx.payload, meta); } catch (x) { meta.detail = String(x.message || x); return applyError(input, 'schema_error', meta); }
    }
    return applyError(input, 'schema_error', meta);
  }

  /* 실제 원천 응답 → 정규화 형식 */
  function normalizeOpenMeteo(raw, fetchedAtIso) {
    if (!raw || typeof raw !== 'object' || !raw.current || !raw.current_units) throw new TypeError('응답에 current 또는 current_units가 없습니다');
    var v = raw.current.temperature_2m, unit = raw.current_units.temperature_2m, t = raw.current.time, off = raw.utc_offset_seconds;
    if (typeof v !== 'number' || !isFinite(v)) throw new TypeError('current.temperature_2m이 숫자가 아닙니다');
    if (typeof unit !== 'string' || !unit) throw new TypeError('current_units.temperature_2m이 없습니다');
    if (typeof t !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(t) || typeof off !== 'number') throw new TypeError('current.time 또는 utc_offset_seconds 형식이 바뀌었습니다');
    var localMs = Date.parse(t + ':00Z');
    var sourceIso = new Date(localMs - off * 1000).toISOString();
    return { signal_id: LIVE.signal_id, normalized_value: v, unit: unit, source_name: LIVE.source_name, source_url: LIVE.source_url,
             source_time: sourceIso, fetched_at: fetchedAtIso, record_timezone: TZ, record_date: kstDate(fetchedAtIso) };
  }

  /* HTTP 결과 → 오류 코드 (live에서도 같은 분류) */
  function classifyHttp(status) {
    if (status === 401 || status === 403) return 'auth';
    if (status === 429) return 'rate_limit';
    if (status >= 200 && status < 300) return null;
    return 'schema_error';
  }

  return { NORMALIZED_KEYS: NORMALIZED_KEYS, ERROR_CODES: ERROR_CODES, TZ: TZ, LIVE: LIVE, kstDate: kstDate,
           validateNormalizedReading: validateNormalizedReading, resetState: resetState, comparisonFor: comparisonFor,
           applySuccess: applySuccess, applyError: applyError, runFixture: runFixture, normalizeOpenMeteo: normalizeOpenMeteo, classifyHttp: classifyHttp };
});
