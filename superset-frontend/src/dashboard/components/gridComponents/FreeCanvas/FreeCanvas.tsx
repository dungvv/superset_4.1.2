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
import cx from 'classnames';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  PointerEvent as ReactPointerEvent,
} from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { createPortal } from 'react-dom';
import { useDragLayer, useDrop } from 'react-dnd';
import { addAlpha, FeatureFlag, isFeatureEnabled } from '@superset-ui/core';
import { css, styled, useTheme } from '@apache-superset/core/theme';
import { t } from '@apache-superset/core/translation';
import { RootState } from 'src/dashboard/types';
import { Draggable } from 'src/dashboard/components/dnd/DragDroppable';
import DragHandle from 'src/dashboard/components/dnd/DragHandle';
import DeleteComponentButton from 'src/dashboard/components/DeleteComponentButton';
import DashboardComponent from 'src/dashboard/containers/DashboardComponent';
import { updateComponents } from 'src/dashboard/actions/dashboardLayout';
import isValidChild from 'src/dashboard/util/isValidChild';
import { FREE_CANVAS_TYPE } from 'src/dashboard/util/componentTypes';
import {
  bottomOf,
  defaultSize,
  findFreeSpot,
  FREE_GRID_MIN_HEIGHT,
  FreeRect,
  planDrop,
  PxRect,
  pxToRect,
  rectToPx,
  resizeBox,
} from 'src/dashboard/util/freeCanvas';
import { isCurrentUserBot } from 'src/utils/isBot';

type FreeCanvasProps = {
  id: string;
  parentId: string;
  component: any;
  parentComponent: any;
  index: number;
  depth: number;
  editMode: boolean;
  isComponentVisible?: boolean;
  onChangeTab?: (...args: any[]) => void;
  handleComponentDrop: (...args: any[]) => any;
  deleteComponent: (id: string, parentId: string) => void;
};

const noop = () => {};
// same type as DragDroppable: sidebar cards and dashboard components share it
const DND_TYPE = 'DRAG_DROPPABLE';
const DRAG_THRESHOLD = 3;
const HANDLES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

const Wrapper = styled.div`
  position: relative;
  width: 100%;
`;

const Toolbar = styled.div`
  ${({ theme }) => css`
    display: flex;
    align-items: center;
    gap: ${theme.sizeUnit * 2}px;
    height: ${theme.sizeUnit * 7}px;
    padding: 0 ${theme.sizeUnit * 2}px;
    background: ${addAlpha(theme.colorPrimary, 0.1)};
    border: 1px dashed ${addAlpha(theme.colorPrimary, 0.5)};
    border-bottom: none;
    color: ${theme.colorPrimaryText};
    font-size: ${theme.fontSizeSM}px;

    .free-canvas-toolbar__drag {
      display: flex;
      align-items: center;
      cursor: move;
    }
    .free-canvas-toolbar__title {
      flex: 1;
    }
  `}
`;

