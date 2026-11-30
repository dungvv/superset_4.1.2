# Runbook: Migrate Superset custom 4.1.2 → 6.1.0

> Lập ngày 2026-11-29. Baseline custom: nhánh `dungvv` (repo `dungvv/superset_4.1.2`), dựa trên upstream tag **4.1.2** (không phải 4.2.1).
> Đích: upstream tag **6.1.0**. Số liệu diff lấy từ `git diff 4.1.2 HEAD` và `git show 6.1.0:<path>`; chưa build/chạy thử 6.1.0.

## 0. Tóm tắt

- Diff custom so với upstream 4.1.2: **268 file, +23.7k / −1k dòng**. Không có Alembic migration custom → metadata DB nâng cấp bằng `superset db upgrade` chuẩn của upstream.
- Không thể "copy đè file 4.1.2 vào image 6.1.0" như `Dockerfile.custom` đang làm: mọi file core bị override đều đã đổi ở 6.1.0, 36 file frontend không còn ở đường dẫn cũ (JSX→TSX, chuyển vào `packages/superset-ui-core`).
- Cách làm: **tạo nhánh mới từ tag 6.1.0, port từng tính năng thành commit riêng**, build image từ `Dockerfile` của 6.1.0 (stage `lean` + Chromium + LibreOffice), chạy song song với hệ thống cũ trên **bản sao** metadata DB, rồi cutover.
- Ước lượng: 15 tính năng backend + 20 nhóm frontend + 2 plugin mới. Phần nặng nhất: Alerts & Reports (`execute.py` +1472 dòng, SMS Alert, Send now, tab), time-filter plugin (moment→dayjs), quyền Alpha/Gamma.

## 1. Breaking changes upstream ảnh hưởng tới custom

