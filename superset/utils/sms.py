# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.
"""
Helpers for the SMS Alert: message templating and the partner SMS API client.

Settings are read from the environment. They can be put in a `.env` file next to
the `superset` folder (or the file pointed by `SMS_ENV_FILE`); variables already
present in the environment win over the file.

    SMS_BASE_URL         default http://10.120.54.43:8088
    SMS_SEND_URL         default {SMS_BASE_URL}/api/v3/sendSmsUmoneyBiz
    SMS_CLIENT_ID / SMS_CLIENT_SECRET / SMS_USERNAME / SMS_PASSWORD
                         OAuth password grant on {SMS_BASE_URL}/ewallet/token
    SMS_LOGIN_ID / SMS_LOGIN_PASSWORD
                         partner login done before sending
"""

from __future__ import annotations

import logging
import os
import re
from pathlib import Path
from typing import Any

import requests

logger = logging.getLogger(__name__)

SMS_ALERT_ICON = "⚠️"
DEFAULT_BASE_URL = "http://10.120.54.43:8088"
REQUEST_TIMEOUT = 20
# only these are read from the .env file, which usually holds other settings too
SMS_ENV_KEYS = {
    "SMS_BASE_URL",
    "SMS_SEND_URL",
    "SMS_CLIENT_ID",
    "SMS_CLIENT_SECRET",
    "SMS_USERNAME",
    "SMS_PASSWORD",
    "SMS_LOGIN_ID",
    "SMS_LOGIN_PASSWORD",
}
PLACEHOLDER_RE = re.compile(r"\{([^{}]+)\}")


def _read_env_file() -> dict[str, str]:
    path = Path(
        os.environ.get("SMS_ENV_FILE") or Path(__file__).resolve().parents[2] / ".env"
    )
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip().removeprefix("export ").strip()
        value = value.strip().strip("\"'")
        if value and key in SMS_ENV_KEYS:
            values[key] = value
    return values


def _env(file_values: dict[str, str], name: str) -> str:
    """
    Value of a setting: the environment wins over the .env file. It is stripped
    because a .env saved with Windows line endings leaves a trailing carriage
    return.
    """
    for candidate in (os.environ.get(name), file_values.get(name)):
        if candidate and candidate.strip():
            return candidate.strip()
    return ""


def _error_with_body(response: requests.Response) -> None:
    """raise_for_status, keeping the start of the server answer in the message"""
    try:
        response.raise_for_status()
    except requests.HTTPError as ex:
        body = (response.text or "").strip().replace("\n", " ")[:200]
        raise requests.HTTPError(f"{ex} | response: {body}", response=response) from ex


def render_sms_content(template: str, row: dict[str, Any]) -> str:
    """
    Replace every `{column}` of the template by the value of that column in the
    alert query row. Unknown placeholders are left untouched. The warning icon is
    always the first character of the message.
    """

    # column names are matched ignoring the case: Oracle turns an unquoted alias
    # like DoanhThu into DOANHTHU, the exact spelling wins when both exist
    folded = {str(column).casefold(): column for column in row}

    def replace(match: re.Match[str]) -> str:
        key = match.group(1).strip()
        if key not in row:
            if key.casefold() not in folded:
                return match.group(0)
            key = folded[key.casefold()]
        value = row[key]
        if value is None:
            return ""
        if isinstance(value, float) and value.is_integer():
            return str(int(value))
        return str(value)

    body = PLACEHOLDER_RE.sub(replace, template or "").strip()
    return f"{SMS_ALERT_ICON} {body}".strip()


def _mask_msisdn(msisdn: str) -> str:
    """Phone numbers stay out of info logs: keep the last 3 digits."""
    return f"***{msisdn[-3:]}" if len(msisdn) > 3 else "***"


def parse_msisdns(target: str) -> list[str]:
    """Phone numbers of the recipient, each one once (+856... and 856... are the
    same number), in the order they were typed."""
    msisdns: list[str] = []
    seen: set[str] = set()
    for item in re.split(r"[,;\s]+", target or ""):
        item = item.strip()
        key = item.lstrip("+")
        if item and key not in seen:
            seen.add(key)
            msisdns.append(item)
    return msisdns


class SmsClient:
    def __init__(self) -> None:
        self._file = _read_env_file()
        self.base_url = (_env(self._file, "SMS_BASE_URL") or DEFAULT_BASE_URL).rstrip(
            "/"
        )
        self.send_url = (
            _env(self._file, "SMS_SEND_URL")
            or f"{self.base_url}/api/v3/sendSmsUmoneyBiz"
        )

    def _get_access_token(self) -> str:
        response = requests.post(
            f"{self.base_url}/ewallet/token",
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            data={
                "username": _env(self._file, "SMS_USERNAME"),
                "password": _env(self._file, "SMS_PASSWORD"),
                "grant_type": "password",
            },
            auth=(
                _env(self._file, "SMS_CLIENT_ID"),
                _env(self._file, "SMS_CLIENT_SECRET"),
            ),
            timeout=REQUEST_TIMEOUT,
        )
        _error_with_body(response)
        token = response.json().get("access_token")
        if not token:
            raise ValueError("SMS API did not return an access token")
        return str(token)

    def _partner_login(self, token: str) -> None:
        response = requests.post(
            f"{self.base_url}/api/v1.0/partner/login",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "loginId": _env(self._file, "SMS_LOGIN_ID"),
                "password": _env(self._file, "SMS_LOGIN_PASSWORD"),
            },
            timeout=REQUEST_TIMEOUT,
        )
        _error_with_body(response)
        if response.json().get("responseCode") != "00000":
            raise ValueError("SMS partner login failed")

    def send(self, msisdns: list[str], content: str) -> int:
        """
        Send the content to every msisdn, returns how many were sent.
        A fresh token is requested for each call, and once more when the API
        reports it as expired.
        """
        token = self._get_access_token()
        self._partner_login(token)
        sent = 0
        for msisdn in msisdns:
            for attempt in range(2):
                response = requests.post(
                    self.send_url,
                    headers={
                        "Authorization": f"Bearer {token}",
                        "Content-Type": "application/json",
                        "Accept-Language": "vi",
                    },
                    json={"msisdn": msisdn, "content": content},
                    timeout=REQUEST_TIMEOUT,
                )
                logger.info(
                    "SMS response [%s][attempt=%s]: HTTP %s, %s bytes",
                    _mask_msisdn(msisdn),
                    attempt + 1,
                    response.status_code,
                    len(response.text or ""),
                )
                logger.debug("SMS response body: %s", response.text)
                body = (response.text or "").lower()
                if attempt == 0 and (
                    response.status_code == 401 or "token expired" in body
                ):
                    token = self._get_access_token()
                    self._partner_login(token)
                    continue
                _error_with_body(response)
                sent += 1
                break
        return sent
