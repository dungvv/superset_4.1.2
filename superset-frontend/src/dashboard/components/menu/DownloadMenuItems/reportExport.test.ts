/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */
import { SupersetClient } from '@superset-ui/core';
import domToImage from 'dom-to-image-more';
import { downloadDashboardAsWord } from './reportExport';

jest.mock('dom-to-image-more', () => ({
  __esModule: true,
  default: { toPng: jest.fn(() => Promise.resolve('data:image/png;base64,x')) },
}));

jest.mock('@superset-ui/core', () => ({
  ...jest.requireActual('@superset-ui/core'),
  SupersetClient: { post: jest.fn() },
}));

const toasts = {
  addInfoToast: jest.fn(),
  addDangerToast: jest.fn(),
  addSuccessToast: jest.fn(),
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  document.body.innerHTML = `
    <div class="dashboard-component-chart-holder" style="grid-row: 1; grid-column: 1">
      <div class="chart-slice" data-test-chart-name="1. KPI A" data-test-chart-id="5">
        <div data-kpi-line-chart="true" data-kpi-group="common"
             data-kpi-status="passed" data-kpi-title="KPI A"></div>
      </div>
    </div>`;
  jest
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue({ width: 400, height: 300, top: 0, left: 0 } as DOMRect);
  window.history.pushState(
    {},
    '',
    '/superset/dashboard/7/?time_grain=day&current_start_date=2026-11-01&current_end_date=2026-11-29',
  );
  window.URL.createObjectURL = jest.fn(() => 'blob:x');
  window.URL.revokeObjectURL = jest.fn();
  (SupersetClient.post as jest.Mock).mockResolvedValue({
    blob: () => Promise.resolve(new Blob(['doc'])),
    headers: new Headers({
      'Content-Disposition': 'attachment; filename="Bao_cao.docx"',
    }),
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('posts captured charts, KPI counts and the URL period to export_word', async () => {
  const done = downloadDashboardAsWord(7, 'Báo cáo', toasts);
  await jest.runAllTimersAsync();
  await done;

  expect(domToImage.toPng).toHaveBeenCalled();
  const call = (SupersetClient.post as jest.Mock).mock.calls[0][0];
  expect(call.endpoint).toBe('/api/v1/dashboard/7/export_word/');
  expect(call.jsonPayload.charts[0].name).toBe('1. KPI A');
  expect(call.jsonPayload.time_grain).toBe('day');
  expect(call.jsonPayload.current_start_date).toBe('2026-11-01');
  expect(call.jsonPayload.kpi_counts.kpi_common_passed).toBe(1);
  expect(toasts.addSuccessToast).toHaveBeenCalled();
  expect(toasts.addDangerToast).not.toHaveBeenCalled();
});

test('reports an error when the dashboard has no charts', async () => {
  document.body.innerHTML = '';
  await downloadDashboardAsWord(7, 'X', toasts);
  expect(SupersetClient.post).not.toHaveBeenCalled();
  expect(toasts.addDangerToast).toHaveBeenCalledWith(
    'No charts found on this dashboard.',
  );
});
