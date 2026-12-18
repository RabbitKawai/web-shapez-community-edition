# Verification queue

Use VERIFIED for the specific checks named below. Production and physical-device evidence are separate.

- VERIFIED P0 Reject malformed imports, roll back deletes and imports, and prevent automatic eviction at 30 saves.
- VERIFIED P0 Interrupt real autosave, retry, reject stale tab writes, export and reimport recovery data, preserve unrelated renames and refuse to replace an unreadable index.
- VERIFIED P0 Reload a synthetic upgraded factory and compare persisted belt, ejector, processor and constant-signal fields before the first tick. Test four-decimal save precision.
- VERIFIED P0 Prototype with Desktop CE (fb1717a6, Electron 37.6.1): optional version-1010 extension restores partial input, active charge and blocked outputs on web and reproduces a 40-tick processor trace. Desktop loads the file but drops the extension on resave. The resulting file reimports on web with CE defaults.
- VERIFIED P0 Review new version 1011 in disposable builds. Legacy import and atomic first-save migration, rejection of missing extension/future version, 40-tick web processor trace and explicit 1010 conversion passed. Unmodified Desktop CE rejects 1011 after registering a phantom slot and can evict the oldest save at capacity (30 synthetic saves tested). The production format decision and implementation are deferred pending the conditions below.
- VERIFIED P1 Compare per-tick positions, spacing, flow, block/release, upgrades and curved path edits. The mixed A/B speed reuse candidate was not retained.
- VERIFIED P2–P3 Verify pixels and profile connected production and changing wires.
- VERIFIED P4 Run 60 minutes with automatic saves. Inspect heap, buffers, DOM and throughput, then verify the final save on reload.
- VERIFIED P4 Test map travel, viewport changes, 24-belt placement/removal and eight alternating resumes in a separate lifecycle test.
- VERIFIED P4 Windowed Chromium 160 on Xvfb/Xfwm recorded actual hidden/visible events, 7,802 ticks and one autosave over 130 seconds hidden, and successful connected-factory reload. See PROGRESS.md for the focus-emulation workaround and limits.
- VERIFIED P4 Extend to 32 resumes. Last eight post-GC samples ranged from 8.65 to 8.68 MB. See PROGRESS.md for limitations.
- VERIFIED P5–P6 Verify portrait, landscape, viewport changes and extreme GUI scales in Chromium and WebKit.
- BLOCKED P5 Physical iOS/iPadOS Safari testing needs Apple devices.
- DEFERRED N4500 Chromebook is available to the user, but access and benchmark execution are currently unavailable. Run the physical-device measurements when the user can operate the device.
- VERIFIED P7 Inspect public source access and asset notices. See docs/cloudflare-deployment.md for gaps.
- DEFERRED P7 Rechecked the served commit and LICENSE, asset provenance and bundled dependency notices. The soundtrack's official license notice reserves rights, and the grant for the modified web distribution is unconfirmed. The user deferred soundtrack permission confirmation. Verify permissions before requesting the separate public-release approval.

## 웹 포팅 완성도 개선 분류 (2026-12-18)

기준은 기존 CE 동작·저장 호환성, 실제 플레이 안정성, 저사양 기기에서의 지속 성능 및 모바일 사용 가능성이다. `필요` 목록은 다음 작업 순서이며, `판단 보류` 목록은 결정에 필요한 근거를 명시한다. 성능 변경은 [벤치마크 기준](docs/web-performance-benchmark.md)과 픽셀·틱 회귀 검증을 충족해야 한다. 기존 완료 근거와 이번 검증 결과는 [PROGRESS.md](PROGRESS.md)에 있다.

### 1. 필요

