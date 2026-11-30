# Plan port Superset 6.1.0 lên server 10.120.138.56 (`/opt/superset_6.1.0`)

> Lập 2026-11-30 từ khảo sát read-only server prod qua `sshsuperset`. Không có gì trên server bị thay đổi.
> Chi tiết từng tính năng cần port (B1–B15, F1–F18, P1–P10) nằm trong [runbook-migrate-superset-6.1.0.md](runbook-migrate-superset-6.1.0.md). File này là kế hoạch triển khai thực tế trên server.

**Phương án đã chốt:**
- Superset 6.1.0 chạy trong `/opt/superset_6.1.0` bằng docker compose, cổng **8080**.
- Stack mới **tự chứa Postgres và Redis riêng** (container trong cùng compose).
- Bản 4.1.2 ở `/opt/superset` **giữ nguyên, không đụng tới** (cổng 80, DB `10.120.138.145`, Redis `10.120.138.144`).

## 1. Hiện trạng thực tế (khảo sát 2026-11-30)

### 1.1 Server

| Mục | Giá trị |
|---|---|
| Host | `phy-cloud-reportum-web-1`, CentOS Stream 9. 8 vCPU, RAM 31 GB (đang dùng ~15 GB) |
| User | `dwh_app` (nhóm `docker`, `wheel`). sudo cần mật khẩu, không được dùng crontab |
| Docker | Engine 27.3.1, **Compose v2.6.0** (bản 2022) |
| Disk `/` | 60 GB, dùng 43 GB, **còn 18 GB**. Image docker reclaim được 10,8 GB; trong `/opt/superset` có ~12 GB file tar/zip image cũ |
| Internet | **Không có** (pypi, Docker Hub, npm, github đều timeout). Image phải build ở máy khác rồi `docker load` |
| `/opt/superset_6.1.0` | **Đã tạo**, chủ sở hữu `dwh_app`, ghi được |
| Image có sẵn offline | `postgres:15`, `redis:7.4.1`, nên dùng được ngay cho stack mới |
| Cổng | 8080 trống. **6379 đã bị chiếm** bởi container redis mồ côi `practical_burnell` (stack cũ không dùng). Redis và Postgres mới **không publish cổng ra host** |

### 1.2 Stack 4.1.2 đang chạy (giữ nguyên)

- Compose project `superset`, file `/opt/superset/docker-compose-base.yml`, network `superset_net`.
- Image `unitel/superset-chrome:update-dungvv_v3`:
  - Hệ điều hành và runtime: Debian 12, Python 3.10.18.
  - Trình duyệt chụp màn hình: Chrome 141 và chromedriver 141, Selenium 3.141.
  - Xuất file: `soffice`, playwright 1.62, python-docx 1.2.
  - Driver DB: `psycopg2`, `cx-Oracle 8.3.0`, `pymssql 2.3.1`, `mysql-connector-python 8.2.0`.
- Các service:
  - `superset_app`: cổng 80, gunicorn 8 worker × 10 thread.
  - Celery: worker reports ×3, worker sqllab ×1, worker cache ×1.
  - Beat và flower (cổng 8081).
  - `superset_daily_restart`: **hỏng**, đã restart 17.760 lần vì `apk add` không chạy được khi offline.
- Metadata DB: Postgres 15.15 ở `10.120.138.145:5432`, database `superset`, 8,4 GB. Riêng bảng `logs` chiếm 7,8 GB.
  - Alembic đang ở `48cbb571fa3a`, tức head chuẩn của 4.1.2, không có migration custom.
- Redis `10.120.138.144:6379`, dùng db 0 (Celery broker) và db 1 (results và cache).
- Dữ liệu:
  - 124 dashboard, 3.026 chart, trong đó 48 `kpi_line_chart` và 1 `time_filter_chart`.
  - 63 user.
  - Report schedule: 37 Report, 18 SMS Alert, 5 Alert; 41 cái đang active.
  - 7 report dùng `dashboard_tabs`.