const Surface = styled.div<{ editing: boolean }>`
  ${({ theme, editing }) => css`
    position: relative;
    width: 100%;
    ${editing &&
    css`
      border: 1px dashed ${addAlpha(theme.colorPrimary, 0.5)};
      background-image: radial-gradient(
        ${addAlpha(theme.colorTextTertiary, 0.25)} 1px,
        transparent 1px
      );
      background-size: 16px 16px;
    `}

    .free-canvas-item {
      position: absolute;
      box-sizing: border-box;
    }
    &.free-canvas--editing .free-canvas-item:hover {
      outline: 1px solid ${addAlpha(theme.colorPrimary, 0.6)};
    }
    .free-canvas-item--resizing {
      outline: 2px solid ${theme.colorPrimary};
      z-index: 5;
    }

    .free-canvas-cell {
      width: 100%;
      height: 100%;

      /* legacy resizable wrappers fill the cell */
      .resizable-container {
        width: 100% !important;
        height: 100% !important;
        max-width: none !important;
        max-height: none !important;
        min-width: 0 !important;
        min-height: 0 !important;
      }
      .resizable-container-handle--right,
      .resizable-container-handle--bottom,
      .resizable-container-handle--bottom-right {
        display: none;
      }
      .dashboard-component-chart-holder,
      .dashboard-markdown,
      .dragdroppable,
      .with-popover-menu {
        height: 100%;
      }
      /* the cell has its own toolbar */
      .dashboard-component-chart-holder > .hover-menu-container {
        display: none;
      }
    }

    .free-canvas-item__toolbar {
      position: absolute;
      top: ${theme.sizeUnit}px;
      right: ${theme.sizeUnit}px;
      z-index: 7;
      display: flex;
      padding: ${theme.sizeUnit}px ${theme.sizeUnit * 2}px;
      border-radius: ${theme.borderRadius}px;
      background: ${addAlpha(theme.colorBgContainer, 0.95)};
      border: 1px solid ${theme.colorBorderSecondary};
      opacity: 0;
    }
    .free-canvas-item:hover > .free-canvas-item__toolbar,
    .free-canvas-item--resizing > .free-canvas-item__toolbar {
      opacity: 1;
    }

    /* where what is being dragged would settle */
    .free-canvas-landing {
      position: absolute;
      z-index: 4;
      pointer-events: none;
      box-sizing: border-box;
      border: 2px dashed ${theme.colorPrimary};
      background: ${addAlpha(theme.colorPrimary, 0.12)};
      border-radius: ${theme.borderRadius}px;
    }

    .free-canvas-handle {
      position: absolute;
      z-index: 6;
      touch-action: none;
      &[data-free-canvas-handle='n'],
      &[data-free-canvas-handle='s'] {
        left: 8px;
        right: 8px;
        height: 8px;
        cursor: ns-resize;
      }
      &[data-free-canvas-handle='e'],
      &[data-free-canvas-handle='w'] {
        top: 8px;
        bottom: 8px;
        width: 8px;
        cursor: ew-resize;
      }
      &[data-free-canvas-handle='n'] {
        top: -4px;
      }
      &[data-free-canvas-handle='s'] {
        bottom: -4px;
      }
      &[data-free-canvas-handle='e'] {
        right: -4px;
      }
      &[data-free-canvas-handle='w'] {
        left: -4px;
      }
      &[data-free-canvas-handle='ne'],
      &[data-free-canvas-handle='nw'],
      &[data-free-canvas-handle='se'],
      &[data-free-canvas-handle='sw'] {
        width: 12px;
        height: 12px;
      }
      &[data-free-canvas-handle='ne'] {
        top: -5px;
        right: -5px;
        cursor: nesw-resize;
      }
      &[data-free-canvas-handle='sw'] {
        bottom: -5px;
        left: -5px;
        cursor: nesw-resize;
      }
      &[data-free-canvas-handle='nw'] {
        top: -5px;
        left: -5px;
        cursor: nwse-resize;
      }
      &[data-free-canvas-handle='se'] {
        right: -5px;
        bottom: -5px;
        cursor: nwse-resize;
      }
    }
    .free-canvas-item:hover
      > .free-canvas-handle[data-free-canvas-handle^='n'][data-free-canvas-handle$='e'],
    .free-canvas-item:hover
      > .free-canvas-handle[data-free-canvas-handle^='n'][data-free-canvas-handle$='w'],
    .free-canvas-item:hover
      > .free-canvas-handle[data-free-canvas-handle^='s'][data-free-canvas-handle$='e'],
    .free-canvas-item:hover
      > .free-canvas-handle[data-free-canvas-handle^='s'][data-free-canvas-handle$='w'] {
      background: ${theme.colorPrimary};
      border-radius: 2px;
    }
  `}
`;

const EmptyHint = styled.div`
  ${({ theme }) => css`
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: ${theme.colorTextDescription};
    pointer-events: none;
    text-align: center;
  `}
`;

const HeightHandle = styled.div`
  ${({ theme }) => css`
    height: ${theme.sizeUnit * 2}px;
    margin-top: 2px;
    cursor: ns-resize;
    display: flex;
    align-items: center;
    justify-content: center;
    touch-action: none;

    &::after {
      content: '';
      width: ${theme.sizeUnit * 12}px;
      height: 4px;
      border-radius: 2px;
      background: ${addAlpha(theme.colorPrimary, 0.5)};
    }
    &:hover::after {
      background: ${theme.colorPrimary};
    }
  `}
`;

