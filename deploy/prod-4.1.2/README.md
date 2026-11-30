# Cấu hình prod 4.1.2 (snapshot 2026-11-30)

Bản sao chỉ đọc từ `10.120.138.56:/opt/superset`, dùng làm gốc khi dựng `/opt/superset_6.1.0`. Không dùng để deploy trực tiếp.

| File | Ghi chú |
|---|---|
| `superset_config.py` | Nguyên văn, secret đều đọc từ env |
| `docker-compose-*.yml`, `Dockerfile_custom` | Nguyên văn, không chứa secret |
| `video_wall_config.json` | Nguyên văn |
| `pip-freeze.txt` | `pip freeze` trong container `superset_app` |
| `env-names.txt` | Chỉ tên biến của `/opt/superset/.env`, không có giá trị |

`superset_custom_auth.py` trên prod hardcode 7 thông tin đăng nhập API đối tác. Bản ở gốc repo là bản prod này nhưng đọc từ env: `EXT_BASE_URL`, `EXT_CLIENT_ID`, `EXT_CLIENT_SECRET`, `EXT_USERNAME`, `EXT_PASSWORD`, `EXT_LOGIN_ID`, `EXT_LOGIN_PASSWORD`. Giá trị khác với các biến `SMS_*`. Khi deploy bản repo, phải thêm 7 biến này vào `.env`, lấy giá trị từ file trên server.
