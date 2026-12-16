# 인수인계 문서 — 템플릿 검색·정렬 (AI A → AI B)

> 개정 1 (AI B 작업 후): 3번 실행 명령에 '파일을 직접 열 수 없는 도구' 안내를 추가했습니다. AI B에게 준 원본은 커밋 5835d90의 이 파일입니다.

**기준 버전 ID:** `502259cfb417580c02f8000486dc47a2c35b9f2a` (저장소 clean-soap-p/Aleph_portfolio, main)
이 문서를 추가한 다음 커밋은 문서만 더하며 코드는 위 버전과 같습니다.

## 1. 목표
카드 스튜디오(`card/index.html`)의 템플릿 목록에 검색과 정렬을 추가한다.
- `card/template-search.js`의 `filterSortTemplates(templates, query, sortKey)`를 완성해 `card/tests.html`의 고정 검사 10개를 모두 PASS로 만든다.
- 템플릿 목록 위에 검색창과 정렬 선택(최근 수정순·이름순)을 두고, 입력할 때마다 목록에 바로 반영한다.

## 2. 현재 상태
- 검색은 완성: 검색어 앞뒤 공백 제거, 영문 대소문자 무시, `name`과 `text` 둘 다에서 찾음. 원본 배열은 바꾸지 않음(`filter`로 새 배열).
- 정렬은 미구현: 지금은 걸러낸 순서를 그대로 돌려준다(함수 안 `TODO(정렬)` 주석 위치).
- 화면 연결은 미구현: `card/index.html`은 아직 이 함수를 불러오지도 쓰지도 않는다.
- 검사 결과: **통과 4 / 10** (PASS: S03, S06, S07, S09 / FAIL: S01, S02, S04, S05, S08, S10)

## 3. 실행 명령
설치할 것은 없다. 저장소를 받은 뒤 브라우저로 연다.
```
git clone https://github.com/clean-soap-p/Aleph_portfolio.git
# 브라우저로 Aleph_portfolio/card/tests.html 열기
# 또는 배포본: https://clean-soap-p.github.io/Aleph_portfolio/card/tests.html
```
화면 맨 위 "통과 n / 10"과 표의 PASS/FAIL을 확인한다. 편집기 화면은 `card/index.html`.

**저장소 파일을 직접 열 수 없는 도구(웹 채팅 AI 등)를 쓸 때:** 아래 Raw 주소의 원문을 그대로 붙여 넣어 받는다. 수정한 파일은 GitHub 웹 편집기(연필 버튼)로 전체를 교체해 커밋한다.
- https://raw.githubusercontent.com/clean-soap-p/Aleph_portfolio/main/card/template-search.js
- https://raw.githubusercontent.com/clean-soap-p/Aleph_portfolio/main/card/index.html

## 4. 통과 검사
S03(영문 대소문자 무시), S06(문구 영문 검색), S07(일치 없음 → 빈 목록), S09(원본 배열 유지).
검사 10개 전체와 기대값은 `t05/fixed-tests.md`.

## 5. 남은 문제
처음 실패하는 검사는 **S01**: 기대 `d,b,c,a`, 실제 `a,b,c,d` (정렬이 없음). 나머지 FAIL(S02, S04, S05, S08, S10)도 모두 정렬이 없어서 생긴다.
- `sortKey === 'name'`: `new Intl.Collator('ko').compare`로 `name` 오름차순 (한글 → 영문 순으로 나옴)
- 그 밖의 모든 값(`'recent'`, `'xyz'` 등): `updatedAt` 최근순(내림차순), 시각이 같으면 `name` 이름순
- 정렬도 원본을 바꾸지 않도록 걸러낸 새 배열(`list`)에서만 정렬한다.

## 6. 다음 작업
1. `card/template-search.js`의 `TODO(정렬)` 자리에 위 규칙의 정렬을 넣고, `card/tests.html`에서 통과 10 / 10을 확인한다.
2. `card/index.html`에 `<script src="template-search.js"></script>`를 넣는다(메인 스크립트보다 앞).
3. 템플릿 목록(`<ul class="tpl" id="tplList">`) 위에 검색 입력(`type="search"`)과 정렬 선택(`<select>`: 최근 수정순 `recent` / 이름순 `name`)을 만든다. 라벨을 붙여 키보드로도 쓸 수 있게 한다.
4. `renderList()`에서 `tpls` 대신 `filterSortTemplates(tpls, 검색어, 정렬키)` 결과를 그린다. 검색 결과가 0개면 "검색 결과가 없습니다"를 보여 준다.
5. 검색어·정렬을 바꿀 때 `renderList()`를 다시 부른다. 불러오기·수정·삭제 버튼은 지금처럼 `data-id`(고유 id)로 찾기 때문에 순서가 바뀌어도 그대로 동작한다.

## 7. 변경 금지 범위
- `card/tests.html`, `t05/fixed-tests.md` (고정 검사·기대값 수정, 검사 삭제, 조건 완화 금지)
- `card/testfiles/`, `t04/` 폴더 전체, `.github/` (다른 과제의 채점 자료)
- 템플릿 저장 형식(localStorage 키 `card-studio-v1`과 필드), JSON 가져오기·내보내기 규칙