- Code custom được nạp vào container bằng cách mount từng file `./superset/**` (khoảng 55 file) và `./superset/static/assets` từ `/opt/superset/superset/`.
- `superset_config.py` prod:
  - Đăng nhập: `ExternalAPIAuthManager`.
  - Feature flags: `ALERT_REPORTS`, `ALERT_REPORT_TABS`, `DASHBOARD_RBAC`, `ENABLE_TEMPLATE_PROCESSING`…
  - Screenshot: Selenium, `pixel_density=2`, `SCREENSHOT_DYNAMIC_HEIGHT`.
  - PDF report: `ALERT_REPORTS_PDF_*` với font Inter.
  - Branding: `APP_NAME="Umoney"`.
  - Word export: `WORD_EXPORT_TEMPLATE_DASHBOARDS=[231]`.
  - Celery: `imports` có `superset.tasks.report_export`, có `task_routes`.
- Ngoài Superset: `send_mail.py` chạy bằng `nohup`, gửi PDF `BC_CLSP_<ngày>.pdf` lúc 09:00.

### 1.3 Lệch giữa code trên server và git (`HEAD` = `bd47038`)

Trong 1.000 file, 985 file giống hệt. 10 file chỉ khác kiểu xuống dòng (CRLF). 5 file khác nội dung:

| File | Khác biệt | Hướng |
|---|---|---|
| `superset/reports/notifications/email.py` | Server đổi tên ảnh inline thành `safe_image_name` | **Server mới hơn**: đưa vào git |
| `superset/security/manager.py` | Server late-bind `rolemodelview = UnitelRoleModelView` (form Role có trường Dashboards) | **Server mới hơn**: đưa vào git |
| `superset/tasks/scheduler.py` | Server chưa có `as_of_date`/`filter_date` | Git mới hơn. Không gây lỗi, vì `reports/api.py:793` chỉ gửi `report_id` |
| `superset/utils/pdf.py` | Server là bản cũ | Git mới hơn, **nhưng `HEAD` có 2 hàm `convert_docx_to_pdf`** (dòng 119 và 475). Hàm sau đè hàm trước, nên PDF bị nén JPEG và không khít trang |
| `superset/config.py` | Khác giá trị mặc định | Không mount, nên không ảnh hưởng |

Compose cũ còn mount nhầm `./superset/models/helpers.py:/app/superset/dashboards/helpers.py`. Lỗi này vô hại.

## 2. Nguyên tắc

- **Không thay đổi gì trên stack cũ**: file, container, DB `superset` ở `.145`, Redis `.144`. Thao tác duy nhất chạm vào hệ thống cũ là `pg_dump` **chỉ đọc** từ DB cũ.
- **Stack mới tự chứa** trong `/opt/superset_6.1.0`: Superset, worker, beat, flower, Postgres, Redis, network `superset6_net`. Tắt hoặc xóa stack mới không ảnh hưởng gì tới bản cũ.
- **Code nằm trong image**, không mount từng file. Thư mục chỉ chứa compose, `.env`, config, asset và dữ liệu Postgres/Redis.
- **Hai hệ thống dùng chung nguồn dữ liệu nghiệp vụ**: cùng database Oracle/MSSQL/Postgres đích, cùng SMTP, cùng API SMS. Vì vậy stack mới chạy với **`ALERT_REPORTS_NOTIFICATION_DRY_RUN = True`** cho tới khi quyết định chuyển việc gửi report sang (mục 10), để tránh gửi email/SMS trùng.
- Image build ở máy có internet, chuyển lên bằng `docker save`/`docker load`.

## 3. Chuẩn bị (Giai đoạn 0, ~1 ngày)

