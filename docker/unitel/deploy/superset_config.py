# Superset 6.1.0 (Unitel) config for /opt/superset_6.1.0.
#
# Started from the prod 4.1.2 /opt/superset/superset_config.py. Changes:
# - Reports are not sent (ALERT_REPORTS_NOTIFICATION_DRY_RUN) while both
#   stacks run side by side; set it to False when 6.1 takes over sending.
# - Screenshots with Playwright (Chromium in the image), Selenium keys removed.
# - CSRF, HTML sanitization and Talisman (CSP) are back on.
# - Branding through THEME_DEFAULT; executors, Send now cap, Redis coordination.
# Every secret comes from .env, never from this file.
import logging
import os
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from celery.schedules import crontab
from flask_caching.backends.rediscache import RedisCache
from superset_custom_auth import ExternalAPIAuthManager

from superset.config import TALISMAN_CONFIG, THEME_DEFAULT
from superset.tasks.types import ExecutorType, FixedExecutor

logger = logging.getLogger()

# ---------------------------------------------------------------------------
# Reports: DRY RUN while 4.1.2 still sends the real emails / SMS.
# Reports still run (queries, screenshots, execution log) but send nothing.
# ---------------------------------------------------------------------------
ALERT_REPORTS_NOTIFICATION_DRY_RUN = True

# Auth: login through the partner API (superset_custom_auth.py, baked in image)
AUTH_TYPE = 1
CUSTOM_SECURITY_MANAGER = ExternalAPIAuthManager

# ---------------------------------------------------------------------------
# Email
# ---------------------------------------------------------------------------
EMAIL_NOTIFICATIONS = True
SMTP_STARTTLS = False
SMTP_SSL = True
SMTP_PORT = os.getenv("SMTP_PORT")
SMTP_HOST = os.getenv("SMTP_HOST")
SMTP_USER = os.getenv("SMTP_USER")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD")
SMTP_MAIL_FROM = os.getenv("SMTP_USER")
# No "[Report]" prefix in the email subject
EMAIL_REPORTS_SUBJECT_PREFIX = ""

# ---------------------------------------------------------------------------
# Metadata DB (Postgres of this stack)
# ---------------------------------------------------------------------------
DATABASE_DIALECT = os.getenv("DATABASE_DIALECT", "postgresql+psycopg2")
DATABASE_USER = os.getenv("DATABASE_USER")
DATABASE_PASSWORD = os.getenv("DATABASE_PASSWORD")
DATABASE_HOST = os.getenv("DATABASE_HOST")
DATABASE_PORT = os.getenv("DATABASE_PORT", "5432")
DATABASE_DB = os.getenv("DATABASE_DB")

SQLALCHEMY_DATABASE_URI = (
    f"{DATABASE_DIALECT}://"
    f"{DATABASE_USER}:{DATABASE_PASSWORD}@"
    f"{DATABASE_HOST}:{DATABASE_PORT}/{DATABASE_DB}"
)
SQLALCHEMY_POOL_SIZE = 10
SQLALCHEMY_MAX_OVERFLOW = 5
SQLALCHEMY_POOL_TIMEOUT = 300

# ---------------------------------------------------------------------------
# Redis (own instance of this stack) and caches
# ---------------------------------------------------------------------------
REDIS_HOST = os.getenv("REDIS_HOST", "redis")
REDIS_PORT = os.getenv("REDIS_PORT", "6379")
REDIS_CELERY_DB = os.getenv("REDIS_CELERY_DB", "0")
REDIS_RESULTS_DB = os.getenv("REDIS_RESULTS_DB", "1")

RESULTS_BACKEND = RedisCache(
    host=REDIS_HOST,
    port=int(REDIS_PORT),
    db=int(REDIS_RESULTS_DB),
    key_prefix="superset_results",
)


def _redis_cache(prefix: str) -> dict:
    return {
        "CACHE_TYPE": "RedisCache",
        "CACHE_DEFAULT_TIMEOUT": 3600,
        "CACHE_KEY_PREFIX": prefix,
        "CACHE_REDIS_HOST": REDIS_HOST,
        "CACHE_REDIS_PORT": REDIS_PORT,
        "CACHE_REDIS_DB": REDIS_RESULTS_DB,
    }


