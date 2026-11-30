Put the Unitel logos here before building (they are baked into
/app/superset/static/assets/images/):

- UM_Logo.png, UM_Icon.png: app branding and the report PDF header
  (ALERT_REPORTS_PDF_LOGO)
- logo-com.png: logo of the chart Excel export (superset/utils/excel.py)

Copy them from the running 4.1.2 image:

    docker cp superset_app:/app/superset/static/assets/images/UM_Logo.png .