| # | Việc | Người làm |
|---|---|---|
| 0.1 | **Xong (2026-11-30, chưa commit).** Đã đưa vào git các thay đổi chỉ có trên server: `email.py` (`safe_image_name`), `manager.py` (bind `UnitelRoleModelView`) và `superset_custom_auth.py`. Riêng `superset_custom_auth.py`: bản prod (30/10) mới hơn git (16/09) 234 dòng, thêm `_extract_role_codes` và `_external_default_role`. 7 thông tin đăng nhập trên prod đang hardcode, nay đọc từ env `EXT_*` | Dev |
| 0.2 | **Xong.** `superset/utils/pdf.py` còn đúng 1 hàm `convert_docx_to_pdf` (lossless + khít trang), đã gộp xử lý `FileNotFoundError`/`TimeoutExpired` → `ReportSchedulePdfFailedError` và dùng `WORD_EXPORT_PDF_TIMEOUT`. Đã render thật `TMPL_RP_DAY.docx`: 1 trang, 39 ảnh, chỉ `FlateDecode` | Dev |
| 0.3 | ~~Tạo thư mục~~ **Đã xong** | — |
| 0.4 | **Xong.** Snapshot cấu hình prod ở `deploy/prod-4.1.2/` (không chứa secret). `.env` stack mới phải có thêm 7 biến `EXT_*` | Dev |
| 0.5 | **Xong (2026-11-30).** Disk trống 18 GB → **32 GB**. Đã xóa container `laughing_mayer`, 8 image không dùng và 6 file save image cũ. Còn giữ: image `update-dungvv_v3` (đang chạy) và `v2` (rollback) cùng file save tương ứng, `postgres:15`, `redis:7.4.1`, `alpine:3.20`, `apache/airflow`, `bitnami/pgbouncer` | Dev |
| 0.6 | Chốt các quyết định D1–D5 trong runbook. D2: giữ `dashboard_tabs` custom, vì 7 report đang dùng | Bạn |

Không cần DBA nữa: DB mới nằm trong container của stack.

## 4. Port code (Giai đoạn 1, ~3–5 tuần)

Làm trên máy dev, nhánh `unitel-6.1.0` từ tag 6.1.0, mỗi tính năng 1 commit, theo thứ tự trong runbook mục 5. Những điểm bổ sung từ khảo sát:

- **Thứ tự ưu tiên theo mức sử dụng thật:**
  - KPI line (48 chart) và time filter.
  - Report PDF có header/footer (37 report).
  - SMS Alert (18).
  - Report theo tab (7).
  - Video wall.
- **Screenshot:** bật `PLAYWRIGHT_REPORTS_AND_THUMBNAILS`, Chromium cài qua `INCLUDE_CHROMIUM=true`, bỏ Chrome/chromedriver. Lý do: server offline, mà Selenium 4 sẽ cố tải driver. Phần chiều cao động và `pixel_density=2` (B12) port sang nhánh Playwright.
- **Branding:** `APP_NAME`/`APP_ICON` chuyển sang `THEME_DEFAULT.token` (`brandAppName`, `brandLogoUrl`). Logo đưa vào image.
- **Font:** dùng lại bộ font của `Dockerfile_custom` cũ (`fonts-noto-core`, `fonts-noto-color-emoji`, `fonts-lao`), thêm `fonts-liberation` và LibreOffice. `Inter-*.ttf` mount từ `assets/`.

## 5. Build và chuyển image (Giai đoạn 2)

### 5.1 Build (máy có internet, `linux/amd64`)

`Dockerfile` của nhánh `unitel-6.1.0` là `Dockerfile` của upstream 6.1.0, thêm 1 stage cuối:

```dockerfile
FROM lean AS unitel
USER root
RUN uv pip install --no-cache-dir -e .[postgres,playwright] \
      python-docx==1.2.0 cx-Oracle==8.3.0 pymssql==2.3.1 mysql-connector-python==8.2.0
# cx-Oracle cần Oracle Instant Client: lấy theo image cũ, hoặc đổi sang oracledb (thin mode)
RUN /app/docker/apt-install.sh libreoffice-writer-nogui fontconfig \
        fonts-liberation fonts-dejavu-core fonts-noto-core fonts-noto-color-emoji fonts-lao \
    && fc-cache -f
COPY --chown=superset:superset TMPL_RP.docx TMPL_RP_DAY.docx TMPL_RP_WEEK.docx /app/templates/
COPY --chown=superset:superset assets/images/UM_Logo.png assets/images/UM_Icon.png /app/superset/static/assets/images/
USER superset
```

```bash
docker buildx build --platform linux/amd64 --target unitel \
  --build-arg INCLUDE_CHROMIUM=true -t unitel/superset:6.1.0-u1 --load .
docker run --rm unitel/superset:6.1.0-u1 sh -c \
  "superset version; soffice --version; fc-list | grep -ciE 'lao|liberation'; python -c 'import docx, playwright, psycopg2, pymssql, cx_Oracle; print(\"ok\")'"
docker save unitel/superset:6.1.0-u1 | gzip > unitel_superset_6.1.0-u1.tar.gz
```