// same strategy as Row: render charts close to the viewport, unmount far ones
const useIsInView = (ref: React.RefObject<HTMLElement>) => {
  const virtualized =
    isFeatureEnabled(FeatureFlag.DashboardVirtualization) &&
    !isCurrentUserBot();
  const [isInView, setIsInView] = useState(!virtualized);
  useEffect(() => {
    const element = ref.current;
    if (!virtualized || !element) return undefined;
    const enabler = new IntersectionObserver(
      ([entry]) => entry.isIntersecting && setIsInView(true),
      { rootMargin: '100% 0px' },
    );
    const disabler = new IntersectionObserver(
      ([entry]) => !entry.isIntersecting && setIsInView(false),
      { rootMargin: '400% 0px' },
    );
    enabler.observe(element);
    disabler.observe(element);
    return () => {
      enabler.disconnect();
      disabler.disconnect();
    };
  }, [ref, virtualized]);
  return isInView;
};

const useElementWidth = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    setWidth(element.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      // a hidden tab measures 0: keep the last width
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
};

type Plan = Record<string, PxRect>;

const samePlan = (a?: Plan | null, b?: Plan | null) => {
  if (!a || !b) return a === b;
  const ids = Object.keys(a);
  return (
    ids.length === Object.keys(b).length &&
    ids.every(
      key =>
        !!b[key] &&
        a[key].left === b[key].left &&
        a[key].top === b[key].top &&
        a[key].width === b[key].width &&
        a[key].height === b[key].height,
    )
  );
};

type CellProps = {
  childId: string;
  canvasId: string;
  index: number;
  depth: number;
  box: PxRect;
  resizing: boolean;
  editMode: boolean;
  isInView: boolean;
  isComponentVisible?: boolean;
  onChangeTab?: (...args: any[]) => void;
  onDelete: (childId: string) => void;
  onResizeStart: (
    event: ReactPointerEvent<HTMLDivElement>,
    childId: string,
    handle: string,
  ) => void;
};

const FreeCanvasCell = memo(
  ({
    childId,
    canvasId,
    index,
    depth,
    box,
    resizing,
    editMode,
    isInView,
    isComponentVisible,
    onChangeTab,
    onDelete,
    onResizeStart,
  }: CellProps) => (
    <div
      className={cx(
        'free-canvas-item',
        resizing && 'free-canvas-item--resizing',
      )}
      style={{
        left: box.left,
        top: box.top,
        width: box.width,
        height: box.height,
      }}
    >
      <div className="free-canvas-cell">
        <DashboardComponent
          id={childId}
          parentId={canvasId}
          depth={depth}
          index={index}
          availableColumnCount={0}
          columnWidth={box.width}
          isComponentVisible={isComponentVisible}
          isInView={isInView}
          onResizeStart={noop}
          onResize={noop}
          onResizeStop={noop}
          onChangeTab={onChangeTab}
          freeGrid={{ width: box.width, height: box.height }}
        />
      </div>
      {editMode && (
        <>
          <div
            className="free-canvas-item__toolbar"
            data-test="free-canvas-item-toolbar"
          >
            <DeleteComponentButton onDelete={() => onDelete(childId)} />
          </div>
          {HANDLES.map(handle => (
            <div
              key={handle}
              className="free-canvas-handle"
              data-free-canvas-handle={handle}
              onPointerDown={event => onResizeStart(event, childId, handle)}
            />
          ))}
        </>
      )}
    </div>
  ),
);

/**
 * What follows the pointer while a component of this free grid is dragged.
 * The browser would take a picture of the whole chart (slow, and it paints
 * stray pieces of what is around it), so a plain box of the same size is
 * drawn instead; where it would land is shown by the landing boxes.
 */
