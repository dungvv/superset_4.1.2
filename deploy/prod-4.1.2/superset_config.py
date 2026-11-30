try:
    import pymysql
    pymysql.install_as_MySQLdb()
except ImportError:
    pass

import logging
import os
from datetime import timedelta

import pendulum
from celery.schedules import crontab
from flask_caching.backends.rediscache import RedisCache
from superset_custom_auth import ExternalAPIAuthManager

logger = logging.getLogger()

# Auth config
AUTH_TYPE = 1
CUSTOM_SECURITY_MANAGER = ExternalAPIAuthManager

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

DATABASE_DIALECT = os.getenv("DATABASE_DIALECT", "postgresql+psycopg2")
DATABASE_USER = os.getenv("DATABASE_USER")
DATABASE_PASSWORD = os.getenv("DATABASE_PASSWORD")
DATABASE_HOST = os.getenv("DATABASE_HOST")
DATABASE_PORT = os.getenv("DATABASE_PORT", "5432")
DATABASE_DB = os.getenv("DATABASE_DB")

EXAMPLES_USER = os.getenv("EXAMPLES_USER")
EXAMPLES_PASSWORD = os.getenv("EXAMPLES_PASSWORD")
EXAMPLES_HOST = os.getenv("EXAMPLES_HOST")
EXAMPLES_PORT = os.getenv("EXAMPLES_PORT")
EXAMPLES_DB = os.getenv("EXAMPLES_DB")

SQLALCHEMY_DATABASE_URI = (
    f"{DATABASE_DIALECT}://"
    f"{DATABASE_USER}:{DATABASE_PASSWORD}@"
    f"{DATABASE_HOST}:{DATABASE_PORT}/{DATABASE_DB}"
)

SQLALCHEMY_EXAMPLES_URI = (
    f"{DATABASE_DIALECT}://"
    f"{EXAMPLES_USER}:{EXAMPLES_PASSWORD}@"
    f"{EXAMPLES_HOST}:{EXAMPLES_PORT}/{EXAMPLES_DB}"
)

# Connection pool settings
SQLALCHEMY_POOL_SIZE = 10
SQLALCHEMY_MAX_OVERFLOW = 5
SQLALCHEMY_POOL_TIMEOUT = 300


REDIS_HOST = os.getenv("REDIS_HOST", "redis")
REDIS_PORT = os.getenv("REDIS_PORT", "6379")
REDIS_CELERY_DB = os.getenv("REDIS_CELERY_DB", "0")
REDIS_RESULTS_DB = os.getenv("REDIS_RESULTS_DB", "1")

RESULTS_BACKEND = RedisCache(
    host=f"{REDIS_HOST}",
    port=f"{REDIS_PORT}",
    db=f"{REDIS_RESULTS_DB}",
    key_prefix="superset_results",
)

CACHE_CONFIG = {
    "CACHE_TYPE": "RedisCache",
    "CACHE_DEFAULT_TIMEOUT": 3600,
    "CACHE_KEY_PREFIX": "superset_",
    "CACHE_REDIS_HOST": REDIS_HOST,
    "CACHE_REDIS_PORT": REDIS_PORT,
    "CACHE_REDIS_DB": REDIS_RESULTS_DB,
}

FILTER_STATE_CACHE_CONFIG = {
    "CACHE_TYPE": "RedisCache",
    "CACHE_DEFAULT_TIMEOUT": 3600,
    "CACHE_KEY_PREFIX": "superset_filter_cache",
    "CACHE_REDIS_HOST": REDIS_HOST,
    "CACHE_REDIS_PORT": REDIS_PORT,
    "CACHE_REDIS_DB": REDIS_RESULTS_DB,
}

DATA_CACHE_CONFIG = {
    "CACHE_TYPE": "RedisCache",
    "CACHE_DEFAULT_TIMEOUT": 3600,
    "CACHE_KEY_PREFIX": "superset_data_",
    "CACHE_REDIS_HOST": REDIS_HOST,
    "CACHE_REDIS_PORT": REDIS_PORT,
    "CACHE_REDIS_DB": REDIS_RESULTS_DB,
}

THUMBNAIL_CACHE_CONFIG = {
    "CACHE_TYPE": "RedisCache",
    "CACHE_DEFAULT_TIMEOUT": 3600,
    "CACHE_KEY_PREFIX": "superset_thumbnails_",
    "CACHE_REDIS_HOST": REDIS_HOST,
    "CACHE_REDIS_PORT": REDIS_PORT,
    "CACHE_REDIS_DB": REDIS_RESULTS_DB,
}