**cx-Oracle:** cần xem image cũ lấy Oracle Instant Client từ đâu:

```bash
docker exec superset_app sh -c 'ldconfig -p | grep -i clntsh; env | grep -i oracle'
```

Nếu chuyển sang `oracledb` thì phải đổi URI của các database Oracle trong DB `superset_v6` sang `oracle+oracledb://`.

### 5.2 Chuyển lên server

```bash
scp unitel_superset_6.1.0-u1.tar.gz dwh_app@10.120.138.56:/opt/superset_6.1.0/images/
# trên server
gunzip -c /opt/superset_6.1.0/images/unitel_superset_6.1.0-u1.tar.gz | docker load
rm /opt/superset_6.1.0/images/unitel_superset_6.1.0-u1.tar.gz    # sau khi load thành công
```

## 6. Dựng `/opt/superset_6.1.0` (Giai đoạn 3)

### 6.1 Cấu trúc thư mục

```
/opt/superset_6.1.0/
├── docker-compose.yml
├── .env                      # chmod 600 (mục 6.3)
├── superset_config.py        # bản prod chỉnh cho 6.1 (mục 6.4)
├── superset_custom_auth.py   # bản đã port FAB 5
├── assets/
│   ├── TMPL_RP.docx  TMPL_RP_DAY.docx  TMPL_RP_WEEK.docx
│   ├── Inter-Regular.ttf  Inter-SemiBold.ttf
│   └── video_wall_config.json
├── data/
│   ├── postgres/             # dữ liệu Postgres của stack mới
│   └── redis/
├── images/                   # file docker save (tạm)
└── backup/                   # dump DB
```

```bash
cd /opt/superset_6.1.0
mkdir -p assets data/postgres data/redis images backup
cp /opt/superset/TMPL_RP.docx /opt/superset/TMPL_RP_DAY.docx /opt/superset/TMPL_RP_WEEK.docx \
   /opt/superset/Inter-Regular.ttf /opt/superset/Inter-SemiBold.ttf \
   /opt/superset/video_wall_config.json assets/
```

`cp` chỉ đọc file của bản cũ. Bản cũ không bị đổi gì.

### 6.2 `.env`

Tạo mới, **không sửa** `/opt/superset/.env`. Lấy các giá trị SMTP/SMS từ file cũ:

```dotenv
# --- Postgres của stack mới ---
POSTGRES_DB=superset
POSTGRES_USER=superset
POSTGRES_PASSWORD=<mật khẩu mới>
DATABASE_DIALECT=postgresql
DATABASE_HOST=db
DATABASE_PORT=5432
DATABASE_DB=superset
DATABASE_USER=superset
DATABASE_PASSWORD=<như POSTGRES_PASSWORD>

# --- Redis của stack mới ---
REDIS_HOST=redis
REDIS_PORT=6379
REDIS_CELERY_DB=0
REDIS_RESULTS_DB=1

# --- GIỮ NGUYÊN giá trị của /opt/superset/.env ---
SUPERSET_SECRET_KEY=<y hệt bản cũ>   # khác là không giải mã được mật khẩu các database connection
SMTP_HOST=... SMTP_PORT=... SMTP_USER=... SMTP_PASSWORD=...
SMS_BASE_URL=... SMS_SEND_URL=... SMS_CLIENT_ID=... (các biến SMS_* còn lại)
MAPBOX_API_KEY=...

# --- MỚI: đăng nhập API đối tác (superset_custom_auth.py); giá trị lấy từ
#     hằng số trong /opt/superset/superset_custom_auth.py, KHÁC các biến SMS_* ---
EXT_BASE_URL=... EXT_CLIENT_ID=... EXT_CLIENT_SECRET=... EXT_USERNAME=... EXT_PASSWORD=...
EXT_LOGIN_ID=... EXT_LOGIN_PASSWORD=...

SUPERSET_ENV=production
SUPERSET_LOAD_EXAMPLES=no
```

Redis là instance riêng, nên dùng lại db 0/1 mà không đụng tới bản cũ.