CACHE_CONFIG = _redis_cache("superset_")
FILTER_STATE_CACHE_CONFIG = _redis_cache("superset_filter_cache")
DATA_CACHE_CONFIG = _redis_cache("superset_data_")
THUMBNAIL_CACHE_CONFIG = _redis_cache("superset_thumbnails_")
# Global task framework (6.x): locks and signals between workers
DISTRIBUTED_COORDINATION_CONFIG = {
    "CACHE_TYPE": "RedisCache",
    "CACHE_KEY_PREFIX": "signal_",
    "CACHE_REDIS_URL": f"redis://{REDIS_HOST}:{REDIS_PORT}/2",
}
# flask-limiter reads ..._URI (prod's ..._URL was ignored: limits were kept in
# memory per gunicorn worker)
RATELIMIT_STORAGE_URI = f"redis://{REDIS_HOST}:{REDIS_PORT}/3"


# ---------------------------------------------------------------------------
# Dashboards e-mailed as PDF on a schedule (Word template -> PDF), task
# send_dashboard_report. Fields: see DASHBOARD_REPORT_SCHEDULES in
# superset/config.py. Test send (only to the given address):
#   docker exec superset6_app python -c "from superset.app import create_app;
#   from superset.tasks.report_export import send_scheduled_dashboard_report as s;
#   app = create_app(); ctx = app.app_context(); ctx.push();
#   print(s('BC_CLSP', to='you@example.com'))"
# ---------------------------------------------------------------------------
REPORT_EMAIL_HTML = """<html><body>
<div style="font-family:'Times New Roman', serif; font-size:13pt; line-height:1.5;">
<p>Kính gửi Ban Giám đốc SFT,<br>
Kính CC Ban Lãnh đạo CSC &amp; các đồng chí,</p>
<p>Hệ thống Báo cáo điều hành UMONEY kính gửi BÁO CÁO KẾT QUẢ KPI CHẤT LƯỢNG
DỊCH VỤ luỹ kế đến ngày <span style="color:#E14244;">{report_date}</span><br>
Chi tiết Báo cáo trong FILE ĐÍNH KÈM.</p>
<p>Trân trọng!</p>
</div></body></html>"""

DASHBOARD_REPORT_SCHEDULES = [
    {
        "name": "BC_CLSP",
        "dashboard_id": 231,
        # every day 08:30 (CeleryConfig.timezone below)
        "crontab": {"minute": "30", "hour": "8"},
        "timezone": "Asia/Ho_Chi_Minh",
        # daily template TMPL_RP_DAY.docx (WORD_EXPORT_TEMPLATE_BY_TIME_GRAIN),
        # report on yesterday
        "time_grain": "day",
        "date_offset_days": 1,
        "filename": "BC_CLSP_{date:%d%m%Y}.pdf",
        "subject": "BÁO CÁO CHẤT LƯỢNG DỊCH VỤ UMONEY (LUỸ KẾ) NGÀY {report_date}",
        "body_html": REPORT_EMAIL_HTML,
        "recipients": ["dungvv@fetek.vn"],
        "cc": [],
        "bcc": [],
        "executor": "admin",
        "dry_run": False,
    },
]


# ---------------------------------------------------------------------------
# Celery
# ---------------------------------------------------------------------------
class CeleryConfig:
    broker_url = f"redis://{REDIS_HOST}:{REDIS_PORT}/{REDIS_CELERY_DB}"
    result_backend = f"redis://{REDIS_HOST}:{REDIS_PORT}/{REDIS_RESULTS_DB}"

    imports = (
        "superset.sql_lab",
        "superset.tasks.scheduler",
        "superset.tasks.thumbnails",
        "superset.tasks.cache",
        "superset.tasks.slack",
        "superset.tasks.report_export",  # Word/PDF report export
    )

    task_routes = {
        "sql_lab.*": {"queue": "sql_lab"},
        "reports.scheduler": {"queue": "reports"},
        "reports.execute": {"queue": "reports"},
        "reports.prune_log": {"queue": "reports"},
        "cache-warmup": {"queue": "cache"},
        "thumbnails.*": {"queue": "cache"},
        # Chromium + LibreOffice: on the report workers (2 GB shm)
        "generate_dashboard_report": {"queue": "reports"},
        "send_dashboard_report": {"queue": "reports"},
    }
    # crontab schedules below are in local time (default would be UTC)
    timezone = "Asia/Ho_Chi_Minh"

    task_acks_late = True
    task_soft_time_limit = 1500
    task_time_limit = 1800
    worker_prefetch_multiplier = 1
    worker_max_tasks_per_child = 100
    worker_max_memory_per_child = 400000  # KB, 400 MB

    beat_schedule = {
        "reports.scheduler": {
            "task": "reports.scheduler",
            "schedule": crontab(minute="*/1", hour="*"),
            "options": {"expires": 120},
        },
        "reports.prune_log": {
            "task": "reports.prune_log",
            "schedule": crontab(minute=10, hour=0),
        },
        **{
            f"dashboard_report.{schedule['name']}": {
                "task": "send_dashboard_report",
                "schedule": crontab(**schedule["crontab"]),
                "args": (schedule["name"],),
                "options": {"expires": 3600},
            }
            for schedule in DASHBOARD_REPORT_SCHEDULES
            if schedule.get("enabled", True)
        },
    }

    worker_send_task_events = True
    task_send_sent_event = True
    broker_connection_retry = True
    broker_connection_retry_on_startup = True
    broker_connection_max_retries = 10
    broker_heartbeat = 30
    worker_disable_rate_limits = True