const DragGhost = ({
  canvasId,
  boxes,
  layout,
}: {
  canvasId: string;
  boxes: Record<string, PxRect>;
  layout: RootState['dashboardLayout']['present'];
}) => {
  const theme = useTheme();
  const { item, offset } = useDragLayer(monitor => ({
    item: monitor.getItem() as any,
    offset: monitor.getSourceClientOffset(),
  }));
  const box = item?.parentId === canvasId ? boxes[item.id] : undefined;
  if (!box || !offset) return null;
  const meta = layout[item.id]?.meta;
  return createPortal(
    <div
      data-test="free-canvas-drag-ghost"
      style={{
        position: 'fixed',
        left: 0,
        top: 0,
        zIndex: 3000,
        pointerEvents: 'none',
        boxSizing: 'border-box',
        width: box.width,
        height: box.height,
        transform: `translate(${offset.x}px, ${offset.y}px)`,
        willChange: 'transform',
        padding: theme.sizeUnit * 2,
        overflow: 'hidden',
        borderRadius: theme.borderRadius,
        border: `2px solid ${addAlpha(theme.colorPrimary, 0.6)}`,
        background: addAlpha(theme.colorPrimary, 0.12),
        color: theme.colorPrimaryText,
        fontWeight: theme.fontWeightStrong,
      }}
    >
      {meta?.sliceNameOverride || meta?.sliceName || meta?.text || ''}
    </div>,
    document.body,
  );
};