### 6.3 `superset_config.py`: chỉnh từ bản prod

Bắt đầu từ bản sao `/opt/superset/superset_config.py`, rồi sửa như sau.

- **Gửi report:** thêm `ALERT_REPORTS_NOTIFICATION_DRY_RUN = True`. Đây là thiết lập quan trọng nhất khi chạy song song (mục 2).
- **URL:**
  - `WEBDRIVER_BASEURL = "http://superset:8088/"` (tên service trong compose mới).
  - `WEBDRIVER_BASEURL_USER_FRIENDLY = "http://10.120.138.56:8080/"`.
- **Key không còn tác dụng thì xóa:** `SCREENSHOT_SELENIUM_USER`, `SCREENSHOT_REPLACE_LOCATOR`, `SCREENSHOT_WAIT_FOR_INITIALIZATION`, `SCREENSHOT_SELENIUM_NAVIGATION_TIMEOUT`, `CHROME_DRIVER_PATH`, `CHROME_OPTIONS`, và các flag `DASHBOARD_NATIVE_FILTERS_SET`, `DASHBOARD_CACHE`, `ALLOW_FULL_EXCEL_EXPORT`.
- **Executor:** thêm `THUMBNAIL_EXECUTORS`, `ALERT_REPORTS_EXECUTORS`, `CACHE_WARMUP_EXECUTORS = [FixedExecutor("admin")]` (`from superset.tasks.types import FixedExecutor`).
- **Screenshot:** bật flag `PLAYWRIGHT_REPORTS_AND_THUMBNAILS: True`, giữ `WEBDRIVER_WINDOW` có `pixel_density=2`.
- **Celery:** thêm `"superset.tasks.slack"` vào `CeleryConfig.imports`; giữ `superset.tasks.report_export` và `task_routes`.
- **Branding:**
  - `THEME_DEFAULT = {"token": {"brandAppName": "Umoney", "brandLogoUrl": "/static/assets/images/UM_Logo.png"}}`.
  - Giữ `FAVICONS`.
- **Redis cho GTF:** `DISTRIBUTED_COORDINATION_CONFIG = {"CACHE_TYPE": "RedisCache", "CACHE_KEY_PREFIX": "signal_", "CACHE_REDIS_URL": f"redis://{REDIS_HOST}:{REDIS_PORT}/2"}`.
- **Không cần đổi:** các dòng đọc `DATABASE_*`/`REDIS_*` từ env vẫn dùng được nguyên.
- **Bảo mật: không mang sang nguyên trạng.** Prod đang tắt `WTF_CSRF_ENABLED`, `HTML_SANITIZATION`, `TALISMAN_ENABLED`, và monkeypatch `flask_wtf.CSRFProtect.exempt`. Trên bản mới:
  - Bật lại CSRF. Endpoint nào cần miễn thì liệt kê trong `WTF_CSRF_EXEMPT_LIST`.
  - Giữ `HTML_SANITIZATION = True`. Nếu chart Handlebars cần CSS thì nới qua `HTML_SANITIZATION_SCHEMA_EXTENSIONS` (cho phép `style`, `className`).
  - Bật Talisman với CSP, khai báo `frame-ancestors` cho video wall/iframe.
  - Kiểm tra từng chức năng hỏng (nếu có) trong giai đoạn nghiệm thu, rồi mới quyết định nới lỏng chỗ nào.

### 6.4 `docker-compose.yml`

Viết theo cú pháp Compose v2.6.0: không dùng `include:`, có dùng `depends_on.condition`.

