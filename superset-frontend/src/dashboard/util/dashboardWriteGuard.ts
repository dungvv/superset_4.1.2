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

/**
 * Tells other browser tabs of the same dashboard that its metadata (native
 * filters, cross-filter scoping, ...) was saved, so they reload instead of
 * later overwriting it with their stale copy.
 */

const DASHBOARD_WRITES_CHANNEL = 'superset-dashboard-writes';
// Per tab: messages from this tab are ignored by itself
const TAB_ID = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function notifyDashboardMetadataSaved(id?: number | string): void {
  if (typeof BroadcastChannel === 'undefined' || !id) return;
  try {
    const channel = new BroadcastChannel(DASHBOARD_WRITES_CHANNEL);
    channel.postMessage({ id: Number(id), tabId: TAB_ID });
    channel.close();
  } catch {
    // BroadcastChannel may be unavailable (older browsers / private mode)
  }
}

export function subscribeDashboardMetadataSaved(
  dashboardId: number | string | undefined,
  onSavedInOtherTab: () => void,
): () => void {
  if (typeof BroadcastChannel === 'undefined' || !dashboardId) {
    return () => undefined;
  }
  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(DASHBOARD_WRITES_CHANNEL);
  } catch {
    return () => undefined;
  }
  channel.onmessage = (event: MessageEvent) => {
    if (
      event.data?.tabId !== TAB_ID &&
      Number(event.data?.id) === Number(dashboardId)
    ) {
      onSavedInOtherTab();
    }
  };
  return () => channel.close();
}