const FreeCanvas = ({
  id,
  parentId,
  component,
  parentComponent,
  index,
  depth,
  editMode,
  isComponentVisible,
  onChangeTab,
  handleComponentDrop,
  deleteComponent,
}: FreeCanvasProps) => {
  const dispatch = useDispatch();
  const store = useStore<RootState>();
  const layout = useSelector(
    (state: RootState) => state.dashboardLayout.present,
  );
  const { ref: surfaceRef, width } = useElementWidth();
  const isInView = useIsInView(surfaceRef);
  const [resizing, setResizing] = useState<{
    id: string;
    box: PxRect;
  } | null>(null);
  // where what is being dragged here would settle (and what it swaps with)
  const [landing, setLanding] = useState<Plan | null>(null);
  const [liveHeight, setLiveHeight] = useState<number | null>(null);

  const childIds: string[] = useMemo(
    () => component.children || [],
    [component.children],
  );

  // Stored places; a component without one (e.g. one made before the free
  // grid existed) goes in the first gap, in the order of the tree.
  const boxes = useMemo(() => {
    const result: Record<string, PxRect> = {};
    const placed: PxRect[] = [];
    const pending: string[] = [];
    childIds.forEach(childId => {
      const rect = layout[childId]?.meta?.freeRect as FreeRect | undefined;
      if (rect && width > 0) {
        result[childId] = rectToPx(rect, width);
        placed.push(result[childId]);
      } else {
        pending.push(childId);
      }
    });
    pending.forEach(childId => {
      const size = defaultSize(layout[childId]?.meta, width);
      const spot = findFreeSpot(placed, size.width, size.height, width);
      result[childId] = { ...spot, ...size };
      placed.push(result[childId]);
    });
    return result;
  }, [childIds, layout, width]);

  const shownBoxes = useMemo(
    () => (resizing ? { ...boxes, [resizing.id]: resizing.box } : boxes),
    [boxes, resizing],
  );
  const contentBottom = bottomOf(Object.values(shownBoxes));
  const storedHeight = component.meta?.height || FREE_GRID_MIN_HEIGHT;
  const height = Math.max(liveHeight ?? storedHeight, contentBottom);

  // Always read the latest values from the pointer / drag listeners.
  const latest = useRef({ boxes, width, component, layout, height });
  latest.current = { boxes, width, component, layout, height };

  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);

  /** stores the new boxes (and the first places of the ones without one) */
  const place = useCallback(
    (changes: Plan, tree = latest.current.layout) => {
      const { boxes: current, width: canvasWidth } = latest.current;
      const canvas = tree[id];
      if (!canvas || canvasWidth <= 0) return;
      const all: Plan = { ...current, ...changes };
      const updates: Record<string, any> = {};
      canvas.children.forEach((otherId: string) => {
        const child = tree[otherId];
        const target = all[otherId];
        if (!child || !target) return;
        // the others keep their place, but the ones that had none get it now
        if (changes[otherId] || !child.meta?.freeRect) {
          updates[otherId] = {
            ...child,
            meta: { ...child.meta, freeRect: pxToRect(target, canvasWidth) },
          };
        }
      });
      const bottom = bottomOf(
        canvas.children.map((c: string) => all[c]).filter(Boolean),
      );
      if (bottom > (canvas.meta?.height || FREE_GRID_MIN_HEIGHT)) {
        updates[id] = { ...canvas, meta: { ...canvas.meta, height: bottom } };
      }
      if (Object.keys(updates).length) dispatch(updateComponents(updates));
    },
    [dispatch, id],
  );

  // The size is free: the edges follow the pointer, and stop at the others.
  const handleResizeStart = useCallback(
    (
      event: ReactPointerEvent<HTMLDivElement>,
      childId: string,
      handle: string,
    ) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const startX = event.clientX;
      const startY = event.clientY;
      const start = latest.current.boxes[childId];
      if (!start) return;
      let last = start;
      let started = false;

      const onMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        if (!started && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        started = true;
        const { boxes: current, width: canvasWidth } = latest.current;
        const others = Object.entries(current)
          .filter(([otherId]) => otherId !== childId)
          .map(([, box]) => box);
        const next = resizeBox(start, handle, dx, dy, others, canvasWidth);
        // too small / outside / touching another one: stay on the last good one
        if (next) {
          last = next;
          setResizing({ id: childId, box: next });
        }
      };
      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        cleanup.current = null;
        setResizing(null);
        if (started) place({ [childId]: last });
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
      cleanup.current = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
      };
    },
    [place],
  );

  // the minimum height of the free grid is set by the handle under it
  const handleHeightPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startY = event.clientY;
      const startHeight = latest.current.height;
      const minHeight = Math.max(
        FREE_GRID_MIN_HEIGHT,
        bottomOf(Object.values(latest.current.boxes)),
      );
      let next = startHeight;
      const onMove = (moveEvent: PointerEvent) => {
        next = Math.max(
          minHeight,
          Math.round(startHeight + moveEvent.clientY - startY),
        );
        setLiveHeight(next);
      };
      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        cleanup.current = null;
        setLiveHeight(null);
        const canvas = latest.current.component;
        if (next !== (canvas.meta?.height || FREE_GRID_MIN_HEIGHT)) {
          dispatch(
            updateComponents({
              [id]: { ...canvas, meta: { ...canvas.meta, height: next } },
            }),
          );
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
      cleanup.current = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
      };
    },
    [dispatch, id],
  );

  /**
   * Where something dragged here settles: the pointer says where it is put
   * (what is already in this free grid keeps the point it was grabbed by, the
   * rest is centered on the pointer), and what is there is never moved.
   */
  const landingFor = useCallback(
    (item: any, monitor: any) => {
      const pointer = monitor.getClientOffset();
      const surface = surfaceRef.current?.getBoundingClientRect();
      if (!pointer || !surface) return null;
      const { boxes: current, width: canvasWidth } = latest.current;
      const own = item?.parentId === id ? current[item.id] : undefined;
      const size = own
        ? { width: own.width, height: own.height }
        : defaultSize(item?.meta, canvasWidth);
      const grab = monitor.getInitialClientOffset();
      const source = monitor.getInitialSourceClientOffset();
      const offset =
        own && grab && source
          ? { x: grab.x - source.x, y: grab.y - source.y }
          : { x: size.width / 2, y: size.height / 2 };
      const local = { x: pointer.x - surface.left, y: pointer.y - surface.top };
      // dropped on another component of this free grid: they trade places
      return planDrop(
        {
          left: local.x - offset.x,
          top: local.y - offset.y,
          ...size,
        },
        item.id,
        current,
        local,
        canvasWidth,
      );
    },
    [id, surfaceRef],
  );

  const [{ isOver, isDragging }, drop] = useDrop({
    accept: DND_TYPE,
    canDrop: (item: any) => {
      const canvas = latest.current.component;
      if (!item?.type || item.id === id) return false;
      if ((canvas.parents || []).includes(item.id)) return false;
      return isValidChild({
        parentType: FREE_CANVAS_TYPE,
        parentDepth: 0,
        childType: item.type,
      });
    },
    hover: (item: any, monitor) => {
      // react-dnd also calls this for what can not be dropped here (e.g. a
      // whole free grid dragged over this one): nothing to show then
      const next =
        monitor.canDrop() && monitor.isOver({ shallow: true })
          ? landingFor(item, monitor)
          : null;
      setLanding(previous => (samePlan(previous, next) ? previous : next));
    },
    drop: (item: any, monitor) => {
      const plan = landingFor(item, monitor);
      setLanding(null);
      if (!plan) return undefined;
      const canvas = latest.current.component;
      const sameGrid = item.parentId === id;
      const dropResult = {
        source: { id: item.parentId, type: item.parentType, index: item.index },
        dragging: { id: item.id, type: item.type, meta: item.meta },
        destination: {
          id,
          type: canvas.type,
          index: sameGrid ? item.index : canvas.children.length,
        },
      };
      if (sameGrid) {
        // already here: only the places change, not the order
        place(plan);
        return dropResult;
      }
      handleComponentDrop(dropResult);
      const tree = store.getState().dashboardLayout.present;
      const before = new Set<string>(canvas.children);
      const arrivedId = (tree[id]?.children || []).find(
        (childId: string) => !before.has(childId),
      );
      if (arrivedId) place({ [arrivedId]: plan[item.id] }, tree);
      return dropResult;
    },
    collect: monitor => ({
      isOver: monitor.isOver({ shallow: true }) && monitor.canDrop(),
      isDragging: !!monitor.getItem(),
    }),
  });
  useEffect(() => {
    drop(surfaceRef.current);
  }, [drop, surfaceRef]);
  // nothing is left behind once the pointer leaves or the drag ends
  useEffect(() => {
    if (!isOver || !isDragging) setLanding(null);
  }, [isOver, isDragging]);

  const handleDeleteChild = useCallback(
    (childId: string) => deleteComponent(childId, id),
    [deleteComponent, id],
  );
  const handleDelete = useCallback(
    () => deleteComponent(id, parentId),
    [deleteComponent, id, parentId],
  );

  return (
    <Draggable
      component={component}
      parentComponent={parentComponent}
      orientation="row"
      index={index}
      depth={depth}
      onDrop={handleComponentDrop}
      editMode={editMode}
    >
      {({ dragSourceRef }) => (
        <Wrapper
          className="dashboard-component dashboard-component-free-canvas"
          data-test="dashboard-component-free-canvas"
        >
          {editMode && (
            <Toolbar data-test="free-canvas-toolbar">
              <div className="free-canvas-toolbar__drag" ref={dragSourceRef}>
                <DragHandle position="left" />
              </div>
              <span className="free-canvas-toolbar__title">
                {t('Free grid')}
              </span>
              <DeleteComponentButton onDelete={handleDelete} />
            </Toolbar>
          )}
          <Surface
            ref={surfaceRef}
            editing={editMode}
            className={cx('free-canvas', editMode && 'free-canvas--editing')}
            style={{ height }}
          >
            {width > 0 &&
              childIds.map((childId, childIndex) =>
                shownBoxes[childId] ? (
                  <FreeCanvasCell
                    key={childId}
                    childId={childId}
                    canvasId={id}
                    index={childIndex}
                    depth={depth + 1}
                    box={shownBoxes[childId]}
                    resizing={resizing?.id === childId}
                    editMode={editMode}
                    isInView={isInView}
                    isComponentVisible={isComponentVisible}
                    onChangeTab={onChangeTab}
                    onDelete={handleDeleteChild}
                    onResizeStart={handleResizeStart}
                  />
                ) : null,
              )}
            <DragGhost canvasId={id} boxes={boxes} layout={layout} />
            {landing &&
              Object.entries(landing).map(([landingId, box]) => (
                <div
                  key={landingId}
                  className="free-canvas-landing"
                  data-test="free-canvas-landing"
                  style={{
                    left: box.left,
                    top: box.top,
                    width: box.width,
                    height: box.height,
                  }}
                />
              ))}
            {childIds.length === 0 && (
              <EmptyHint>
                {editMode
                  ? t('Drag charts here and place them anywhere')
                  : t('Empty free grid')}
              </EmptyHint>
            )}
          </Surface>
          {editMode && <HeightHandle onPointerDown={handleHeightPointerDown} />}
        </Wrapper>
      )}
    </Draggable>
  );
};

export default FreeCanvas;