CELERY_CONFIG = CeleryConfig

FEATURE_FLAGS = {
    "ALERT_REPORTS": True,
    "ALERT_REPORT_TABS": True,
    "ENABLE_TEMPLATE_PROCESSING": True,
    "DASHBOARD_VIRTUALIZATION": False,
    "ALLOW_FULL_CSV_EXPORT": True,
    "ALLOW_ADHOC_SUBQUERY": True,
    "DASHBOARD_RBAC": True,
    # Chromium through Playwright (installed in the image); no chromedriver
    "PLAYWRIGHT_REPORTS_AND_THUMBNAILS": True,
}

# ---------------------------------------------------------------------------
# Report execution
# ---------------------------------------------------------------------------
# Same as prod, accepted risk (plan 11b): scheduled reports and cache warmup
# run as admin, so a report creator receives data rendered past their RLS.
# Tighter option: [ExecutorType.OWNER], after fixing owners without access.
ALERT_REPORTS_EXECUTORS = [FixedExecutor("admin")]
CACHE_WARMUP_EXECUTORS = [FixedExecutor("admin")]
# Keep CURRENT_USER: the export_report API renders with it, and admin here
# would let anyone who can see a dashboard get it rendered past RLS.
THUMBNAIL_EXECUTORS = [ExecutorType.CURRENT_USER]

# Send now bulk: reports are queued in waves of BATCH_SIZE, STAGGER_SECONDS
# apart (a dashboard screenshot takes 1-5 minutes). Prod had no cap (0); one
# request may now send at most 100 reports.
ALERT_REPORTS_SEND_NOW_MAX_BATCH = 100
ALERT_REPORTS_SEND_NOW_BATCH_SIZE = 2
ALERT_REPORTS_SEND_NOW_STAGGER_SECONDS = 90

ALERT_MINIMUM_INTERVAL = int(timedelta(minutes=1).total_seconds())
REPORT_MINIMUM_INTERVAL = int(timedelta(minutes=5).total_seconds())
CELERY_BEAT_SCHEDULER_EXPIRES = timedelta(seconds=120)

# ---------------------------------------------------------------------------
# Screenshots (Playwright)
# ---------------------------------------------------------------------------
WEBDRIVER_TYPE = "chrome"
WEBDRIVER_WINDOW = {
    "dashboard": (1600, 4000),
    "slice": (3000, 1200),
    # 2x screenshots; the PDF builder keeps the page size
    "pixel_density": 2,
}
WEBDRIVER_BASEURL = "http://superset:8088/"
WEBDRIVER_BASEURL_USER_FRIENDLY = "http://10.120.138.56:8080/"

# Slow dashboards: wait up to 3 min for the dashboard, 12 min for all charts
SCREENSHOT_LOCATE_WAIT = 180
SCREENSHOT_LOAD_WAIT = 720
SCREENSHOT_PLAYWRIGHT_DEFAULT_TIMEOUT = int(
    timedelta(minutes=12).total_seconds() * 1000
)
# Tall dashboards are captured in tiles (replaces prod's dynamic height)
SCREENSHOT_TILED_ENABLED = True

# Report PDF header / footer (superset/utils/pdf.py)
ALERT_REPORTS_PDF_LOGO = "/app/superset/static/assets/images/UM_Logo.png"
ALERT_REPORTS_PDF_SHOW_TITLE = True
ALERT_REPORTS_PDF_DATE_FORMAT = "Ngày %d/%m/%Y"
# Inter, like the chart titles: semi-bold title, regular date and page number
ALERT_REPORTS_PDF_FONT = "/app/pdf_assets/Inter-SemiBold.ttf"
ALERT_REPORTS_PDF_FONT_REGULAR = "/app/pdf_assets/Inter-Regular.ttf"
ALERT_REPORTS_PDF_PAGE_NUMBER = True
ALERT_REPORTS_PDF_PAGE_FORMAT = "Trang {page}"
ALERT_REPORTS_PDF_PAGE_POSITION = "right"
# the email also shows the pages, not only the PDF attachment
ALERT_REPORTS_PDF_INLINE_IMAGES = True

