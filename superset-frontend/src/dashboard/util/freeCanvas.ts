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
  GRID_BASE_UNIT,
  GRID_COLUMN_COUNT,
  GRID_DEFAULT_CHART_WIDTH,
} from './constants';

/**
 * Geometry of the free grid.
 *
 * Each component stores `meta.freeRect = { x, y, w, h }`: x and w are
 * fractions of the width of the free grid (so the layout follows the window),
 * y and h are pixels. A component can be anywhere, gaps are fine, but two
 * components never overlap. Nothing is ever pushed: what is dropped on another
 * component settles at the closest free place next to it.
 */
export type FreeRect = { x: number; y: number; w: number; h: number };

/** the same box in pixels */
export type PxRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export const FREE_GRID_MIN_WIDTH_PX = 120;
export const FREE_GRID_MIN_HEIGHT_PX = 80;
export const FREE_GRID_MIN_HEIGHT = 200;

export const rectToPx = (rect: FreeRect, gridWidth: number): PxRect => ({
  left: Math.round(rect.x * gridWidth),
  top: Math.round(rect.y),
  width: Math.round(rect.w * gridWidth),
  height: Math.round(rect.h),
});

export const pxToRect = (box: PxRect, gridWidth: number): FreeRect => ({
  x: gridWidth > 0 ? box.left / gridWidth : 0,
  y: box.top,
  w: gridWidth > 0 ? box.width / gridWidth : 0,
  h: box.height,
});

export const overlaps = (a: PxRect, b: PxRect) =>
  a.left < b.left + b.width &&
  b.left < a.left + a.width &&
  a.top < b.top + b.height &&
  b.top < a.top + a.height;

export const collides = (box: PxRect, others: PxRect[]) =>
  others.some(other => overlaps(box, other));

export const bottomOf = (boxes: PxRect[]) =>
  boxes.reduce((max, box) => Math.max(max, box.top + box.height), 0);

/**
 * Size of a component that has none yet: what its row gave it (columns of 12,
 * rows of 8px), so a component moved here keeps its size.
 */
export function defaultSize(
  meta: { width?: number; height?: number } | undefined,
  gridWidth: number,
) {
  const width =
    ((meta?.width || GRID_DEFAULT_CHART_WIDTH) / GRID_COLUMN_COUNT) * gridWidth;
  return {
    width: Math.min(
      gridWidth,
      Math.max(FREE_GRID_MIN_WIDTH_PX, Math.round(width)),
    ),
    height: Math.max(
      FREE_GRID_MIN_HEIGHT_PX,
      (meta?.height || 50) * GRID_BASE_UNIT,
    ),
  };
}

/** keeps a box inside the free grid horizontally and below its top edge */
export function clampBox(box: PxRect, gridWidth: number): PxRect {
  const width = Math.min(
    Math.max(box.width, FREE_GRID_MIN_WIDTH_PX),
    gridWidth,
  );
  return {
    left: Math.min(Math.max(0, box.left), Math.max(0, gridWidth - width)),
    top: Math.max(0, box.top),
    width,
    height: Math.max(box.height, FREE_GRID_MIN_HEIGHT_PX),
  };
}

/**
 * First free place (top to bottom, left to right) for a width x height box,
 * so nothing is ever put on top of something. Below everything when there is
 * no gap.
 */
export function findFreeSpot(
  others: PxRect[],
  width: number,
  height: number,
  gridWidth: number,
): { left: number; top: number } {
  const boxWidth = Math.min(width, gridWidth);
  // a box only ever needs to rest against the edge or against another box
  const tops = [0, ...others.map(o => o.top + o.height)].sort((m, n) => m - n);
  const lefts = [0, ...others.map(o => o.left + o.width)].sort((m, n) => m - n);
  for (let i = 0; i < tops.length; i += 1) {
    for (let j = 0; j < lefts.length; j += 1) {
      const candidate = {
        left: lefts[j],
        top: tops[i],
        width: boxWidth,
        height,
      };
      if (
        candidate.left + boxWidth <= gridWidth &&
        !collides(candidate, others)
      ) {
        return { left: candidate.left, top: candidate.top };
      }
    }
  }
  return { left: 0, top: bottomOf(others) };
}

/**
 * Where a box dropped on `wanted` settles. It stays where it is dropped when
 * the place is free; otherwise it moves to the closest free place next to what
 * it landed on (left, right, above or below, whichever moves it least).
 */
