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
import {
  notifyDashboardMetadataSaved,
  subscribeDashboardMetadataSaved,
} from './dashboardWriteGuard';

test('reloads only for saves of the same dashboard from another tab', () => {
  const channels: any[] = [];
  (global as any).BroadcastChannel = class {
    onmessage?: (e: { data: unknown }) => void;

    constructor() {
      channels.push(this);
    }

    postMessage(data: unknown) {
      channels.forEach(c => c !== this && c.onmessage?.({ data }));
    }

    close() {
      channels.splice(channels.indexOf(this), 1);
    }
  };
  const onSaved = jest.fn();
  const unsubscribe = subscribeDashboardMetadataSaved(5, onSaved);

  notifyDashboardMetadataSaved(5); // same tab: ignored
  expect(onSaved).not.toHaveBeenCalled();

  channels[0].onmessage({ data: { id: 6, tabId: 'other' } });
  expect(onSaved).not.toHaveBeenCalled();
  channels[0].onmessage({ data: { id: 5, tabId: 'other' } });
  expect(onSaved).toHaveBeenCalledTimes(1);

  unsubscribe();
  expect(channels).toHaveLength(0);
  delete (global as any).BroadcastChannel;
});