class CeleryConfig:
    broker_url = f"redis://{REDIS_HOST}:{REDIS_PORT}/{REDIS_CELERY_DB}"
    result_backend = f"redis://{REDIS_HOST}:{REDIS_PORT}/{REDIS_RESULTS_DB}"

    imports = (
        "superset.sql_lab",  # SQL Lab tasks
        "superset.tasks.scheduler",  # Reports tasks
        "superset.tasks.thumbnails",  # Thumbnail tasks
        "superset.tasks.cache",  # Cache warmup tasks
        "superset.tasks.report_export",
    )

    task_routes = {
        "sql_lab.*": {"queue": "sql_lab"},
        "reports.scheduler": {"queue": "reports"},
        "reports.execute": {"queue": "reports"},
        "reports.prune_log": {"queue": "reports"},
        "cache-warmup": {"queue": "cache"},
        "thumbnails.*": {"queue": "cache"},
    }

    # Worker settings
    task_acks_late = True
    task_soft_time_limit = 1500  # 10 minutes soft limit
    task_time_limit = 1800  # 11 minutes hard limit
    worker_prefetch_multiplier = 1
    worker_max_tasks_per_child = 100
    worker_max_memory_per_child = 400000  # 400MB limit

    # Beat schedule
    beat_schedule = {
        "reports.scheduler": {
            "task": "reports.scheduler",
            "schedule": crontab(minute="*/1", hour="*"),  # Every 1 minutes
            "options": {
                "expires": 120,
            },
        },
        "reports.prune_log": {
            "task": "reports.prune_log",
            "schedule": crontab(minute=10, hour=0),  # Daily at 00:10
        },
    }

    worker_send_task_events = True
    task_send_sent_event = True

    broker_connection_retry = True
    broker_connection_retry_on_startup = True
    broker_connection_max_retries = 10
    broker_heartbeat = 30

    # Other settings
    worker_disable_rate_limits = True


CELERY_CONFIG = CeleryConfig

FEATURE_FLAGS = {
    "ALERT_REPORTS": True,
    "ALERT_REPORT_TABS": True,
    "ENABLE_TEMPLATE_PROCESSING": True,
    "DASHBOARD_VIRTUALIZATION": False,
    "ALLOW_FULL_CSV_EXPORT": True,
    "ALLOW_FULL_EXCEL_EXPORT": True,
    "DASHBOARD_NATIVE_FILTERS_SET": True,
    "DASHBOARD_CACHE": True,
    "ALLOW_ADHOC_SUBQUERY": True,
    "DASHBOARD_RBAC": True,
    #"DASHBOARD_FREE_GRID": True,
}
ALERT_REPORTS_NOTIFICATION_DRY_RUN = False

# Send now bulk
# 0 = no cap; reports are queued in waves of BATCH_SIZE, STAGGER_SECONDS apart.
# A dashboard screenshot takes 1-5 minutes: 4 reports every 15s ran ~6 dashboards
# at once and Chrome timed out (02/11/2026), so 2 reports every 90s.
ALERT_REPORTS_SEND_NOW_MAX_BATCH = 0
ALERT_REPORTS_SEND_NOW_BATCH_SIZE = 2
ALERT_REPORTS_SEND_NOW_STAGGER_SECONDS = 90

WEBDRIVER_TYPE = "chrome"
WEBDRIVER_WINDOW = {
    "dashboard": (1600, 4000),
    "slice": (3000, 1200),
    # same as --force-device-scale-factor in CHROME_OPTIONS below; the PDF
    # builder uses it to keep the page size while the screenshots are 2x
    "pixel_density": 2,
}
CHROME_DRIVER_PATH = "/usr/bin/chromedriver"

CHROME_OPTIONS = [
    "--headless",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--window-size=1920,1080",
    "--disable-extensions",
    "--disable-setuid-sandbox",
    "--disable-infobars",
    "--force-device-scale-factor=2.0",
    "--high-dpi-support=2.0",
]
WEBDRIVER_OPTION_ARGS = CHROME_OPTIONS

WEBDRIVER_BASEURL = "http://superset:8088/"
WEBDRIVER_BASEURL_USER_FRIENDLY = "http://10.120.138.56/"

# Screenshot settings
# Max wait for the dashboard element and for ALL chart containers to become
# visible. The Superset default (10s) is too short for slow dashboards.
SCREENSHOT_LOCATE_WAIT = 180
SCREENSHOT_LOAD_WAIT = 720
SCREENSHOT_SELENIUM_ANIMATION_WAIT = 5
SCREENSHOT_SELENIUM_NAVIGATION_TIMEOUT = 720
# Page load (HTML + JS bundles, not chart data) normally takes seconds; a page
# still loading after 2 minutes is a hung browser, so give up and retry once
# with a fresh one instead of waiting 12 minutes.
SCREENSHOT_SELENIUM_PAGE_LOAD_TIMEOUT = 600
SCREENSHOT_SELENIUM_LOAD_RETRIES = 1
SCREENSHOT_SELENIUM_WINDOW_SIZE = (1920, 1080)
SCREENSHOT_SELENIUM_RETRIES = 2
SCREENSHOT_SELENIUM_CHECK_ERRORS_ON_EXIT = True