- [ ] **안정성 · P0** 저장 가져오기 검증 강화. 현재 `verifyLogicalErrors()`는 구성 요소 검증 중심이다. 건물 코드, 좌표·회전, 엔티티 참조, 벨트 경로 및 압축 해제 시 자원 사용을 검증하고, 실패 시 기존 파일과 인덱스가 바뀌지 않는지 확인한다. 모드 메타데이터를 표시하는 `checkForModDifferences()`의 HTML/URL 처리도 검토한다. 대형 공장을 포함한 정상 CE 1010 파일의 가져오기·내보내기 호환을 회귀 검증한다.
- [ ] **안정성 · P0** 압축/해제 Worker 및 저장 작업 실패 복구. Worker 응답 없이 종료되는 상황, `messageerror`, 요청 실패 및 저장 중 탭 종료를 재현하고 유한 시간 내 오류 안내·재시도·복구 내보내기가 동작하는지 검증한다. 실제 이전 저장의 보존 및 중복 처리 여부를 바이트 단위로 검사한다.
- [ ] **안정성 · P0** 브라우저 저장 공간 관리·복구. IndexedDB 열기/트랜잭션 실패, 공간 부족, 접근 불가한 인덱스에서 개별 저장 복구, 휴대기기 파일 선택 취소·다운로드를 검증한다. 영구 저장 권한과 사용자 안내의 필요성을 브라우저별로 확인한다.
- [ ] **안정성 · P4** 실제 페이지 수명주기 확대. 이번 창 모드 탭 전환 이후 모바일 백그라운드 강제 종료, 시스템 절전 및 탭 폐기 후 재개를 검사한다. 마지막 정상 저장 복구, 입력 상태 초기화, 고정 틱 중복 실행 방지 및 자동 저장 재시도를 확인한다.
- [ ] **모바일 · P5** 실제 iPhone/iPad Safari에서 portrait/landscape, 주소창 높이 변화, 홈 화면·노치 영역, 파일 가져오기/내보내기, 오디오 재생, 저장/재개를 확인한다. 현재 실제 Apple 기기 확보가 필요하다.
- [ ] **모바일 · P5–P6** 키보드 없이 기본·후반 게임 기능을 완료할 수 있는지 검사한다. 벨트/일반 건물 배치·회전·삭제, 청사진·영역 선택, 마커, 와이어 층과 신호 설정, 긴 터치·핀치 중 취소, 터치↔마우스 전환, 한국어 HUD/대화상자를 포함한다. 터치 대상 크기, 겹침, 안전 영역과 화면 키보드 영향을 측정하여 재현된 문제를 수정한다.
- [ ] **성능 · P1–P3** N4500 Galaxy Chromebook 2 360(4 GB, 2560×1600)에서 실제 기기 기준선을 수집한다. 일반 및 대형 공장, native 해상도와 사용자가 선택한 제한 각각 3회 이상 측정한다. 프레임 P95, FPS, 실제 시간 대비 시뮬레이션 시간, 메모리와 저장 지연을 기록하고 적정 공장에서 30 FPS 목표를 확인한다.
- [ ] **성능 · P2–P4** 와이어 층·복합 논리 회로, 여러 자원 채굴·연결 생산, 카메라 이동 및 높은 표시 밀도를 포함한 반복 가능 시나리오를 추가한다. 대형 저장에서 저장 지연과 최대 메모리도 측정한다. 각 시나리오에서 출력·신호 상태와 픽셀 결과를 비교한 후 측정된 병목을 개선한다.
- [ ] **검증 · P5–P6** WebKit에서 저장 실패/가져오기/복구 및 모바일 실제 조작을 자동 검증하도록 현재 레이아웃 테스트를 확대한다. Chromium의 기존 29개 스모크와 두 엔진의 극단 GUI 배율 회귀 검증을 유지한다.
- [ ] **배포 · P7** 공개 빌드와 동일 SHA의 소스, GPL/OFL 및 번들된 의존성 고지, 그림·음원·효과음 등 에셋 권한을 확인한다. 승인 후 승인된 방식으로 소스 다운로드를 제공하고 로그아웃 환경에서 내려받아 빌드할 수 있는지 검증한다. 실제 서비스의 SHA, 스모크 결과, 이전 빌드로 되돌리는 절차를 기록한다.
- [ ] **CI · 빌드** 작업 브랜치에서도 동일 Node 22/Playwright 버전의 검증을 유지하고, 생성된 모든 JS 청크에서 벤치마크 코드 제거 여부와 릴리스 에셋·라이선스 고지를 검사한다. `upload-artifact@v4`의 Node 20 경고 및 벤치마크 워크플로의 Playwright 버전 불일치를 검토한다. [Actions 50265493459](https://github.com/RabbitKawai/web-shapez-community-edition/actions/runs/50265493459)는 테스트 성공 후 아티팩트 저장 한도 초과로 실패했다. 사용자 결정에 따라 기존 자료를 보존하고, 저장 한도가 확보되면 업로드를 재검증한다.

### 2. 판단 보류

- **가공기 일시 상태 저장 확장(P0)**. 1011 이행 후보 검토를 완료했다. 1010 읽기 호환, 저장 성공 전 기존 파일 보존, 인덱스 버전 1002 유지, 모든 가공기·입출력 항목·슬롯·큐·유한 시간 값 검증이 필요하다. 원본 Desktop CE는 1011 가져오기 거부 중 기존 저장을 삭제할 수 있으므로 별도 웹 저장 확장자와 `CE 1010 호환 내보내기`를 제공하고 상태 유실을 한/영문으로 알리는 설계를 구현·검증해야 한다. 기존 웹 저장의 롤백 방식과 원본 CE와의 안전한 교환을 승인한 후 실제 형식 변경을 결정한다.
- **추가 렌더러/캔버스 최적화와 OffscreenCanvas 또는 Worker 렌더링**. 실제 N4500 및 와이어/고밀도 프로파일에서 병목과 순이득이 확인되면 재검토한다. CE 픽셀, 입력 순서, 60 Hz 등 설정별 고정 틱과 원래 룰이 모두 유지되어야 한다.
- **장기 저속 메모리 증가 개선**. 32회 재개에서 마지막 8개 post-GC 샘플은 8.65–8.68 MB였다. 더 긴 반복과 실제 장치의 총 메모리·버퍼 계측에서 누적 문제가 재현될 때 누수 수정 범위를 결정한다.
- **PWA/오프라인 사용, 설치형 UI**. 실제 오프라인 필요성과 업데이트 시 서로 다른 JS 청크가 혼용되지 않는 캐시 정책, 기존 IndexedDB 범위의 보존 여부를 검증한 뒤 결정한다.
- **Firefox 및 기타 브라우저 범위 확대**. 실제 사용자/기기 수요, 저장·그래픽·터치 호환성 및 유지 비용을 확인한 뒤 지원 범위와 CI 추가 여부를 결정한다.
- **압축 Worker 재사용, 맵 및 엔티티 자료구조 개편**. 대형 저장의 최대 메모리, 병목 프로파일 및 반복 측정 후 결정한다. 현재의 압축 형식과 결정론을 유지하는 비교 후보만 검증한다.
- **계정/클라우드 저장**. 현재 프로젝트 정책상 보류한다. 별도의 동기화·충돌·접근 정책과 승인이 필요하다. GUI/기기 성능 설정은 계속 브라우저 로컬에 둔다.

### 3. 불필요

- **벨트 속도 공유 후보 재적용**. 기존 반복 A/B에서 4× 부하의 일관된 개선이 확인되지 않아 제외했다. 현재 측정 결과로 재적용할 근거가 없다.
- **FPS를 위한 틱 생략, 시뮬레이션 속도 저하 또는 생산 규칙 변경**. CE 플레이 동등성과 충돌한다.
- **저사양 기기에서 강제 렌더 해상도 제한 또는 통합 프리셋 재도입**. 해상도 제한은 사용자 선택이며 캐시·메뉴 애니메이션 설정은 독립적으로 유지한다.
- **전체 UI/텍스처 재디자인 또는 대규모 엔진 재작성**. 웹 포팅 안정화에는 CE 시각 디자인과 동작을 유지하는 표적 수정이 적절하다.
- **웹 퍼즐 DLC 재활성화 및 이전 Worker 재생성**. 현재 웹 포팅 정책과 배포 구조에서 제외한다.
- **시뮬레이션 정확도나 실제 장치 성능을 증명하기 위한 헤드리스 FPS 단일 값 강제 CI 게이트**. 현재 회귀 검증은 결정론과 픽셀 일치에 근거하며, 장치 성능 기준은 장치에서 먼저 측정한다.
