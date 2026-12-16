
/* 카드 스튜디오 템플릿 검색·정렬
 * filterSortTemplates(templates, query, sortKey) → 새 배열 (원본은 바꾸지 않음)
 * 규칙은 t05/fixed-tests.md 참고. */
(function (root) {
  'use strict';

  /* 한국어 이름 정렬 */
  var collator = new Intl.Collator('ko');

  /* 검색: 앞뒤 공백 제거, 대소문자 무시, 이름(name)과 문구(text)에서 찾음 */
  function matches(t, q) {
    if (!q) return true;

    var name = String(t && t.name || '').toLowerCase();
    var text = String(t && t.text || '').toLowerCase();

    return name.indexOf(q) !== -1 || text.indexOf(q) !== -1;
  }

  function compareName(a, b) {
    var nameA = String(a && a.name || '');
    var nameB = String(b && b.name || '');

    return collator.compare(nameA, nameB);
  }

  function compareRecent(a, b) {
    var dateA = Date.parse(a && a.updatedAt || '');
    var dateB = Date.parse(b && b.updatedAt || '');

    // 유효하지 않은 날짜는 가장 오래된 시각으로 처리
    if (!Number.isFinite(dateA)) dateA = 0;
    if (!Number.isFinite(dateB)) dateB = 0;

    // 최근 수정순, 같은 시각이면 이름순
    return (dateB - dateA) || compareName(a, b);
  }

  function filterSortTemplates(templates, query, sortKey) {
    if (!Array.isArray(templates)) return [];

    var q = String(query == null ? '' : query)
      .trim()
      .toLowerCase();

    // filter()로 새 배열을 만들어 원본을 보존
    var list = templates.filter(function (t) {
      return matches(t, q);
    });

    // 이름순이 아니면 최근 수정순
    if (sortKey === 'name') {
      list.sort(compareName);
    } else {
      list.sort(compareRecent);
    }

    return list;
  }

  root.filterSortTemplates = filterSortTemplates;

})(typeof window !== 'undefined' ? window : globalThis);
