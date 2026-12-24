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
  cleanup,
  createStore,
  fireEvent,
  render,
  screen,
} from 'spec/helpers/testing-library';
import reducerIndex from 'spec/helpers/reducerIndex';
import FreeCanvas from './FreeCanvas';

jest.mock('src/dashboard/components/dnd/DragDroppable', () => ({
  Draggable: ({ children }: any) => <div>{children({})}</div>,
}));
jest.mock('src/dashboard/containers/DashboardComponent', () => ({
  __esModule: true,
  default: ({ id, freeGrid }: any) => (
    <div data-test="child" data-id={id}>
      {freeGrid.width}x{freeGrid.height}
    </div>
  ),
}));

const WIDTH = 1000;

const canvas = (children: string[], height = 400) => ({
  type: 'FREE_CANVAS',
  id: 'CANVAS_ID',
  children,
  parents: ['ROOT_ID', 'GRID_ID'],
  meta: { height },
});
const chart = (id: string, freeRect?: object) => ({
  type: 'CHART',
  id,
  children: [],
  parents: ['ROOT_ID', 'GRID_ID', 'CANVAS_ID'],
  meta: { chartId: 1, width: 4, height: 50, ...(freeRect && { freeRect }) },
});
const layoutWith = (...items: any[]) => ({
  GRID_ID: {
    type: 'GRID',
    id: 'GRID_ID',
    children: ['CANVAS_ID'],
    parents: ['ROOT_ID'],
  },
  CANVAS_ID: canvas(items.map(item => item.id)),
  ...Object.fromEntries(items.map(item => [item.id, item])),
});

const deleteComponent = jest.fn();

const setup = (layout: Record<string, any>, editMode = true) => {
  const store = createStore(
    {
      dashboardLayout: { past: [], present: layout, future: [] },
      dashboardState: { editMode, hasUnsavedChanges: false },
    },
    reducerIndex,
  );
  render(
    <FreeCanvas
      id="CANVAS_ID"
      parentId="GRID_ID"
      component={layout.CANVAS_ID}
      parentComponent={layout.GRID_ID}
      index={0}
      depth={2}
      editMode={editMode}
      handleComponentDrop={jest.fn()}
      deleteComponent={deleteComponent}
    />,
    { store, useDnd: true },
  );
  return store;
};
const stored = (store: any, id: string) =>
  store.getState().dashboardLayout.present[id].meta;

const cellOf = (childId: string) =>
  screen
    .getAllByTestId('child')
    .find(el => el.dataset.id === childId)!
    .closest('.free-canvas-item') as HTMLElement;
const handleOf = (childId: string, handle: string) =>
  cellOf(childId).querySelector(
    `[data-free-canvas-handle="${handle}"]`,
  ) as HTMLElement;

const resizeWith = (handle: HTMLElement, dx: number, dy: number) => {
  fireEvent.pointerDown(handle, { clientX: 100, clientY: 100, button: 0 });
  fireEvent(
    window,
    new MouseEvent('pointermove', { clientX: 100 + dx, clientY: 100 + dy }),
  );
  fireEvent(
    window,
    new MouseEvent('pointerup', { clientX: 100 + dx, clientY: 100 + dy }),
  );
};

beforeAll(() => {
  // jsdom has no PointerEvent: a MouseEvent carries the coordinates
  (window as any).PointerEvent = MouseEvent;
  jest
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue({ width: WIDTH, height: 400, left: 0, top: 0 } as DOMRect);
});
afterAll(() => jest.restoreAllMocks());
beforeEach(() => deleteComponent.mockClear());

test('places each component by its stored fraction of the width', () => {
  setup(layoutWith(chart('A', { x: 0.1, y: 20, w: 0.5, h: 300 })));
  expect(screen.getByTestId('child')).toHaveTextContent('500x300');
  expect(cellOf('A')).toHaveStyle({
    left: '100px',
    top: '20px',
    width: '500px',
    height: '300px',
  });
});

test('anywhere is fine: there can be gaps, even a chart far from the others', () => {
  setup(
    layoutWith(
      chart('A', { x: 0, y: 0, w: 0.2, h: 100 }),
      chart('B', { x: 0.7, y: 800, w: 0.2, h: 100 }),
    ),
  );
  expect(cellOf('B')).toHaveStyle({ left: '700px', top: '800px' });
});

