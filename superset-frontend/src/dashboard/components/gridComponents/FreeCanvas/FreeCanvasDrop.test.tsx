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
  screen,
} from 'spec/helpers/testing-library';
import reducerIndex from 'spec/helpers/reducerIndex';
import { handleComponentDrop } from 'src/dashboard/actions/dashboardLayout';
import NewMarkdown from '../new/NewMarkdown';
import FreeCanvas from './FreeCanvas';

// Real react-dnd (HTML5 backend) and the real stock drop logic. The content of
// a component is replaced by a box that can be dragged like a real chart.
// the layout the mocked components read (they need no live state)
const mockState: { layout: any } = { layout: {} };

jest.mock('src/dashboard/containers/DashboardComponent', () => {
  /* eslint-disable global-require, @typescript-eslint/no-var-requires */
  const { Draggable } = require('src/dashboard/components/dnd/DragDroppable');
  return {
    __esModule: true,
    default: ({ id, parentId, index, depth }: any) => {
      const { layout } = mockState;
      return (
        <Draggable
          component={layout[id]}
          parentComponent={layout[parentId]}
          index={index}
          depth={depth}
          editMode
        >
          {({ dragSourceRef }: any) => (
            <div ref={dragSourceRef} data-test="child" data-id={id}>
              {id}
            </div>
          )}
        </Draggable>
      );
    },
  };
});

const node = (type: string, id: string, children: string[], meta = {}) => ({
  type,
  id,
  children,
  parents: [],
  meta,
});

// the free grid is 1000 x 400 and sits at the origin of the page
const rectOf = (element: HTMLElement) => {
  let box = { left: 0, top: 0, width: 1000, height: 400 };
  const item = element.closest<HTMLElement>('.free-canvas-item');
  if (item) {
    box = {
      left: parseFloat(item.style.left),
      top: parseFloat(item.style.top),
      width: parseFloat(item.style.width),
      height: parseFloat(item.style.height),
    };
  }
  return {
    ...box,
    x: box.left,
    y: box.top,
    right: box.left + box.width,
    bottom: box.top + box.height,
  } as DOMRect;
};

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

const at = (x: number, y: number) => ({ dataTransfer, clientX: x, clientY: y });

const setup = () => {
  const layout: any = {
    ROOT_ID: node('ROOT', 'ROOT_ID', ['GRID_ID']),
    GRID_ID: node('GRID', 'GRID_ID', ['CANVAS_ID']),
    CANVAS_ID: node('FREE_CANVAS', 'CANVAS_ID', ['A', 'B'], { height: 400 }),
    A: node('CHART', 'A', [], {
      chartId: 1,
      width: 4,
      height: 50,
      freeRect: { x: 0, y: 0, w: 0.3, h: 200 },
    }),
    B: node('CHART', 'B', [], {
      chartId: 2,
      width: 4,
      height: 50,
      freeRect: { x: 0.5, y: 0, w: 0.3, h: 200 },
    }),
  };
  mockState.layout = layout;
  const store: any = createStore(
    {
      dashboardLayout: { past: [], present: layout, future: [] },
      dashboardState: { editMode: true, hasUnsavedChanges: false },
    },
    reducerIndex,
  );
  render(
    <div>
      <NewMarkdown />
      <FreeCanvas
        id="CANVAS_ID"
        parentId="GRID_ID"
        component={layout.CANVAS_ID}
        parentComponent={layout.GRID_ID}
        index={0}
        depth={2}
        editMode
        handleComponentDrop={(result: any) =>
          store.dispatch(handleComponentDrop(result))
        }
        deleteComponent={() => {}}
      />
    </div>,
    { store, useDnd: true },
  );
  const state = () => store.getState().dashboardLayout.present;
  return {
    order: () => state().CANVAS_ID.children,
    rect: (id: string) => state()[id].meta.freeRect,
    height: () => state().CANVAS_ID.meta.height,
  };
};