```yaml
name: superset6

x-superset: &superset
  image: unitel/superset:6.1.0-u1
  env_file: .env
  environment: &env
    SUPERSET_CONFIG_PATH: /app/superset_config.py
    PYTHONPATH: /app/pythonpath:/app
    TZ: Asia/Ho_Chi_Minh
  volumes:
    - ./superset_config.py:/app/superset_config.py:ro
    - ./superset_custom_auth.py:/app/superset_custom_auth.py:ro
    - ./assets/TMPL_RP.docx:/app/templates/TMPL_RP.docx:ro
    - ./assets/TMPL_RP_DAY.docx:/app/templates/TMPL_RP_DAY.docx:ro
    - ./assets/TMPL_RP_WEEK.docx:/app/templates/TMPL_RP_WEEK.docx:ro
    - ./assets/Inter-Regular.ttf:/app/pdf_assets/Inter-Regular.ttf:ro
    - ./assets/Inter-SemiBold.ttf:/app/pdf_assets/Inter-SemiBold.ttf:ro
    - ./assets/video_wall_config.json:/app/video_wall_config.json:ro
  networks: [superset6-net]
  restart: unless-stopped
  depends_on: &deps
    db: {condition: service_healthy}
    redis: {condition: service_healthy}

x-worker-health: &worker-health
  test: ["CMD-SHELL", "celery -A superset.tasks.celery_app:app inspect ping -d celery@$$HOSTNAME"]
  interval: 30s
  timeout: 10s
  retries: 3

services:
  db:
    image: postgres:15
    container_name: superset6_db
    env_file: .env
    environment:
      TZ: Asia/Ho_Chi_Minh
    volumes:
      - ./data/postgres:/var/lib/postgresql/data
      - ./backup:/backup
    networks: [superset6-net]
    restart: unless-stopped
    shm_size: 256mb
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U $${POSTGRES_USER} -d $${POSTGRES_DB}"]
      interval: 10s
      timeout: 5s
      retries: 10
    # không publish cổng; cần truy cập từ host thì bật dòng dưới
    # ports: ["127.0.0.1:5433:5432"]

  redis:
    image: redis:7.4.1
    container_name: superset6_redis
    command: ["redis-server", "--save", "60", "1", "--loglevel", "warning"]
    volumes:
      - ./data/redis:/data
    networks: [superset6-net]
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 10

  superset-init:
    <<: *superset
    container_name: superset6_init
    # không dùng docker-init.sh: nó tạo user admin/admin, thừa và rủi ro khi DB đã có dữ liệu thật
    command: ["sh", "-c", "superset db upgrade && superset init"]
    restart: "no"

  superset:
    <<: *superset
    container_name: superset6_app
    command: ["/app/docker/docker-bootstrap.sh", "app-gunicorn"]
    environment:
      <<: *env
      SERVER_WORKER_AMOUNT: 4
      SERVER_THREADS_AMOUNT: 10
      GUNICORN_TIMEOUT: 600
      GUNICORN_KEEPALIVE: 2
    ports: ["8080:8088"]
    depends_on:
      <<: *deps
      superset-init: {condition: service_completed_successfully}

  superset-worker-reports:
    <<: *superset
    command: ["celery", "--app=superset.tasks.celery_app:app", "worker", "--pool=prefork",
              "-O", "fair", "-c", "4", "--queues=reports,default", "--loglevel=INFO"]
    deploy: {replicas: 2}
    shm_size: 2gb
    mem_limit: 3g
    memswap_limit: 3g
    healthcheck: *worker-health

  superset-worker-sqllab:
    <<: *superset
    command: ["celery", "--app=superset.tasks.celery_app:app", "worker", "--pool=prefork",
              "-O", "fair", "-c", "4", "--queues=sql_lab"]
    healthcheck: *worker-health

  superset-worker-cache:
    <<: *superset
    command: ["celery", "--app=superset.tasks.celery_app:app", "worker", "--pool=prefork",
              "-O", "fair", "-c", "2", "--queues=thumbnails,cache"]
    shm_size: 2gb
    healthcheck: *worker-health

  superset-worker-beat:
    <<: *superset
    container_name: superset6_beat
    command: ["/app/docker/docker-bootstrap.sh", "beat"]

  superset-worker-flower:
    <<: *superset
    container_name: superset6_flower
    command: ["celery", "--app=superset.tasks.celery_app:app", "flower"]
    ports: ["8082:5555"]

networks:
  superset6-net:
    name: superset6_net
```

Ghi chú:
- **Cổng:**
  - App ở **8080**, flower ở **8082**. Bản cũ giữ 80/8081.
  - Postgres và Redis không publish cổng, nên không đụng cổng 6379 đang bị chiếm.