test('components without a place go to the first free gap, with their size', () => {
  setup(layoutWith(chart('A', { x: 0, y: 0, w: 0.5, h: 320 }), chart('B')));
  // 4 of 12 columns, 50 units of 8px
  expect(cellOf('B')).toHaveStyle({
    left: '500px',
    top: '0px',
    width: '333px',
    height: '400px',
  });
});

test('the free grid is at least as high as what is in it', () => {
  setup(layoutWith(chart('A', { x: 0, y: 700, w: 0.2, h: 300 })));
  expect(document.querySelector('.free-canvas')).toHaveStyle({
    height: '1000px',
  });
});

test('no handles nor toolbars outside of edit mode', () => {
  setup(layoutWith(chart('A', { x: 0, y: 0, w: 0.3, h: 200 })), false);
  expect(
    screen.queryByTestId('free-canvas-item-toolbar'),
  ).not.toBeInTheDocument();
  expect(cellOf('A').querySelector('[data-free-canvas-handle]')).toBeNull();
});

test('a handle resizes pixel by pixel', () => {
  const store = setup(
    layoutWith(chart('A', { x: 0.1, y: 50, w: 0.3, h: 200 })),
  );
  resizeWith(handleOf('A', 'se'), 37, 11);
  expect(stored(store, 'A').freeRect).toEqual({
    x: 0.1,
    y: 50,
    w: 0.337,
    h: 211,
  });
  // from the top left corner the other edges stay
  resizeWith(handleOf('A', 'nw'), -20, -10);
  expect(stored(store, 'A').freeRect).toEqual({
    x: 0.08,
    y: 40,
    w: 0.357,
    h: 221,
  });
});

test('a resize stops at the neighbour, and does not move it', () => {
  const store = setup(
    layoutWith(
      chart('A', { x: 0, y: 0, w: 0.3, h: 200 }),
      chart('B', { x: 0.5, y: 0, w: 0.3, h: 200 }),
    ),
  );
  resizeWith(handleOf('A', 'e'), 100, 0);
  expect(stored(store, 'A').freeRect.w).toBeCloseTo(0.4);
  // one step too far: it stays where it last fitted
  fireEvent.pointerDown(handleOf('A', 'e'), {
    clientX: 100,
    clientY: 100,
    button: 0,
  });
  fireEvent(
    window,
    new MouseEvent('pointermove', { clientX: 300, clientY: 100 }),
  );
  fireEvent(
    window,
    new MouseEvent('pointerup', { clientX: 300, clientY: 100 }),
  );
  expect(stored(store, 'A').freeRect.w).toBeLessThanOrEqual(0.5);
  expect(stored(store, 'B').freeRect).toEqual({ x: 0.5, y: 0, w: 0.3, h: 200 });
});

test('a click on a handle is not a resize', () => {
  const store = setup(layoutWith(chart('A', { x: 0, y: 0, w: 0.3, h: 200 })));
  resizeWith(handleOf('A', 'se'), 0, 0);
  expect(stored(store, 'A').freeRect).toEqual({ x: 0, y: 0, w: 0.3, h: 200 });
});

test('every component has its own delete button, and so has the free grid', () => {
  setup(
    layoutWith(
      chart('A', { x: 0, y: 0, w: 0.3, h: 200 }),
      chart('B', { x: 0.5, y: 0, w: 0.3, h: 200 }),
    ),
  );
  const toolbars = screen.getAllByTestId('free-canvas-item-toolbar');
  expect(toolbars).toHaveLength(2);
  fireEvent.click(toolbars[1].querySelector('[role="button"]')!);
  expect(deleteComponent).toHaveBeenCalledWith('B', 'CANVAS_ID');
  fireEvent.click(
    screen.getByTestId('free-canvas-toolbar').querySelector('[role="button"]')!,
  );
  expect(deleteComponent).toHaveBeenCalledWith('CANVAS_ID', 'GRID_ID');
  expect(screen.getByText('Free grid')).toBeInTheDocument();
  cleanup();
});
