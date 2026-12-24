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
import { createStore } from 'spec/helpers/testing-library';
import reducerIndex from 'spec/helpers/reducerIndex';
import { handleComponentDrop } from 'src/dashboard/actions/dashboardLayout';
import { NEW_COMPONENTS_SOURCE_ID } from './constants';
import isValidChild from './isValidChild';

// The free grid reuses the stock drop logic: a drop is an index in `children`.
const node = (type: string, id: string, children: string[], meta = {}) => ({
  type,
  id,
  children,
  parents: [],
  meta,
});

const setup = () => {
  const layout = {
    ROOT_ID: node('ROOT', 'ROOT_ID', ['GRID_ID']),
    GRID_ID: node('GRID', 'GRID_ID', ['ROW_ID', 'CANVAS_ID']),
    ROW_ID: node('ROW', 'ROW_ID', ['R1']),
    R1: node('CHART', 'R1', [], { chartId: 11, width: 4, height: 50 }),
    CANVAS_ID: node('FREE_CANVAS', 'CANVAS_ID', ['A', 'B', 'C'], {
      height: 400,
    }),
    A: node('CHART', 'A', [], { chartId: 1, width: 4, height: 50 }),
    B: node('CHART', 'B', [], { chartId: 2, width: 4, height: 50 }),
    C: node('CHART', 'C', [], { chartId: 3, width: 4, height: 50 }),
  };
  const store = createStore(
    {
      dashboardLayout: { past: [], present: layout, future: [] },
      dashboardState: { editMode: true, hasUnsavedChanges: false },
    },
    reducerIndex,
  );
  const children = (id: string) =>
    (store.getState() as any).dashboardLayout.present[id].children;
  return { store, children };
};

test('only charts, markdown and dynamic components go in a free grid', () => {
  const valid = (childType: string) =>
    isValidChild({ parentType: 'FREE_CANVAS', parentDepth: 1, childType });
  expect(valid('CHART')).toBe(true);
  expect(valid('MARKDOWN')).toBe(true);
  expect(valid('ROW')).toBe(false);
  expect(valid('FREE_CANVAS')).toBe(false);
  // and the free grid sits where a row does
  const inside = (parentType: string) =>
    isValidChild({ parentType, parentDepth: 1, childType: 'FREE_CANVAS' });
  expect(inside('GRID')).toBe(true);
  expect(inside('TAB')).toBe(true);
  expect(inside('ROW')).toBe(false);
});

test('a chart dropped between two others takes that place in the order', () => {
  const { store, children } = setup();
  store.dispatch(
    handleComponentDrop({
      source: { id: 'ROW_ID', type: 'ROW', index: 0 },
      dragging: { id: 'R1', type: 'CHART', meta: {} },
      destination: { id: 'CANVAS_ID', type: 'FREE_CANVAS', index: 1 },
    }) as any,
  );
  // what was there steps back
  expect(children('CANVAS_ID')).toEqual(['A', 'R1', 'B', 'C']);
});

test('moving inside the free grid reorders it', () => {
  const { store, children } = setup();
  store.dispatch(
    handleComponentDrop({
      source: { id: 'CANVAS_ID', type: 'FREE_CANVAS', index: 2 },
      dragging: { id: 'C', type: 'CHART', meta: {} },
      destination: { id: 'CANVAS_ID', type: 'FREE_CANVAS', index: 0 },
    }) as any,
  );
  expect(children('CANVAS_ID')).toEqual(['C', 'A', 'B']);
});

test('a chart can be dragged out to a row', () => {
  const { store, children } = setup();
  store.dispatch(
    handleComponentDrop({
      source: { id: 'CANVAS_ID', type: 'FREE_CANVAS', index: 1 },
      dragging: { id: 'B', type: 'CHART', meta: {} },
      destination: { id: 'ROW_ID', type: 'ROW', index: 1 },
    }) as any,
  );
  expect(children('CANVAS_ID')).toEqual(['A', 'C']);
  expect(children('ROW_ID')).toEqual(['R1', 'B']);
});

test('a new chart from the sidebar is inserted without a row around it', () => {
  const { store, children } = setup();
  store.dispatch(
    handleComponentDrop({
      source: { id: NEW_COMPONENTS_SOURCE_ID, type: 'NEW_COMPONENT_SOURCE' },
      dragging: { id: 'NEW_CHART_ID', type: 'CHART', meta: { chartId: 9 } },
      destination: { id: 'CANVAS_ID', type: 'FREE_CANVAS', index: 3 },
    }) as any,
  );
  const ids = children('CANVAS_ID');
  expect(ids).toHaveLength(4);
  const added = (store.getState() as any).dashboardLayout.present[ids[3]];
  expect(added.type).toBe('CHART');
  expect(added.meta.chartId).toBe(9);
});

test('emptying a free grid keeps it, unlike a row', () => {
  const { store, children } = setup();
  ['A', 'B', 'C'].forEach(id => {
    store.dispatch(
      handleComponentDrop({
        source: { id: 'CANVAS_ID', type: 'FREE_CANVAS', index: 0 },
        dragging: { id, type: 'CHART', meta: {} },
        destination: { id: 'GRID_ID', type: 'GRID', index: 0 },
      }) as any,
    );
  });
  expect(children('CANVAS_ID')).toEqual([]);
  expect(
    (store.getState() as any).dashboardLayout.present.CANVAS_ID,
  ).toBeTruthy();
});
