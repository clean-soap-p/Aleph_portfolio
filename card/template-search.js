/* 카드 스튜디오 템플릿 검색·정렬
 * filterSortTemplates(templates, query, sortKey) → 새 배열 (원본은 바꾸지 않음)
 * 규칙은 t05/fixed-tests.md 참고. */
(function (root) {
  'use strict';

  /* 검색: 앞뒤 공백 제거, 대소문자 무시, 이름(name)과 문구(text)에서 찾음 */
  function matches(t, q) {
    if (!q) return true;
    var name = String(t && t.name || '').toLowerCase();
    var text = String(t && t.text || '').toLowerCase();
    return name.indexOf(q) !== -1 || text.indexOf(q) !== -1;
  }

  function filterSortTemplates(templates, query, sortKey) {
    if (!Array.isArray(templates)) return [];
    var q = String(query == null ? '' : query).trim().toLowerCase();
    var list = templates.filter(function (t) { return matches(t, q); });
    // TODO(정렬): sortKey 'name' → Intl.Collator('ko') 이름순,
    //             'recent'·그 밖의 값 → updatedAt 최근순, 같은 시각이면 이름순
    return list;
  }

  root.filterSortTemplates = filterSortTemplates;
})(typeof window !== 'undefined' ? window : globalThis);
