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
  act,
  createStore,
  fireEvent,
  render,
} from 'spec/helpers/testing-library';
import reducerIndex from 'spec/helpers/reducerIndex';
import DashboardGrid from 'src/dashboard/containers/DashboardGrid';

// The real dashboard grid, rows, charts and free grids with the real drag and
// drop: only what a chart draws is replaced.
jest.mock('src/dashboard/components/gridComponents/Chart', () => ({
  __esModule: true,
  default: ({ id }: any) => <div data-test="chart">chart {id}</div>,
}));

const node = (
  type: string,
  id: string,
  children: string[],
  meta = {},
  parents: string[] = [],
) => ({ type, id, children, parents, meta });

const dataTransfer = {
  setData() {},
  getData: () => '',
  setDragImage() {},
  effectAllowed: 'all',
  dropEffect: 'move',
  types: [],
  files: [],
  items: [],
};
const at = { dataTransfer, clientX: 5, clientY: 5 };

const setup = () => {
  const layout: any = {
    ROOT_ID: node('ROOT', 'ROOT_ID', ['GRID_ID']),
    GRID_ID: node('GRID', 'GRID_ID', ['ROW1', 'GRID_1', 'GRID_2'], {}, [
      'ROOT_ID',
    ]),
    ROW1: node('ROW', 'ROW1', ['R1'], {}, ['ROOT_ID', 'GRID_ID']),
    R1: node('CHART', 'R1', [], { chartId: 1, width: 4, height: 50 }, [
      'ROOT_ID',
      'GRID_ID',
      'ROW1',
    ]),
    GRID_1: node('FREE_CANVAS', 'GRID_1', ['A'], { height: 400 }, [
      'ROOT_ID',
      'GRID_ID',
    ]),
    A: node(
      'CHART',
      'A',
      [],
      {
        chartId: 2,
        width: 4,
        height: 50,
        freeRect: { x: 0, y: 0, w: 0.3, h: 200 },
      },
      ['ROOT_ID', 'GRID_ID', 'GRID_1'],
    ),
    GRID_2: node('FREE_CANVAS', 'GRID_2', ['B'], { height: 400 }, [
      'ROOT_ID',
      'GRID_ID',
    ]),
    B: node(
      'CHART',
      'B',
      [],
      {
        chartId: 3,
        width: 4,
        height: 50,
        freeRect: { x: 0, y: 0, w: 0.3, h: 200 },
      },
      ['ROOT_ID', 'GRID_ID', 'GRID_2'],
    ),
  };
  const store: any = createStore(
    {
      dashboardLayout: { past: [], present: layout, future: [] },
      dashboardState: { editMode: true, hasUnsavedChanges: false },
      dashboardInfo: { id: 1, dash_edit_perm: true },
      dashboardFilters: {},
      charts: {},
      sliceEntities: { slices: {} },
      nativeFilters: { filters: {} },
      dataMask: {},
      user: {},
    },
    reducerIndex,
  );
  const { container } = render(
    <DashboardGrid
      depth={1}
      gridComponent={layout.GRID_ID}
      width={1000}
      isComponentVisible
    />,
    { store, useDnd: true, useRouter: true },
  );
  const grips = container.querySelectorAll('.free-canvas-toolbar__drag');
  return {
    container,
    // the drag handle of the 1st / 2nd free grid
    grips: [grips[0], grips[1]],
    surfaces: Array.from(container.querySelectorAll('.free-canvas')),
    layout: () => store.getState().dashboardLayout.present,
    outlines: () => container.querySelectorAll('.free-canvas-landing').length,
  };
};

test('a free grid dragged over another one shows nothing and drops nothing', () => {
  const { grips, surfaces, layout, outlines } = setup();
  act(() => {
    fireEvent.dragStart(grips[1], at);
  });
  act(() => {
    fireEvent.dragEnter(surfaces[0], at);
  });
  act(() => {
    fireEvent.dragOver(surfaces[0], at);
  });
  // a free grid does not go inside a free grid: no outline of where it lands
  expect(outlines()).toBe(0);
  act(() => {
    fireEvent.drop(surfaces[0], at);
  });
  act(() => {
    fireEvent.dragEnd(grips[1], at);
  });
  expect(outlines()).toBe(0);
  // and nothing moved
  expect(layout().GRID_ID.children).toEqual(['ROW1', 'GRID_1', 'GRID_2']);
  expect(layout().GRID_1.children).toEqual(['A']);
  expect(layout().GRID_2.children).toEqual(['B']);
});

test('a free grid dragged up above a row is moved, as a whole', () => {
  const { grips, container, layout, outlines } = setup();
  const zones = Array.from(
    container.querySelectorAll('.empty-droptarget'),
  ).filter(zone => !zone.closest('.free-canvas'));
  act(() => {
    fireEvent.dragStart(grips[0], at);
  });
  act(() => {
    fireEvent.dragEnter(zones[0], at);
  });
  act(() => {
    fireEvent.dragOver(zones[0], at);
  });
  act(() => {
    fireEvent.drop(zones[0], at);
  });
  act(() => {
    fireEvent.dragEnd(grips[0], at);
  });
  // above the row, with its content, nothing duplicated nor nested
  expect(layout().GRID_ID.children).toEqual(['GRID_1', 'ROW1', 'GRID_2']);
  expect(layout().GRID_1.children).toEqual(['A']);
  expect(layout().ROW1.children).toEqual(['R1']);
  expect(outlines()).toBe(0);
});

test('a component dragged inside a free grid is drawn as a plain box, not as a picture of the chart', () => {
  // jsdom has no layout: the free grid needs a width to place its cells
  const rect = jest
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue({ width: 1000, height: 400, left: 0, top: 0 } as DOMRect);
  const { container } = setup();
  const source = container.querySelector(
    '.free-canvas-item [data-test="dashboard-component-chart-holder"]',
  ) as HTMLElement;
  expect(source).not.toBeNull();
  expect(
    document.querySelector('[data-test="free-canvas-drag-ghost"]'),
  ).toBeNull();
  act(() => {
    fireEvent.dragStart(source, at);
  });
  expect(
    document.querySelector('[data-test="free-canvas-drag-ghost"]'),
  ).not.toBeNull();
  act(() => {
    fireEvent.dragEnd(source, at);
  });
  expect(
    document.querySelector('[data-test="free-canvas-drag-ghost"]'),
  ).toBeNull();
  rect.mockRestore();
});