export function settle(
  wanted: PxRect,
  others: PxRect[],
  gridWidth: number,
): PxRect {
  const box = clampBox(wanted, gridWidth);
  if (!collides(box, others)) return box;

  const candidates: PxRect[] = [];
  others.forEach(other => {
    candidates.push(
      { ...box, left: other.left - box.width },
      { ...box, left: other.left + other.width },
      { ...box, top: other.top - box.height },
      { ...box, top: other.top + other.height },
    );
  });
  let best: PxRect | null = null;
  let bestDistance = Infinity;
  candidates.forEach(candidate => {
    const inside =
      candidate.left >= 0 &&
      candidate.top >= 0 &&
      candidate.left + candidate.width <= gridWidth;
    if (!inside || collides(candidate, others)) return;
    const distance = Math.hypot(
      candidate.left - box.left,
      candidate.top - box.top,
    );
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  });
  if (best) return best;
  return {
    ...box,
    ...findFreeSpot(others, box.width, box.height, gridWidth),
  };
}

/**
 * Resize: the edges named by `handle` (n, s, e, w, ne, ...) follow the pointer
 * by (dx, dy). null when the result is too small, leaves the free grid or
 * would touch another box (the resize stops there).
 */
export function resizeBox(
  start: PxRect,
  handle: string,
  dx: number,
  dy: number,
  others: PxRect[],
  gridWidth: number,
): PxRect | null {
  let { left, top, width, height } = start;
  if (handle.includes('e')) width += dx;
  if (handle.includes('s')) height += dy;
  if (handle.includes('w')) {
    left += dx;
    width -= dx;
  }
  if (handle.includes('n')) {
    top += dy;
    height -= dy;
  }
  if (
    width < FREE_GRID_MIN_WIDTH_PX ||
    height < FREE_GRID_MIN_HEIGHT_PX ||
    left < 0 ||
    top < 0 ||
    left + width > gridWidth
  ) {
    return null;
  }
  const next = { left, top, width, height };
  return collides(next, others) ? null : next;
}

const area = (box: PxRect) => box.width * box.height;

const overlapArea = (a: PxRect, b: PxRect) =>
  Math.max(
    0,
    Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left),
  ) *
  Math.max(
    0,
    Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top),
  );

/** share of a component that has to be covered to swap places with it */
export const SWAP_COVER_RATIO = 0.5;

const fits = (boxes: PxRect[], others: PxRect[], gridWidth: number) =>
  boxes.every(
    (box, i) =>
      box.left >= 0 &&
      box.top >= 0 &&
      box.left + box.width <= gridWidth &&
      !collides(box, others) &&
      boxes.every((other, j) => i === j || !overlaps(box, other)),
  );

/**
 * Two components trade places: each goes where the other was, and keeps its
 * own size when that fits. When it does not (they differ too much), they trade
 * their whole boxes, which always fits since the same space stays taken.
 */
export function swapBoxes(
  a: PxRect,
  b: PxRect,
  others: PxRect[],
  gridWidth: number,
): [PxRect, PxRect] {
  const keepSizes: [PxRect, PxRect] = [
    { ...a, left: b.left, top: b.top },
    { ...b, left: a.left, top: a.top },
  ];
  if (fits(keepSizes, others, gridWidth)) return keepSizes;
  return [{ ...b }, { ...a }];
}

/**
 * What a drop changes. `wanted` is where the box of `movingId` was dropped,
 * `pointer` where the pointer is (same coordinates as the boxes).
 *  - dropped on another component of the free grid (the pointer is on it, or
 *    it is mostly covered): the two trade places;
 *  - otherwise: the box settles where it is dropped, or next to what it hit.
 * Only the boxes that change are returned, and nothing else ever moves.
 */
export function planDrop(
  wanted: PxRect,
  movingId: string,
  boxes: Record<string, PxRect>,
  pointer: { x: number; y: number },
  gridWidth: number,
): Record<string, PxRect> {
  const own = boxes[movingId];
  const others = Object.entries(boxes).filter(([id]) => id !== movingId);
  const box = clampBox(wanted, gridWidth);

  if (own) {
    let target: [string, PxRect] | null = null;
    let best = 0;
    others.forEach(([id, other]) => {
      const covered = overlapArea(box, other);
      if (covered > best) {
        best = covered;
        target = [id, other];
      }
    });
    if (target) {
      const [targetId, targetBox] = target as [string, PxRect];
      const onIt =
        pointer.x >= targetBox.left &&
        pointer.x <= targetBox.left + targetBox.width &&
        pointer.y >= targetBox.top &&
        pointer.y <= targetBox.top + targetBox.height;
      if (onIt || best >= SWAP_COVER_RATIO * area(targetBox)) {
        const rest = others
          .filter(([id]) => id !== targetId)
          .map(([, other]) => other);
        const [movedTo, targetTo] = swapBoxes(own, targetBox, rest, gridWidth);
        return { [movingId]: movedTo, [targetId]: targetTo };
      }
    }
  }
  return {
    [movingId]: settle(
      wanted,
      others.map(([, other]) => other),
      gridWidth,
    ),
  };
}
