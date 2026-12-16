# T05 고정 검사 10개와 공통 상한 (작업 시작 전 고정)

## 개선할 기능
T03 카드 스튜디오(`card/index.html`)의 템플릿 목록에 **검색과 정렬**을 추가합니다.
- 함수: `card/template-search.js`의 `filterSortTemplates(templates, query, sortKey)` → 새 배열을 돌려줌
- 화면: 템플릿 목록 위에 검색창과 정렬 선택(최근 수정순·이름순)을 두고 목록에 바로 반영

## 실행 방법
브라우저로 `https://clean-soap-p.github.io/Aleph_portfolio/card/tests.html`을 엽니다. (로컬에서는 저장소를 받은 뒤 `card/tests.html`을 브라우저로 엽니다. 설치할 것은 없습니다.)
화면 맨 위 "통과 n / 10"과 표의 PASS/FAIL을 봅니다.

## 고정 입력 데이터
| id | name | text | updatedAt |
|---|---|---|---|
| a | 아침 인사 | 오늘도 / 한 걸음 더 | 2026-12-10T09:00Z |
| b | 공지 카드 | 보안 점검 안내 금요일 18시 | 2026-12-12T09:00Z |
| c | Story Card | 방어전 1,800점 달성 | 2026-12-11T09:00Z |
| d | 가을 공지 | Firewall 점검 | 2026-12-12T09:00Z |

## 고정 검사 10개
| ID | 입력 (query, sortKey) | 관찰 가능한 기대값 (id 순서) |
|---|---|---|
| S01 | `''`, `recent` | `d, b, c, a` (최근 수정순, 같은 시각이면 이름 가나다순) |
| S02 | `'공지'`, `name` | `d, b` |
| S03 | `'story'`, `name` | `c` (영문 대소문자 무시) |
| S04 | `'  공지  '`, `name` | `d, b` (앞뒤 공백 무시) |
| S05 | `'점검'`, `name` | `d, b` (문구에서도 검색) |
| S06 | `'FIREWALL'`, `recent` | `d` |
| S07 | `'없는말'`, `name` | 빈 목록 |
| S08 | `''`, `name` | `d, b, a, c` (Intl.Collator('ko'): 한글 → 영문) |
| S09 | `''`, `name` 호출 뒤 원본 배열 | `a, b, c, d` (원본을 바꾸지 않음) |
| S10 | `''`, `xyz` | `d, b, c, a` (알 수 없는 정렬 키는 최근 수정순) |

## 공통 사용량 상한 (AI A·B 동일)
- 시간 상한: **40분** (각 AI의 시작 기록부터 종료 기록까지)
- 요청 상한: **10회** (학생이 AI에게 보낸 메시지 수)

## 두 AI에 똑같이 줄 최초 요청
> 카드 스튜디오(card/index.html)의 템플릿 목록에 검색과 정렬을 추가해 줘. card/template-search.js의 filterSortTemplates(templates, query, sortKey)를 완성해서 card/tests.html의 고정 검사 10개를 모두 통과시키고, 템플릿 목록 위에 검색창과 정렬 선택(최근 수정순·이름순)을 연결해. card/tests.html과 t05/fixed-tests.md는 고치지 마.
