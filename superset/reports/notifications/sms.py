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
import logging

import requests

from superset.reports.models import ReportRecipientType
from superset.reports.notifications.base import BaseNotification
from superset.reports.notifications.exceptions import (
    NotificationParamException,
    NotificationUnprocessableException,
)
from superset.utils import json
from superset.utils.sms import parse_msisdns, SMS_ALERT_ICON, SmsClient

logger = logging.getLogger(__name__)


class SMSNotification(BaseNotification):  # pylint: disable=too-few-public-methods
    """
    Sends the SMS Alert text to the phone numbers of a report recipient
    """

    type = ReportRecipientType.SMS

    def send(self) -> None:
        msisdns = parse_msisdns(
            json.loads(self._recipient.recipient_config_json).get("target", "")
        )
        if not msisdns:
            raise NotificationParamException("No phone number to send the SMS to")
        text = self._content.text or ""
        content = (
            text if text.startswith(SMS_ALERT_ICON) else f"{SMS_ALERT_ICON} {text}"
        )
        try:
            SmsClient().send(msisdns, content)
        except (requests.RequestException, ValueError) as ex:
            raise NotificationUnprocessableException(f"SMS send failed: {ex}") from ex