| Thay đổi (version, PR) | Ảnh hưởng |
|---|---|
| React 16→17, antd 4→5, moment→dayjs (5.0/6.0) | Viết lại plugin time-filter, AlertReportModal, Select, menu Download |
| `t`/`styled`/theme chuyển sang `@apache-superset/core/{translation,theme}`; theme token mới (`sizeUnit`, `colorText`, `fontFamily`) thay `gridUnit`, `colors.*`, `typography.*` | Mọi plugin/component custom phải đổi import |
| Menu dùng mảng `MenuItem[]` (hook `useDownloadMenuItems`) thay `<Menu.Item>` | Download Word / Excel phải viết lại dạng item |
| `from superset import app` bị bỏ | Đổi sang `flask.current_app` trong `execute.py`, `alert.py`, `email.py`, `query_context_processor.py`, `models/helpers.py`, `charts/schemas.py`, `scheduler.py` |
| `THUMBNAIL_EXECUTE_AS`/`ALERT_REPORTS_EXECUTE_AS` → `*_EXECUTORS`; `THUMBNAIL_SELENIUM_USER` bị bỏ; `get_executor(executors, model, current_user)` (5.0 #31844) | Sửa `tasks/report_export.py:93`, `execute.py` (4 chỗ), config |
| `md5_sha_from_dict` → `hash_from_dict`, mặc định SHA-256 (6.1 #35621) | Sửa `dashboards/api.py` (cache key export_report); cache thumbnail cũ mất hiệu lực |
| FAB 5.0; List Users/Roles là trang React (6.0 #32432) | Template FAB override (`fab_overrides/*`, `list_search.py`, `role_dashboards.py`) hết tác dụng; retest `superset_custom_auth.py` |
| Docker: Python 3.11 trên Debian trixie, `uv pip`, `INCLUDE_CHROMIUM=false` mặc định, không build translations mặc định (5.0/6.0) | Dockerfile custom mới (mục 4) |
| `APP_NAME`, `CUSTOM_FONT_URLS`, `THEME_OVERRIDES` → `THEME_DEFAULT.token` (6.0/6.1) | Branding/logo qua theme |
| `flask-cors` 6.0.2 trong base | Bỏ pin `flask-cors==4.0.0` ở `docker/requirements-local.txt` |
| Upstream có sẵn chọn tab cho report (`ALERT_REPORT_TABS`, `extra.dashboard.anchor`) | Trùng với custom `extra.dashboard_tabs` (chọn nhiều tab) → phải quyết định |
| Upstream đã có auto-refresh pause khi tab ẩn, fix render-loop `DashboardContainer`, merge `chartsInScope` | Có thể bỏ một phần patch custom (kiểm chứng trước) |

## 2. Danh mục custom và chiến lược port

Ký hiệu: **Copy** = file mới, chép sang rồi sửa import · **Re-apply** = patch nhỏ, áp lại tay · **Rewrite** = file đích đổi nhiều, viết lại trên code 6.1.0 · **Drop** = upstream đã có / không còn dùng. Effort S < 0.5 ngày, M 1–3 ngày, L > 3 ngày.

### 2.1 Backend

| # | Tính năng | File chính | Chiến lược | Effort | Lưu ý |
|---|---|---|---|---|---|
| B1 | Xuất Word/Excel/PDF theo template (sync + async) | mới: `dashboards/{word_export,excel_export,report_context,report_screenshot}.py`, `tasks/report_export.py`, `utils/filename_utils.py`; patch: `dashboards/api.py`, `utils/pdf.py` | Copy + re-apply 3–4 endpoint vào `api.py` | M | `hash_from_dict`; `get_executor` mới; thêm `superset.tasks.report_export` vào `CeleryConfig.imports`; cần playwright + soffice + font |
| B2 | Send now (bulk, `as_of_date`, `filter_date`) | `commands/report/execute.py`, `reports/{api,schemas}.py`, `tasks/scheduler.py`, `constants.py` | Rewrite | L | Rủi ro cao nhất; `scheduler.py` 6.1 có `execute_task` mới |
| B3 | Ảnh chụp theo từng tab | `execute.py`, `commands/report/create.py`, `reports/types.py` | Rewrite / hoặc chuyển sang `anchor` upstream | M | Xem quyết định D2 |
| B4 | PDF report có header/footer/logo, đính kèm zip, tên file/subject | `utils/pdf.py`, `reports/notifications/{email,base}.py` | Copy `pdf.py`, re-apply `email.py` | M | Kiểm tra với `SCREENSHOT_TILED_ENABLED` |
| B5 | SMS Alert | mới: `reports/notifications/sms.py`, `utils/sms.py`, `views/alerts.py` (`/smsalert`); patch enum + validate trong ~7 file `commands/report/*`, `reports/models.py` | Copy + re-apply | M | Không cần migration (`String(50)`); bỏ hardcode IP trong `utils/sms.py` sang config |
| B6 | Upload File (đối soát VPG) | mới: `upload_file/*`, `views/upload_file.py`, `security/role_upload_file.py`; hook: `initialization/__init__.py`, `views/base.py` | Copy + re-apply 3 hook | M | Bảng Oracle DWH do DBA tạo, giữ nguyên |
| B7 | Quyền Alpha/Gamma/owner | `security/manager.py`, `dashboards/filters.py`, `commands/dashboard/update.py`, `views/core.py` | Re-apply tay | M | Bảo mật: retest DASHBOARD_RBAC, embedded, Drill to Detail |
| B8 | Đăng nhập qua API đối tác | `superset_custom_auth.py` | Copy + retest | S–M | FAB 5; cấu hình wiring nằm trong `superset_config.py` prod (không có trong git) |
| B9 | Tùy biến FAB List Users/Roles | `security/{list_search,role_dashboards}.py`, `templates/superset/fab_overrides/*` | Drop (hoặc viết lại React) | M–L | Xem D4 |
| B10 | Xuất CSV/Excel của chart (tên file, logo, format số) | `charts/data/api.py`, `common/query_context_processor.py`, `utils/{excel,csv}.py`, `views/base.py` | Rewrite | M | 6.1 đã mặc định `utf-8-sig`; giữ `quote_formulas` của upstream; xóa `print` debug |
| B11 | Jinja params so sánh kỳ (`time_range_params`, `current/comparison_*_date`), Oracle TIMESTAMP | `models/helpers.py`, `charts/schemas.py`, `constants.py` | Re-apply | S–M | Đi cặp với F-core-query (mục 2.3) |
| B12 | Screenshot retry/timeout, chiều cao động | `utils/webdriver.py` | Kiểm tra trước, có thể Drop | M | 6.1 có tiled screenshot + timeout mới |
| B13 | Validate RLS clause | mới `commands/security/rls_clause.py` + hook | Copy + re-apply | S | |
| B14 | DAO dashboard: giữ `refresh_frequency`, re-mint id native filter khi copy | `daos/dashboard.py` | Re-apply | S | |
| B15 | Video wall, `periodic_reload_config` | `views/core.py`, `templates/superset/video_wall.html`, `dashboards/api.py` | Re-apply | S | Cần `SESSION_COOKIE_SAMESITE=None` + HTTPS |

### 2.2 Frontend (`superset-frontend/src`)

| # | Tính năng | File 6.1.0 đích | Chiến lược | Effort |
|---|---|---|---|---|
| F1 | Download as Word | `menu/DownloadMenuItems/index.tsx` (hook), `Header/useHeaderActionsDropdownMenu.tsx` | Copy logic chụp, đóng gói thành hook, thêm item `{key:'word'}`; kiểm lại selector tab/chart trên DOM 6.x | M |
| F2 | Download as Excel (template) | như F1 | Như F1 | S |
| F3 | Fix scope native filter | `util/activeAllDashboardFilters.ts`, `getFormDataWithExtraFilters.ts`, `actions/nativeFilters.ts` | **Tái hiện bug trên 6.1 trước**, chỉ port phần còn lỗi (ép `Number()`, đưa scope vào cache key) | M |
| F4 | Fix render loop #185 | `DashboardContainer.tsx` | Drop (upstream đã fix) | — |
| F5 | Auto-refresh | `Header/index.tsx`, `actions/autoRefresh.ts` | Phần lớn Drop; giữ "luôn lưu refresh frequency" + giới hạn stagger nếu còn cần | M |
| F6 | Chặn ghi nhầm dashboard + sanitize metadata | `dashboardState.ts`, `dashboardInfo.ts`, `PropertiesModal`, `DashboardPage.tsx` | Copy util, chèn lại guard tại mọi chỗ PUT `json_metadata`; rà allowlist key với 6.1 | M |
| F7 | Eager tab, khôi phục tab sau reload, reload kiosk | `gridComponents/Tabs/Tabs.tsx` (items API), `hydrate.ts`, `DashboardPage.tsx` | Copy util + `forceRender` qua context | M |
| F8 | SMS Alert UI | `AlertReportModal.tsx`, `NotificationMethod.tsx`, `routes.tsx`, list/log pages | Rewrite trên modal mới | L |
| F9 | Chọn nhiều tab, gửi zip | `AlertReportModal.tsx`, `ReportModal` | Theo quyết định D2 | M–L |
| F10 | Send now modal + ListView giữ selection qua trang | `AlertReportList`, `components/ListView/*` | Copy modal (sửa import antd5), re-apply ListView | M |
| F11 | Cron "mỗi N phút/giờ" | `AlertReportCronScheduler.tsx` | Re-apply | S |
| F12 | Log hiển thị giờ VN | `ExecutionLogList` | Rewrite với `dayjs.tz` | S |
| F13 | Quyền Alpha/owner (UI) | `util/permissionUtils.ts` (không đổi upstream), `explore/SaveModal.tsx`, `DatasourceControl/index.tsx`, `DatasetList` | Re-apply | S |
| F14 | Select UX | `packages/superset-ui-core/src/components/Select/*` | Rewrite | M |
| F15 | Popup render vào `document.body` | filter bar, TimeColumn, TimeGrain, DateFilterLabel | Tái hiện rồi re-apply | S |
| F16 | Conditional formatting Top N / Bottom N | `ConditionalFormattingControl.tsx`, `FormattingPopoverContent.tsx` + chart-controls | Rewrite | M |
| F17 | Trang Upload File | `pages/UploadFile/*`, `views/routes.tsx` | Copy, đổi import (`@superset-ui/core/components`, dayjs) | M |
| F18 | CSS select2 cho trang FAB | — | Drop | S |

### 2.3 Plugin và package dùng chung

| # | Thành phần | Chiến lược | Effort |
|---|---|---|---|
| P1 | `plugin-chart-kpi-line` (mới) | Copy; đổi import `t`/`styled`; `theme.colors.grayscale.dark1`→`colorText`, `typography.families.sansSerif`→`fontFamily`; peer React ^17; tsconfig theo mẫu `plugin-chart-handlebars` 6.1 | M |
| P2 | `plugin-chart-time-filter` (mới) | Copy; moment→dayjs (~15 chỗ); `Select`/`DatePicker` từ `@superset-ui/core/components`; `gridUnit`→`sizeUnit`; test lại biên tuần/quý | M–L |
| P3 | superset-ui-core `query/*` (extras keys) | Re-apply nguyên văn | S |
| P4 | Number format `.1k/.2k` | Copy factory + re-apply 2 hunk registry | S |
| P5 | `getColorFormatters` Top N | Hand-merge (chữ ký mới có `theme`) | M |
| P6 | Row limit tới 2.000.000, D3 docs | Re-apply | S |
| P7 | Fix handlebars `mapStateToProps` | Re-apply (bug vẫn còn ở 6.1) | S |
| P8 | `laos.geojson` mới | Ghi đè file 6.1 | S |
| P9 | World map / deck.gl 8.9 downgrade | Drop (6.1 dùng `datamaps.all` và `@deck.gl/*` 9.2); kiểm tra deck.gl chạy được trong headless report | S |
| P10 | Đăng ký plugin | `src/visualizations/presets/MainPreset.ts` + `package.json` `file:` deps | S |

Đăng ký plugin ở 6.1.0:

```jsonc
// superset-frontend/package.json → dependencies
"@superset-ui/plugin-chart-kpi-line": "file:./plugins/plugin-chart-kpi-line",
"@superset-ui/plugin-chart-time-filter": "file:./plugins/plugin-chart-time-filter",
```

```ts
// superset-frontend/src/visualizations/presets/MainPreset.ts
import { KpiLineChartPlugin } from '@superset-ui/plugin-chart-kpi-line';
import { TimeFilterChartPlugin } from '@superset-ui/plugin-chart-time-filter';
// trong plugins: [...]
new KpiLineChartPlugin().configure({ key: 'kpi_line_chart' }),
new TimeFilterChartPlugin().configure({ key: 'time_filter_chart' }),
```

Giữ nguyên key `kpi_line_chart`, `time_filter_chart`: chart đã lưu tham chiếu `viz_type` này.

### 2.4 Hợp đồng liên module (không được phá khi port)

- **DOM KPI** (Word export đọc ở client và trong `report_screenshot.py`): `[data-kpi-line-chart="true"]`, `data-kpi-title`, `data-kpi-group` (`none|common|key|main|addon`), `data-kpi-status` (`passed|failed|no_data`); class body `superset-word-export-capturing`; selector chart `[data-test-chart-name]`, holder `.dashboard-component-chart-holder`, tab `.dashboard-component-tabs .ant-tabs-tab-btn`.
- **URL params time filter** (đủ 10 cái, thiếu 1 là plugin reload trang): `time_grain`, `grain_value`, `time_range`, `current_time_range`, `comparison_time_range`, `current_start_date`, `current_end_date`, `comparison_start_date`, `comparison_end_date`, `time_group`.
- **extraFormData keys**: `time_range`, `current_time_range`, `comparison_time_range`, `current/comparison_start/end_date`, `time_group`, `time_range_params` (cần P3 + B11).
- **Giá trị lưu trong DB**: format số `.1k/.2k/.N~k`; comparator `'Top N'`/`'Bottom N'`; report `type='SMS Alert'`, recipient `SMS`; `extra.dashboard_tabs`.
- **Template Word**: placeholder `{{ Tên chart }}` khớp tên chart; tên chart đổi là mất ảnh.

## 3. Quyết định cần chốt trước khi port

| ID | Câu hỏi | Khuyến nghị |
|---|---|---|
| D1 | Port toàn bộ hay bỏ bớt tính năng ít dùng? | Lấy log 3 tháng (`logs` table) để xác định; bỏ thứ không ai dùng |
| D2 | Chọn tab trong report: giữ custom multi-tab (`extra.dashboard_tabs`) hay dùng `anchor` upstream (1 tab)? | Dùng upstream nếu nghiệp vụ chấp nhận 1 tab/report (tách report); nếu không, giữ custom và viết script chuyển dữ liệu |
| D3 | Có cần UI tiếng Lào/Việt? | Repo không có file dịch → giữ tiếng Anh, `BUILD_TRANSLATIONS=false` |
| D4 | Tùy biến FAB List Users/Roles | Drop; nếu cần lọc theo dashboard thì làm ticket React riêng |
| D5 | Selenium hay Playwright cho report | Playwright only (`PLAYWRIGHT_REPORTS_AND_THUMBNAILS`), bỏ Chrome/chromedriver |

## 4. Chuẩn bị (tuần 0)

1. **Lấy cấu hình prod thật.** `superset_config.py` prod bị `.gitignore` (`.gitignore:55`), bản trong repo là bản dev. Trên host prod:
   ```bash
   docker exec superset_app cat /app/pythonpath/superset_config.py > superset_config.prod.py
   docker exec superset_app pip freeze > pip-freeze-prod.txt
   docker exec superset_app sh -c 'env | cut -d= -f1 | sort' > env-names-prod.txt
   ```
   Lưu vào kho bí mật (không commit secret). Từ `pip-freeze-prod.txt` lấy danh sách driver DB thực tế (oracledb/cx_Oracle, mysqlclient, clickhouse-connect…).
2. **Backup metadata DB** (Postgres 15):
   ```bash
   docker exec <postgres> pg_dump -U superset -Fc superset > superset_meta_$(date +%F).dump
   ```
3. **Export tài sản** (bảo hiểm thêm ngoài dump): Settings → Export, hoặc `superset export-dashboards` / API `GET /api/v1/assets/export/`.
4. **Đo baseline** để so sau migrate: số dashboard/chart/report, thời gian load 5 dashboard chính, kết quả 1 lần Send now, 1 file Word/PDF mẫu cho dashboard 1.
5. **Khai báo các thứ ngoài Superset**: cron `export_dashboard_report.py` 8h45, DAG Airflow (không phụ thuộc Superset), bảng Oracle `UPLOAD_FILE_*`, API SMS và API auth đối tác (IP nội bộ).

## 5. Dựng nhánh 6.1.0

```bash
git fetch upstream tag 6.1.0 --no-tags
git switch -c unitel-6.1.0 6.1.0
```

Quy tắc: **mỗi tính năng ở mục 2 là 1 commit** (`port(B1): word/pdf report export`), để review và revert độc lập. Thứ tự port (theo phụ thuộc):

1. Nền: P3, B11, P4, P6, P7, P8, B13, B14 (patch nhỏ, nhiều thứ khác dựa vào).
2. Plugin: P1, P2, P10 → build frontend, mở dashboard có time filter + KPI.
3. Quyền: B7, F13, B8 (cần để đăng nhập và test phần còn lại như user thật).
4. Báo cáo dashboard: B1, F1, F2, B15, F7, B4.
5. Alerts & Reports: B5, B2, B3/F9 (theo D2), F8, F10, F11, F12.
6. Còn lại: B6+F17, B10, F3, F5, F6, F14, F15, F16, B12.

Mỗi bước: `pytest` các test liên quan + `npm run test -- <path>` + kiểm tra tay trên môi trường staging.

Lỗi biết trước cần sửa khi port (đừng bê nguyên):
- `from superset import app` → `from flask import current_app`.
- `md5_sha_from_dict` → `hash_from_dict` (`superset/utils/hashing.py`).
- `current_app.config["THUMBNAIL_EXECUTE_AS"]` + `get_executor(executor_types=...)` → `get_executor(executors=current_app.config["THUMBNAIL_EXECUTORS"], model=..., current_user=...)`.
- Khai báo lại toàn bộ key custom trong `superset/config.py` (code có chỗ dùng `config["..."]`, thiếu key là `KeyError`): `WORD_EXPORT_*`, `EXCEL_EXPORT_*`, `ALERT_REPORTS_PDF_*`, `ALERT_REPORTS_SEND_NOW_*`, `SCREENSHOT_SELENIUM_PAGE_LOAD_TIMEOUT/LOAD_RETRIES`, `SCREENSHOT_DYNAMIC_HEIGHT*`, `DASHBOARDS_WITH_EAGER_TAB_LOADING`, `DASHBOARDS_WITH_PERIODIC_RELOAD`, `VIDEO_WALL_CONFIG_PATH`, feature flag `DATE_FORMAT_IN_EMAIL_SUBJECT`; `SQL_MAX_ROW = 2000000`.
- Bỏ các workaround build: `noImplicitAny:false`, gỡ ForkTsChecker, `deck.gl 8.9.36`, alias `core-js-2`, `rc-picker@2`, `chrono-node.d.ts`.

## 6. Image và docker compose mới

### 6.1 Dockerfile

Không viết Dockerfile riêng; dùng `Dockerfile` của 6.1.0 (frontend build ngay trong stage `superset-node`, không mount `static/assets` từ host nữa) và thêm 1 stage mỏng ở cuối:

```dockerfile
# Dockerfile (nhánh unitel-6.1.0) — thêm vào cuối file
FROM lean AS unitel
USER root
# Driver DB + lib xuất Word; bổ sung theo pip-freeze-prod.txt
RUN uv pip install --no-cache-dir -e .[postgres,playwright] python-docx oracledb
# LibreOffice cho docx->pdf; Liberation = metric Arial, Noto có chữ Lào
RUN /app/docker/apt-install.sh libreoffice-writer-nogui fontconfig \
        fonts-liberation fonts-dejavu-core fonts-noto-core \
    && fc-cache -f
COPY --chown=superset:superset TMPL_RP.docx TMPL_RP_DAY.docx TMPL_RP_WEEK.docx /app/templates/
COPY --chown=superset:superset superset_custom_auth.py /app/pythonpath/
USER superset
```

Build:

```bash
docker build --target unitel --build-arg INCLUDE_CHROMIUM=true -t unitel/superset:6.1.0-1 .
```

Kiểm tra image:

```bash
docker run --rm unitel/superset:6.1.0-1 sh -c "soffice --version; fc-list | grep -ci liberation; python -c 'import docx, playwright; print(\"ok\")'; superset version"
```

`.[playwright]` và `oracledb` là giả định, phải đối chiếu `pip-freeze-prod.txt`. LibreOffice của trixie là 25.x, nên phải render lại `TMPL_RP_DAY.docx` để so layout.

### 6.2 `docker-compose-unitel-6.yml`

Giữ topology prod hiện tại: tách queue worker, beat, flower. Metadata DB và Redis ở ngoài, khai báo qua `.env`.

```yaml
x-superset: &superset
  image: unitel/superset:6.1.0-1
  env_file: [docker/.env, docker/.env-unitel]   # .env-unitel: secret, KHÔNG commit
  environment:
    SUPERSET_CONFIG_PATH: /app/pythonpath/superset_config.py
    TZ: Asia/Ho_Chi_Minh
  volumes:
    - ./docker:/app/docker:ro
    - ./deploy/superset_config.py:/app/pythonpath/superset_config.py:ro
    - superset_home:/app/superset_home
  restart: unless-stopped

services:
  superset-init:
    <<: *superset
    command: ["/app/docker/docker-init.sh"]
    restart: "no"

  superset:
    <<: *superset
    command: ["/app/docker/docker-bootstrap.sh", "app-gunicorn"]
    environment:
      SERVER_WORKER_AMOUNT: 8
      SERVER_THREADS_AMOUNT: 10
      GUNICORN_TIMEOUT: 600
      SUPERSET_CONFIG_PATH: /app/pythonpath/superset_config.py
      TZ: Asia/Ho_Chi_Minh
    ports: ["8089:8088"]          # chạy song song với 4.1.2 trên :80
    depends_on:
      superset-init: {condition: service_completed_successfully}

  worker-reports:
    <<: *superset
    command: ["celery", "--app=superset.tasks.celery_app:app", "worker",
              "-Q", "reports,default", "-O", "fair", "-c", "3", "-l", "INFO"]
    shm_size: 2g
    mem_limit: 3g

  worker-sqllab:
    <<: *superset
    command: ["celery", "--app=superset.tasks.celery_app:app", "worker",
              "-Q", "sql_lab", "-c", "2", "-l", "INFO"]

  worker-thumbnails:
    <<: *superset
    command: ["celery", "--app=superset.tasks.celery_app:app", "worker",
              "-Q", "thumbnails,cache", "-c", "1", "-l", "INFO"]

  beat:
    <<: *superset
    command: ["/app/docker/docker-bootstrap.sh", "beat"]

volumes:
  superset_home:
```

Không giữ: danh sách volume mount từng file `.py`; `user: root`; pin `flask-cors`. Flower, nginx và container restart 06:15 lấy lại từ `docker-compose-production.yml` nếu vẫn cần.

### 6.3 `superset_config.py` (đoạn thay đổi so với prod 4.1.2)

```python
from celery.schedules import crontab
from superset.tasks.types import FixedExecutor

# đổi tên ở 5.0
THUMBNAIL_EXECUTORS = [FixedExecutor("admin")]
ALERT_REPORTS_EXECUTORS = [FixedExecutor("admin")]
CACHE_WARMUP_EXECUTORS = [FixedExecutor("admin")]
# xóa: THUMBNAIL_SELENIUM_USER, THUMBNAIL_EXECUTE_AS, ALERT_REPORTS_EXECUTE_AS

class CeleryConfig:
    broker_url = REDIS_URL_BROKER
    result_backend = REDIS_URL_RESULTS
    imports = (
        "superset.sql_lab",
        "superset.tasks.scheduler",
        "superset.tasks.thumbnails",
        "superset.tasks.cache",
        "superset.tasks.slack",
        "superset.tasks.report_export",   # task generate_dashboard_report
    )
    worker_prefetch_multiplier = 1
    task_acks_late = False
    beat_schedule = {
        "reports.scheduler": {"task": "reports.scheduler", "schedule": crontab(minute="*", hour="*")},
        "reports.prune_log": {"task": "reports.prune_log", "schedule": crontab(minute=10, hour=0)},
    }
CELERY_CONFIG = CeleryConfig

FEATURE_FLAGS = {
    "ALERT_REPORTS": True,
    "ENABLE_TEMPLATE_PROCESSING": True,
    "PLAYWRIGHT_REPORTS_AND_THUMBNAILS": True,
    "EMBEDDED_SUPERSET": True,
    "DATE_FORMAT_IN_EMAIL_SUBJECT": True,
}

# Branding: APP_NAME/logo chuyển sang theme
THEME_DEFAULT = {"token": {
    "brandAppName": "Unitel Analytics",
    "brandLogoUrl": "/static/assets/images/unitel_logo.png",
}}

# Redis cho GTF / khóa phân tán (khuyến nghị ở 6.1)
DISTRIBUTED_COORDINATION_CONFIG = {
    "CACHE_TYPE": "RedisCache",
    "CACHE_KEY_PREFIX": "signal_",
    "CACHE_REDIS_URL": REDIS_URL_COORD,
}

# Giữ cache MD5 cũ nếu muốn tránh invalidate (tùy chọn)
# HASH_ALGORITHM = "md5"

WORD_EXPORT_TEMPLATE_DASHBOARDS = [1]
WORD_EXPORT_TEMPLATE_PATH = "/app/templates/TMPL_RP.docx"
WORD_EXPORT_TEMPLATE_BY_TIME_GRAIN = {"day": "/app/templates/TMPL_RP_DAY.docx"}
SQL_MAX_ROW = 2_000_000
```

Các key còn lại (CORS, cookie `SameSite=None`, Talisman, `THUMBNAIL_CACHE_CONFIG` Redis, `SCREENSHOT_*_WAIT`, SMTP, `CUSTOM_SECURITY_MANAGER`) chép nguyên từ prod. Monkeypatch `flask_wtf.CSRFProtect.exempt` phải test lại trên flask-wtf 1.2.

## 7. Staging: chạy song song trên bản sao DB

1. Restore bản dump vào **database mới** (ví dụ `superset_v6`) trên cùng server Postgres. Tuyệt đối không trỏ 6.1 vào DB đang chạy 4.1.2, vì migration không đảo ngược được.
   ```bash
   createdb -U superset superset_v6
   pg_restore -U superset -d superset_v6 superset_meta_YYYY-MM-DD.dump
   ```
2. Đặt `.env-unitel` trỏ `DATABASE_DB=superset_v6`, Redis dùng **db index khác** với 4.1.2 để Celery 2 bản không ăn task của nhau.
3. Tắt beat của bản 6.1 (`docker compose stop beat`) trong giai đoạn song song, để report không bị gửi 2 lần.
4. Khởi tạo:
   ```bash
   docker compose -f docker-compose-unitel-6.yml up superset-init   # chạy db upgrade + superset init
   docker compose -f docker-compose-unitel-6.yml up -d superset worker-reports worker-sqllab worker-thumbnails
   ```
   Theo dõi `superset db upgrade`. Chặng 4.1.2 → 6.1.0 có migration đổi `x_axis_sort_series` → `x_axis_sort` trên toàn bộ chart, nên có thể chạy lâu.

## 8. Checklist nghiệm thu (UAT)

| # | Kiểm tra | Đạt khi |
|---|---|---|
| 1 | Đăng nhập bằng user đối tác (B8) và user DB admin | Đúng role, đúng menu |
| 2 | Alpha / Gamma / owner (B7) | Gamma xem được mọi dashboard, Alpha sửa được, owner sửa chart của dashboard mình |
| 3 | Dashboard 1 với time filter đổi đủ ngày/tuần/tháng/quý/năm/custom | 10 URL params đúng, chart nhận đúng kỳ so sánh |
| 4 | KPI line: trạng thái và số liệu | Khớp baseline 4.1.2 trên cùng ngày |
| 5 | Download as Word / Excel | File giống mẫu baseline, không sót placeholder |
| 6 | `scripts/export_dashboard_report.py --grain day --format pdf --output-dir /tmp/t` trỏ vào :8089 | PDF 1 trang, 37 ảnh, dùng template DAY |
| 7 | Tạo report, Send now nhiều report kèm `as_of_date` | Email/ảnh đúng ngày |
| 8 | SMS Alert chạy với `ALERT_REPORTS_NOTIFICATION_DRY_RUN=True` | Log nội dung SMS đúng |
| 9 | Report chọn tab (D2) và gửi zip | Đúng số ảnh/tab |
| 10 | Upload File VPG | Validate, xử lý, lịch sử, tải file kết quả |
| 11 | Export CSV/Excel của chart | Tên file, logo, format số, không có cột index |
| 12 | Video wall, eager tab, reload kiosk | Xoay chart, iframe vẫn giữ đăng nhập |
| 13 | Format `.1k`, Top N/Bottom N, row limit 2 triệu | Chart cũ hiển thị như trước |
| 14 | RLS: tạo rule sai cột | Bị từ chối |
| 15 | Hiệu năng 5 dashboard chính | Không chậm hơn baseline quá 20% |

## 9. Cutover (khung bảo trì ~1–2 giờ)

1. Thông báo người dùng. Dừng beat và worker của 4.1.2, sau đó tắt cron 8h45.
2. Đặt 4.1.2 sang read-only, hoặc dừng web.
3. `pg_dump` bản cuối của DB 4.1.2, rồi restore vào `superset_v6` (xóa DB cũ và tạo lại).
4. `docker compose -f docker-compose-unitel-6.yml up superset-init`, rồi `up -d` toàn bộ, **kể cả beat**.
5. Đổi cổng hoặc nginx: :80 → 6.1 (8088 trong container). Sửa `WEBDRIVER_BASEURL` nếu host đổi.
6. Smoke test các mục 1, 3, 5, 6 và 7 ở checklist.
7. Bật lại cron 8h45 trỏ vào URL mới.
8. Giữ container và DB 4.1.2 nguyên trạng ít nhất 2 tuần.

## 10. Rollback

- Migration không rollback (không chạy `superset db downgrade`). Rollback bằng cách trỏ lại hệ thống cũ:
  1. Dừng toàn bộ stack 6.1.
  2. Bật lại stack 4.1.2. DB cũ vẫn nguyên vì 6.1 chạy trên `superset_v6`.
  3. Chuyển :80 về 4.1.2, bật beat và cron.
- Mọi thay đổi người dùng làm trên 6.1 sau cutover sẽ mất khi rollback. Nếu cần giữ, export các dashboard và chart đã sửa từ 6.1. Import ngược lên 4.1.2 chỉ được với bản có cùng schema, nên phải kiểm tra từng trường hợp.

## 11. Rủi ro chính

| Rủi ro | Giảm thiểu |
|---|---|
| Port `execute.py` (Send now, tab, SMS) sai logic | Port cuối cùng, so kết quả email với 4.1.2 trên cùng `as_of_date` |
| Quyền Alpha/Gamma lệch, lộ dữ liệu | Test ma trận role × dashboard trước khi cutover |
| Layout PDF đổi do LibreOffice 25.x / font trixie | Render lại 3 template, so pixel với bản đang chạy |
| DOM 6.x đổi làm Word export không tìm thấy chart/tab | Test F1 sớm (bước 4 ở mục 5) |
| Report gửi 2 lần khi chạy song song | Beat 6.1 tắt cho đến cutover; Redis db khác |
| Cấu hình prod chưa có trong git | Bước 4.1 bắt buộc trước khi build |
| Máy không có internet (playwright, Selenium Manager) | Build image ở máy có mạng, `docker save`/`load`; dùng Playwright only |

## Phụ lục: lệnh tham khảo

```bash
# Danh sách file đã custom so với upstream
git diff --name-status 4.1.2 dungvv -- . ':!superset/static' ':!**/package-lock.json'
# Xem 1 file ở 6.1.0
git show 6.1.0:superset/dashboards/api.py | less
# Tìm nơi một symbol nằm ở 6.1.0
git grep -n "useDownloadMenuItems" 6.1.0 -- superset-frontend/src
```
