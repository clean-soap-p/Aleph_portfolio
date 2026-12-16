# T04 대구 기온 정보판

- 실제 원천: Open-Meteo 예보 API의 대구 현재 기온(지상 2m). 비밀키가 필요 없는 공개 API입니다.
- 일별 기록: GitHub Actions(`.github/workflows/t04-daily.yml`)가 하루 한 번 조회해 `data/daily.json`에 Asia/Seoul 날짜를 키로 저장합니다. 원본 응답은 `data/raw/날짜.json`에 남깁니다. 그날 기록이 이미 있으면 다시 조회하지 않습니다(예약 실행이 늦게 돌아도 남긴 값이 바뀌지 않게).
- 공통 저장 계층: `adapter.js` (Actions와 화면이 같은 함수 사용)

## 합성 fixture 출처
`fixtures/aleph-t04/` 폴더: **ALEPH T04 공개 합성 fixture, 원본 그대로** (package_id `aleph-t04-real-information-board-public-contract-v2`). 내용을 수정하지 않았으며 `asset-manifest.json`의 SHA-256과 일치합니다. fixture의 날짜(2026-08-24, 2026-08-25)는 합성 시계이며 실제 일별 기록(`data/`)과 저장 위치를 분리했습니다.