- **Beat chạy luôn**, vì đã có `ALERT_REPORTS_NOTIFICATION_DRY_RUN = True`: report vẫn chạy, vẫn chụp ảnh, vẫn ghi log thực thi, nhưng không gửi email/SMS. Đây cũng là cách nghiệm thu report tự động.
  - Hệ quả: stack mới vẫn **chạy truy vấn thật** vào các DB nghiệp vụ theo lịch của 41 report active, nên tải lên các DB đó tăng gấp đôi.
  - Nếu không chấp nhận được thì tắt beat: `docker compose stop superset-worker-beat`.
- **`flower`** gọi celery trực tiếp, vì `docker-bootstrap.sh` của 6.1.0 không có verb `flower`.
- **RAM:**
  - Stack mới: app 4 worker, reports ×2 (giới hạn 3 GB mỗi cái), sqllab, cache, Postgres, Redis. Ước tính 7–9 GB.
  - Server còn khoảng 15 GB khả dụng. Theo dõi bằng `docker stats` trong tuần đầu.

### 6.5 Nạp dữ liệu từ DB cũ (chỉ đọc DB cũ)

```bash
cd /opt/superset_6.1.0
docker compose up -d db redis

# 1) Dump từ DB cũ (.145), bỏ dữ liệu bảng logs (7,8 GB). Thông tin đăng nhập lấy từ .env CŨ.
docker run --rm --env-file /opt/superset/.env -v $PWD/backup:/backup postgres:15 sh -c '
  PGPASSWORD="$DATABASE_PASSWORD" pg_dump -h "$DATABASE_HOST" -p "$DATABASE_PORT" \
    -U "$DATABASE_USER" -Fc --no-owner --no-privileges \
    --exclude-table-data=logs -f /backup/superset_$(date +%F).dump "$DATABASE_DB"'

# 2) Restore vào Postgres của stack mới
docker compose exec db sh -c \
  'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges /backup/superset_'$(date +%F)'.dump'

# 3) Kiểm tra
docker compose exec db psql -U superset -d superset -c \
  "select version_num from alembic_version; select count(*) from dashboards; select count(*) from slices;"
#    phải ra 48cbb571fa3a / 124 / 3026 (hoặc số mới hơn)
```

### 6.6 Khởi chạy

```bash
cd /opt/superset_6.1.0
docker compose up superset-init       # db upgrade 4.1.2 -> 6.1.0, superset init
docker compose up -d
docker compose ps
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8080/health
```

`db upgrade` chạy toàn bộ chuỗi migration 4.1.2 → 6.1.0. Trong đó có migration đổi `x_axis_sort_series` trên toàn bộ 3.026 chart, nên có thể mất vài phút. Nếu lỗi: `docker compose down`, xóa `data/postgres`, rồi restore lại từ bước 6.5.

## 7. Nghiệm thu trên `http://10.120.138.56:8080` (Giai đoạn 4, ~1 tuần)

Chạy checklist UAT ở runbook mục 8, bổ sung theo dữ liệu thật:

- **Đăng nhập:** user đối tác (API auth) và admin DB. Phân quyền Alpha/Gamma/owner.
- **Dashboard 231 (Word template):** xuất Word/PDF, so với `BC_CLSP_<ngày>.pdf` cùng ngày từ bản cũ.
- **KPI:** 5 dashboard có `kpi_line_chart`, so trạng thái KPI với bản cũ (cổng 80) cùng kỳ.
- **Report theo lịch (beat, dry-run):** sáng hôm sau xem Execution Log. 41 report active phải ở trạng thái Success, và log worker có dòng `Would send notification for alert ...`.
- **Report theo tab:** Send now 7 report `dashboard_tabs` và kiểm tra số ảnh.
- **SMS Alert:** log dry-run có nội dung SMS giống bản cũ.
- **Upload File VPG:** **không** test bằng file thật, vì handler ghi vào bảng Oracle DWH dùng chung với bản cũ. Dùng file thử nghiệm, hoặc ẩn menu trên bản mới cho đến khi chuyển hẳn.
- **Video wall:** mở `/superset/video-wall/` trên cổng 8080.

## 8. Daily restart