const flow = () => document.querySelector('.free-canvas') as HTMLElement;
const surfaceDrop = (source: Element, grab: any, x: number, y: number) => {
  const target = flow();
  act(() => {
    fireEvent.dragStart(source, grab);
  });
  act(() => {
    fireEvent.dragEnter(target, at(x, y));
  });
  act(() => {
    fireEvent.dragOver(target, at(x, y));
  });
  const landing = document.querySelector<HTMLElement>('.free-canvas-landing');
  const shown = landing && {
    left: parseFloat(landing.style.left),
    top: parseFloat(landing.style.top),
    count: document.querySelectorAll('.free-canvas-landing').length,
  };
  act(() => {
    fireEvent.drop(target, at(x, y));
  });
  act(() => {
    fireEvent.dragEnd(source, at(x, y));
  });
  return shown;
};
const newCard = () => screen.getByTestId('new-component');
const chartNode = (id: string) =>
  screen.getAllByTestId('child').find(el => el.dataset.id === id)!;

beforeAll(() => {
  // jsdom has no DragEvent / PointerEvent: a MouseEvent carries the coordinates
  (window as any).DragEvent = MouseEvent;
  (window as any).PointerEvent = MouseEvent;
  jest
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function rect(this: HTMLElement) {
      return rectOf(this);
    });
});
afterAll(() => jest.restoreAllMocks());

test('dropped on a free place: it stays exactly there, even with gaps', () => {
  const { order, rect } = setup();
  // 4 of 12 columns x 50 units: 333 x 400, centered on the pointer (700, 450):
  // below B, not touching anything
  const shown = surfaceDrop(newCard(), { dataTransfer }, 700, 450);
  expect(order()).toHaveLength(3);
  const added = rect(order()[2]);
  expect(added.x).toBeCloseTo((700 - 333 / 2) / 1000, 3);
  expect(added.y).toBe(250);
  // the outline of where it lands was shown while dragging, at the same place
  expect(shown).toEqual({ left: 700 - 333 / 2, top: 250, count: 1 });
});

test('dropped on a chart: it settles next to it, nothing else moves', () => {
  const { rect } = setup();
  surfaceDrop(newCard(), { dataTransfer }, 450, 100);
  // A and B did not move
  expect(rect('A')).toEqual({ x: 0, y: 0, w: 0.3, h: 200 });
  expect(rect('B')).toEqual({ x: 0.5, y: 0, w: 0.3, h: 200 });
});

test('what is dropped never overlaps what is there', () => {
  const { order, rect } = setup();
  surfaceDrop(newCard(), { dataTransfer }, 450, 100);
  const added = rect(order()[2]);
  const overlap = (m: any, n: any) =>
    m.x < n.x + n.w && n.x < m.x + m.w && m.y < n.y + n.h && n.y < m.y + m.h;
  expect(overlap(added, rect('A'))).toBe(false);
  expect(overlap(added, rect('B'))).toBe(false);
});

test('dropped low: the free grid grows to hold it', () => {
  const { height, order, rect } = setup();
  surfaceDrop(newCard(), { dataTransfer }, 500, 390);
  const added = rect(order()[2]);
  expect(height()).toBeGreaterThanOrEqual(added.y + added.h);
});

test('a chart of the free grid moves where it is dropped, order untouched', () => {
  const { order, rect } = setup();
  // grabbed 50px from its left and top edges, dropped at (650, 450)
  surfaceDrop(chartNode('A'), at(50, 50), 650, 450);
  expect(order()).toEqual(['A', 'B']);
  expect(rect('A').x).toBeCloseTo(0.6);
  expect(rect('A').y).toBe(400);
  expect(rect('B')).toEqual({ x: 0.5, y: 0, w: 0.3, h: 200 });
});

test('a chart dropped on another one: the two trade places', () => {
  const { order, rect } = setup();
  // grabbed 50px inside A, dropped with the pointer on B
  const shown = surfaceDrop(chartNode('A'), at(50, 50), 650, 100);
  expect(rect('A')).toEqual({ x: 0.5, y: 0, w: 0.3, h: 200 });
  expect(rect('B')).toEqual({ x: 0, y: 0, w: 0.3, h: 200 });
  expect(order()).toEqual(['A', 'B']);
  // both new places were shown while dragging
  expect(shown?.count).toBe(2);
});

test('a chart from outside does not trade places, the one there stays', () => {
  const { rect } = setup();
  surfaceDrop(newCard(), { dataTransfer }, 650, 100);
  expect(rect('A')).toEqual({ x: 0, y: 0, w: 0.3, h: 200 });
  expect(rect('B')).toEqual({ x: 0.5, y: 0, w: 0.3, h: 200 });
});