# Dynamic height: detect actual DOM content height before screenshotting.
# Eliminates white space on short dashboards and prevents cutoff on long ones.
SCREENSHOT_DYNAMIC_HEIGHT = True
SCREENSHOT_DYNAMIC_HEIGHT_PADDING = 100  # extra pixels below content
SCREENSHOT_DYNAMIC_HEIGHT_MAX = 8000  # safety cap in pixels

# Report PDF header: logo on the left, the report's name and the day the
# report is generated in the middle (see superset/utils/pdf.py)
ALERT_REPORTS_PDF_LOGO = "/app/superset/static/assets/images/UM_Logo.png"
ALERT_REPORTS_PDF_SHOW_TITLE = True
ALERT_REPORTS_PDF_DATE_FORMAT = "Ngày %d/%m/%Y"
# same font as the chart titles of Superset (Inter): semi-bold for the title,
# regular for the date line and the page number
ALERT_REPORTS_PDF_FONT = "/app/pdf_assets/Inter-SemiBold.ttf"
ALERT_REPORTS_PDF_FONT_REGULAR = "/app/pdf_assets/Inter-Regular.ttf"
ALERT_REPORTS_PDF_PAGE_NUMBER = True
ALERT_REPORTS_PDF_PAGE_FORMAT = "Trang {page}"
ALERT_REPORTS_PDF_PAGE_POSITION = "right"
# the email also shows the pages, not only the PDF attachment
ALERT_REPORTS_PDF_INLINE_IMAGES = True

# Authentication for screenshots
SCREENSHOT_SELENIUM_USER = "admin"
SCREENSHOT_REPLACE_LOCATOR = False
SCREENSHOT_WAIT_FOR_INITIALIZATION = True


ALERT_MINIMUM_INTERVAL = int(timedelta(minutes=1).total_seconds())
REPORT_MINIMUM_INTERVAL = int(timedelta(minutes=5).total_seconds())
CELERY_BEAT_SCHEDULER_EXPIRES = timedelta(seconds=120)

# Allow css style for using handlebar charts
HTML_SANITIZATION = False

SQLLAB_CTAS_NO_LIMIT = True
SUPERSET_WEBSERVER_TIMEOUT = 1200

SQL_MAX_ROW = 2000000
ROW_LIMIT = 1000000
VIZ_ROW_LIMIT = 10000
SQLLAB_ASYNC_TIME_LIMIT_SEC = 3600


ENABLE_PROXY_FIX = True
WTF_CSRF_ENABLED = False
TALISMAN_ENABLED = False
CONTENT_SECURITY_POLICY_WARNING = False

APP_NAME = "Umoney"
APP_ICON = "/static/assets/images/UM_Logo.png"
FAVICONS = [{"href": "/static/assets/images/UM_Icon.png"}]

RATELIMIT_STORAGE_URL = f"redis://{REDIS_HOST}:{REDIS_PORT}"

ENABLE_CORS = True
CORS_OPTIONS = {
    "supports_credentials": True,
    "origins": ["http://localhost:8000",],
}

JINJA_CONTEXT_ADDONS = {
    "current_datetime": lambda: pendulum.now("Asia/Vientiane").format(
        "YYYY-MM-DD[T]HH:mm:ss"
    )
}

WORD_EXPORT_TEMPLATE_DASHBOARDS: list[str | int] = [231]
WORD_EXPORT_TEMPLATE_PATH = "/app/templates/TMPL_RP.docx"

# Template paths by time_grain: use different templates for daily vs other reports
# If a time_grain key is not found, falls back to WORD_EXPORT_TEMPLATE_PATH
WORD_EXPORT_TEMPLATE_BY_TIME_GRAIN: dict[str, str] = {
    "day": "/app/templates/TMPL_RP_DAY.docx",
    "week": "/app/templates/TMPL_RP_WEEK.docx",
    "custom": "/app/templates/TMPL_RP_WEEK.docx",
    # "month": "TMPL_RP_MONTH.docx",
    # Other time_grains (week/month/quarter/year/custom) will use WORD_EXPORT_TEMPLATE_PATH
}

# Server-side report export (POST /api/v1/dashboard/<id>/export_report/).
# PDF output renders the .docx then converts it with LibreOffice so the result
# matches the Word template; requires libreoffice-writer on the worker image.
WORD_EXPORT_SOFFICE_BINARY = "soffice"
WORD_EXPORT_PDF_TIMEOUT = 180
WORD_EXPORT_CACHE_TIMEOUT = 3600


# Config CSV
CSV_EXPORT = {"encoding": "utf-8-sig"}

# Video Wall configuration
# Path to video wall config file (JSON format)
VIDEO_WALL_CONFIG_PATH = os.environ.get("VIDEO_WALL_CONFIG_PATH", "video_wall_config.json")