Container cũ chưa bao giờ chạy được, mà nhiệm vụ là giữ nguyên bản cũ nên **không động vào nó**. Stack mới **không có daily restart**:
- Worker đã có `worker_max_tasks_per_child` và `worker_max_memory_per_child` (giữ trong `CeleryConfig`).
- Gunicorn: nếu cần thì thêm `GUNICORN_CMD_ARGS="--max-requests 1000 --max-requests-jitter 100"`.

Nếu sau này vẫn muốn restart theo lịch, dùng image `docker:27-cli` (có sẵn `crond` của busybox, không cần `apk add`) và load offline.

## 9. Giải phóng disk (cần duyệt từng mục trước khi xóa)

Không xóa gì mà bản cũ đang dùng: image `update-dungvv_v3`, `postgres:15`, `redis:7.4.1`, `alpine:3.20`, và mọi file được mount trong `/opt/superset`.

| Mục | Dung lượng | Đề xuất |
|---|---|---|
| Image không có container nào dùng (kiểm tra 2026-11-30): `<none>` `48c483a3d4bf`, `<none>` `e8e45a03167a`, `update-Lao`, `latest`, `unitel/superset:4.1.2`, `unitel/superset:3.1.3`, `apache/superset:4.0.0` | ~10 GB (chung layer nên thực tế ít hơn tổng size) | Xóa. `apache/airflow:2.9.1`, `bitnami/pgbouncer:1.23.1` không phải của Superset, hỏi chủ sở hữu trước. **Giữ** `update-dungvv_v3` (đang chạy), `update-dungvv_v2` (rollback), `postgres:15` và `redis:7.4.1` (stack mới dùng), `alpine:3.20` |
| Image `update-dungvv` + container đã dừng `laughing_mayer` (Exited 3 tháng) | ~0 (chung layer với v2/v3) | Xóa container rồi xóa image |
| `/opt/superset/*.tar`, `*.tar.gz`, `*.zip` (bản save image cũ) | ~12 GB | Chuyển sang kho lưu trữ khác. Giữ 1 bản `update-dungvv_v3` |
| `superset_3_1_3/`, `superset_4_1_2_bak/` | ~0,3 GB | Lưu trữ rồi xóa |

## 10. Chuyển việc gửi report sang bản mới (khi nghiệm thu đạt)

Bản cũ vẫn chạy, nên hai bên **không được cùng gửi**. Khi quyết định để bản mới gửi report:

1. Đồng bộ lại dữ liệu, vì người dùng có thể vẫn sửa trên bản cũ trong thời gian song song:
   - `docker compose down`.
   - Xóa `data/postgres` và `data/redis`.
   - Làm lại 6.5 và 6.6.
2. Trên **bản cũ**: tắt các report (inactive trong UI Alerts & Reports), hoặc dừng riêng beat cũ bằng `docker stop superset_worker_beat`. Đây là thao tác chạm vào bản cũ, cần bạn quyết định thời điểm.
3. Trên bản mới: đặt `ALERT_REPORTS_NOTIFICATION_DRY_RUN = False`, rồi `docker compose restart`.
4. Báo người dùng chuyển sang `http://10.120.138.56:8080`, và trỏ các script ngoài (export Word, cron 8h45) sang cổng 8080.

Muốn dời bản mới sang cổng 80 sau này thì đó là bước riêng: dừng bản cũ và đổi `ports` thành `80:8088`. Plan này không làm bước đó.

## 11. Gỡ bản mới (rollback)

```bash
cd /opt/superset_6.1.0 && docker compose down        # thêm -v / xóa data/ nếu muốn dọn hẳn
```

Bản cũ không bị ảnh hưởng. Nếu đã làm mục 10, bật lại report hoặc beat trên bản cũ: `docker start superset_worker_beat`.

## 12. Lịch dự kiến

| Giai đoạn | Nội dung | Thời gian |
|---|---|---|
| 0 | Chuẩn bị (mục 3) | 1 ngày |
| 1 | Port code trên nhánh `unitel-6.1.0` | 3–5 tuần |
| 2 | Build và chuyển image | 1 ngày |
| 3 | Dựng `/opt/superset_6.1.0`: Postgres, Redis, nạp dữ liệu, khởi chạy | 0,5 ngày |
| 4 | Nghiệm thu trên cổng 8080 | 1 tuần |
| 5 | Chuyển việc gửi report (mục 10) | 0,5 ngày |
