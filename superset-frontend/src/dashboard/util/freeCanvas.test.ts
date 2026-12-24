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
  bottomOf,
  clampBox,
  defaultSize,
  findFreeSpot,
  overlaps,
  planDrop,
  pxToRect,
  rectToPx,
  resizeBox,
  settle,
  swapBoxes,
} from './freeCanvas';

const W = 1000;
const box = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  width,
  height,
});

test('converts between fractions and pixels', () => {
  const px = box(250, 40, 500, 300);
  const rect = pxToRect(px, W);
  expect(rect).toEqual({ x: 0.25, y: 40, w: 0.5, h: 300 });
  expect(rectToPx(rect, W)).toEqual(px);
  // the layout follows the width of the free grid
  expect(rectToPx(rect, 500)).toEqual(box(125, 40, 250, 300));
});

test('a component without a size gets what its row gave it', () => {
  // 4 of 12 columns, 50 units of 8px
  expect(defaultSize({ width: 4, height: 50 }, W)).toEqual({
    width: 333,
    height: 400,
  });
  expect(defaultSize(undefined, W)).toEqual({ width: 333, height: 400 });
});

test('boxes that only touch do not overlap', () => {
  expect(overlaps(box(0, 0, 100, 100), box(100, 0, 100, 100))).toBe(false);
  expect(overlaps(box(0, 0, 100, 100), box(99, 0, 100, 100))).toBe(true);
});

test('clampBox keeps a box inside the free grid', () => {
  expect(clampBox(box(-50, -10, 300, 200), W)).toEqual(box(0, 0, 300, 200));
  expect(clampBox(box(900, 10, 300, 200), W)).toEqual(box(700, 10, 300, 200));
});

test('settle keeps a free place exactly where it was dropped', () => {
  // free: anywhere, gaps included
  expect(settle(box(640, 530, 200, 100), [box(0, 0, 300, 300)], W)).toEqual(
    box(640, 530, 200, 100),
  );
});

test('settle moves what was dropped on another box to the closest free place', () => {
  const others = [box(300, 0, 200, 200)];
  const settled = settle(box(280, 20, 150, 100), others, W);
  expect(overlaps(settled, others[0])).toBe(false);
  // left of it is the shortest way out
  expect(settled).toEqual(box(150, 20, 150, 100));
});

test('settle never moves the other boxes and always finds a place', () => {
  const others = [box(0, 0, 1000, 500)];
  expect(settle(box(100, 100, 300, 200), others, W)).toEqual(
    box(100, 500, 300, 200),
  );
});

test('resizeBox follows the pointer and stops at the others', () => {
  const start = box(100, 100, 200, 200);
  expect(resizeBox(start, 'se', 50, 30, [], W)).toEqual(
    box(100, 100, 250, 230),
  );
  expect(resizeBox(start, 'nw', -40, -20, [], W)).toEqual(
    box(60, 80, 240, 220),
  );
  expect(resizeBox(start, 'e', 300, 0, [box(400, 0, 100, 1000)], W)).toBeNull();
  // too small, or outside
  expect(resizeBox(start, 'w', 150, 0, [], W)).toBeNull();
  expect(resizeBox(start, 'w', -150, 0, [], W)).toBeNull();
});

test('findFreeSpot fills the first gap, else goes below', () => {
  const others = [box(0, 0, 300, 300), box(500, 0, 500, 300)];
  expect(findFreeSpot(others, 200, 200, W)).toEqual({ left: 300, top: 0 });
  expect(findFreeSpot(others, 400, 200, W)).toEqual({ left: 0, top: 300 });
  expect(findFreeSpot([], 400, 200, W)).toEqual({ left: 0, top: 0 });
  expect(bottomOf(others)).toBe(300);
});

test('swapBoxes: each goes where the other was and keeps its size', () => {
  const a = box(0, 0, 300, 200);
  const b = box(500, 0, 200, 300);
  expect(swapBoxes(a, b, [], W)).toEqual([
    box(500, 0, 300, 200),
    box(0, 0, 200, 300),
  ]);
});

test('swapBoxes trades the whole boxes when the sizes do not fit', () => {
  const a = box(0, 0, 300, 200);
  const b = box(350, 0, 600, 200);
  // a (300 wide) at 350 would hit the wall of c; b at 0 would hit a
  const c = box(700, 0, 200, 200);
  const [movedTo, otherTo] = swapBoxes(a, b, [c], W);
  expect(movedTo).toEqual(b);
  expect(otherTo).toEqual(a);
});

test('planDrop: dropped on another component, the two trade places', () => {
  const boxes = { A: box(0, 0, 300, 200), B: box(500, 0, 300, 200) };
  // pointer on B
  expect(
    planDrop(box(520, 20, 300, 200), 'A', boxes, { x: 650, y: 100 }, W),
  ).toEqual({ A: box(500, 0, 300, 200), B: box(0, 0, 300, 200) });
});

test('planDrop: mostly covering another one is enough', () => {
  const boxes = { A: box(0, 0, 300, 200), B: box(500, 0, 300, 200) };
  // pointer in the gap, but A covers 80% of B
  const plan = planDrop(
    box(540, 0, 300, 200),
    'A',
    boxes,
    { x: 400, y: 100 },
    W,
  );
  expect(Object.keys(plan).sort()).toEqual(['A', 'B']);
});

test('planDrop: a graze settles, nothing is swapped nor moved', () => {
  const boxes = { A: box(0, 0, 300, 200), B: box(500, 0, 300, 200) };
  const plan = planDrop(
    box(790, 0, 150, 200),
    'A',
    boxes,
    { x: 865, y: 100 },
    W,
  );
  expect(Object.keys(plan)).toEqual(['A']);
  expect(overlaps(plan.A, boxes.B)).toBe(false);
});

test('planDrop: a free place stays as dropped, and a new one never swaps', () => {
  const boxes = { A: box(0, 0, 300, 200), B: box(500, 0, 300, 200) };
  expect(
    planDrop(box(100, 400, 300, 200), 'A', boxes, { x: 200, y: 500 }, W),
  ).toEqual({ A: box(100, 400, 300, 200) });
  // not in the free grid yet (no box of its own): it settles beside B
  const plan = planDrop(
    box(520, 20, 300, 200),
    'NEW',
    boxes,
    { x: 650, y: 100 },
    W,
  );
  expect(Object.keys(plan)).toEqual(['NEW']);
  expect(overlaps(plan.NEW, boxes.B)).toBe(false);
});
