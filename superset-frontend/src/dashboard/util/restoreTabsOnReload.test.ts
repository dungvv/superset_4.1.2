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
import { consumeTabsForReload, saveTabsForReload } from './restoreTabsOnReload';

const layout: any = {
  ROOT_ID: { id: 'ROOT_ID', type: 'ROOT', children: ['TABS-1'] },
  'TABS-1': { id: 'TABS-1', type: 'TABS', children: ['TAB-a', 'TAB-b'] },
  'TAB-a': {
    id: 'TAB-a',
    type: 'TAB',
    children: [],
    parents: ['ROOT_ID', 'TABS-1'],
  },
  'TAB-b': {
    id: 'TAB-b',
    type: 'TAB',
    children: [],
    parents: ['ROOT_ID', 'TABS-1'],
  },
};

beforeEach(() => sessionStorage.clear());

test('restores saved tabs once, for the same dashboard only', () => {
  saveTabsForReload(7, {
    activeTabs: ['TAB-b'],
    directPathToChild: ['ROOT_ID', 'TABS-1', 'TAB-b'],
  });
  expect(consumeTabsForReload(8, layout)).toBeUndefined();
  expect(consumeTabsForReload(7, layout)).toEqual({
    activeTabs: ['TAB-b'],
    directPathToChild: ['ROOT_ID', 'TABS-1', 'TAB-b'],
  });
  expect(consumeTabsForReload(7, layout)).toBeUndefined();
});

test('drops tabs and paths that no longer exist in the layout', () => {
  saveTabsForReload(7, {
    activeTabs: ['TAB-gone', 'TAB-a'],
    directPathToChild: ['ROOT_ID', 'TABS-1', 'TAB-gone'],
  });
  expect(consumeTabsForReload(7, layout)).toEqual({
    activeTabs: ['TAB-a'],
    directPathToChild: [],
  });
});

test('ignores corrupt storage', () => {
  sessionStorage.setItem('dashboard-tabs-reload-7', '{not json');
  expect(consumeTabsForReload(7, layout)).toBeUndefined();
});