# ---------------------------------------------------------------------------
# Word / PDF report from a template (templates baked in /app/templates)
# ---------------------------------------------------------------------------
WORD_EXPORT_TEMPLATE_DASHBOARDS: list[str | int] = [231]
WORD_EXPORT_TEMPLATE_PATH = "/app/templates/TMPL_RP.docx"
WORD_EXPORT_TEMPLATE_BY_TIME_GRAIN: dict[str, str] = {
    "day": "/app/templates/TMPL_RP_DAY.docx",
    "week": "/app/templates/TMPL_RP_WEEK.docx",
    "custom": "/app/templates/TMPL_RP_WEEK.docx",
}
WORD_EXPORT_SOFFICE_BINARY = "soffice"
WORD_EXPORT_PDF_TIMEOUT = 180
WORD_EXPORT_CACHE_TIMEOUT = 3600
# Chart images like the 4.1.2 browser export: rows 1448 px wide (716 px
# half-width charts), 1 image px per CSS px. Use 2 for sharper (bigger) images.
WORD_EXPORT_GRID_WIDTH = 1448
WORD_EXPORT_PIXEL_DENSITY = 1

CSV_EXPORT = {"encoding": "utf-8-sig"}
VIDEO_WALL_CONFIG_PATH = os.environ.get(
    "VIDEO_WALL_CONFIG_PATH", "/app/video_wall_config.json"
)

# ---------------------------------------------------------------------------
# SQL / limits
# ---------------------------------------------------------------------------
SQLLAB_CTAS_NO_LIMIT = True
SUPERSET_WEBSERVER_TIMEOUT = 1200
SQL_MAX_ROW = 2000000
ROW_LIMIT = 1000000
VIZ_ROW_LIMIT = 10000
SQLLAB_ASYNC_TIME_LIMIT_SEC = 3600

# pendulum is not in 6.1: same output with the stdlib
JINJA_CONTEXT_ADDONS = {
    "current_datetime": lambda: datetime.now(ZoneInfo("Asia/Vientiane")).strftime(
        "%Y-%m-%dT%H:%M:%S"
    )
}

# ---------------------------------------------------------------------------
# Security: back on (prod had CSRF, sanitization and Talisman off).
# If something breaks during acceptance, loosen that one thing only.
# ---------------------------------------------------------------------------
# Gunicorn is published directly on 8080 (no reverse proxy), so X-Forwarded-*
# headers come from the client and must not be trusted. Turn it on (with
# PROXY_FIX_CONFIG = the number of hops) only behind a proxy that overwrites
# them, with 8080 closed to everything but that proxy.
ENABLE_PROXY_FIX = False
WTF_CSRF_ENABLED = True
# Handlebars charts need inline CSS: allow the style/class attributes. <style>
# blocks stay stripped (they could restyle the whole page), as do scripts and
# event handlers.
HTML_SANITIZATION = True
HTML_SANITIZATION_SCHEMA_EXTENSIONS = {
    "attributes": {"*": ["style", "className", "class"]},
}
TALISMAN_ENABLED = True
TALISMAN_CONFIG = {
    **TALISMAN_CONFIG,
    "content_security_policy": {
        **TALISMAN_CONFIG["content_security_policy"],
        # no 'unsafe-eval': the Handlebars plugin renders without eval
        # (renderTemplate.ts), so the default script-src stays as is
        # the video wall embeds dashboards / charts of this same Superset
        "frame-src": ["'self'"],
        "frame-ancestors": ["'self'"],
    },
}

ENABLE_CORS = True
CORS_OPTIONS = {
    "supports_credentials": True,
    "origins": ["http://localhost:8000"],
}

# ---------------------------------------------------------------------------
# Branding (6.x themes replace APP_NAME / APP_ICON)
# ---------------------------------------------------------------------------
APP_NAME = "Umoney"
THEME_DEFAULT = {
    **THEME_DEFAULT,
    "token": {
        **THEME_DEFAULT["token"],
        "brandAppName": "Umoney",
        "brandLogoAlt": "Umoney",
        "brandLogoUrl": "/static/assets/images/UM_Logo.png",
    },
}
FAVICONS = [{"href": "/static/assets/images/UM_Icon.png"}]
