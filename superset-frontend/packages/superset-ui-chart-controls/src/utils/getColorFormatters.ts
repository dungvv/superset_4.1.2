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
import memoizeOne from 'memoize-one';
import { isString, isBoolean } from 'lodash';
import { isBlank } from '@apache-superset/core/utils';
import { addAlpha, DataRecord } from '@superset-ui/core';
import tinycolor from 'tinycolor2';
import {
  ColorFormatters,
  Comparator,
  ConditionalFormattingConfig,
  MultipleValueComparators,
  ResolvedColorFormatterResult,
} from '../types';

export const round = (num: number, precision = 0) =>
  Number(`${Math.round(Number(`${num}e+${precision}`))}e-${precision}`);

const MIN_OPACITY_BOUNDED = 0.05;
const MIN_OPACITY_UNBOUNDED = 0;
const MAX_OPACITY = 1;
const READABLE_TEXT_COLORS = [
  { r: 0, g: 0, b: 0 },
  { r: 255, g: 255, b: 255 },
];

export const getOpacity = (
  value: number | string | boolean | null,
  cutoffPoint: number | string,
  extremeValue: number | string,
  minOpacity = MIN_OPACITY_BOUNDED,
  maxOpacity = MAX_OPACITY,
) => {
  if (extremeValue === cutoffPoint || typeof value !== 'number') {
    return maxOpacity;
  }
  const numCutoffPoint =
    typeof cutoffPoint === 'string' ? parseFloat(cutoffPoint) : cutoffPoint;
  const numExtremeValue =
    typeof extremeValue === 'string' ? parseFloat(extremeValue) : extremeValue;

  if (isNaN(numCutoffPoint) || isNaN(numExtremeValue)) {
    return maxOpacity;
  }

  return Math.min(
    maxOpacity,
    round(
      Math.abs(
        ((maxOpacity - minOpacity) / (numExtremeValue - numCutoffPoint)) *
          (value - numCutoffPoint),
      ) + minOpacity,
      2,
    ),
  );
};

// Range and Top/Bottom N rules paint matched cells with the solid rule color
// unless the rule asks for a gradient explicitly.
const SOLID_COLOR_COMPARATORS = [
  ...MultipleValueComparators,
  Comparator.TopN,
  Comparator.BottomN,
];

const isRankComparator = (operator?: Comparator) =>
  operator === Comparator.TopN || operator === Comparator.BottomN;

// Rank rules also accept numbers stored as text, e.g. "10,000" or "1 234.5".
const parseRankNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number')
    return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[,\s]/g, '');
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(cleaned) ? Number(cleaned) : undefined;
};

/** Colors values among the N highest (TopN) or lowest (BottomN) distinct values. */
const rankComparator =
  (top: boolean, targetValue: unknown) =>
  (value: number | string, allValues: (number | string)[]) => {
    const current = parseRankNumber(value);
    if (current === undefined) return false;
    const numbers = allValues
      .map(parseRankNumber)
      .filter((v): v is number => v !== undefined);
    const sortedUnique = Array.from(new Set(numbers)).sort((a, b) =>
      top ? b - a : a - b,
    );
    if (sortedUnique.length === 0) return false;
    const n = Math.max(1, Math.floor(Number(targetValue)) || 1);
    const threshold = sortedUnique[Math.min(n - 1, sortedUnique.length - 1)];
    const matched = top ? current >= threshold : current <= threshold;
    return matched
      ? { cutoffValue: threshold, extremeValue: sortedUnique[0] }
      : false;
  };

// Operators that compare numerically; text such as "10,000" is parsed first.
const NUMERIC_COMPARATORS = [
  Comparator.GreaterThan,
  Comparator.LessThan,
  Comparator.GreaterOrEqual,
  Comparator.LessOrEqual,
  ...MultipleValueComparators,
];

export const getColorFunction = (
  {
    operator,
    targetValue,
    targetValueLeft,
    targetValueRight,
    colorScheme,
    useGradient,
  }: ConditionalFormattingConfig,
  columnValues: number[] | string[] | (boolean | null)[],
  alpha?: boolean,
) => {
  let minOpacity = MIN_OPACITY_BOUNDED;
  const maxOpacity = MAX_OPACITY;

  let comparatorFunction: (
    value: number | string | boolean | null,
    allValues: number[] | string[] | (boolean | null)[],
  ) => false | { cutoffValue: number | string; extremeValue: number | string };
  if (operator === undefined || colorScheme === undefined) {
    return () => undefined;
  }
  if (
    MultipleValueComparators.includes(operator) &&
    (targetValueLeft === undefined || targetValueRight === undefined)
  ) {
    return () => undefined;
  }
  if (
    operator !== Comparator.None &&
    !MultipleValueComparators.includes(operator) &&
    targetValue === undefined
  ) {
    return () => undefined;
  }
  switch (operator) {
    case Comparator.None:
      minOpacity = MIN_OPACITY_UNBOUNDED;
      comparatorFunction = (value: number | string, allValues: number[]) => {
        if (typeof value !== 'number') {
          return { cutoffValue: value!, extremeValue: value! };
        }
        const cutoffValue = Math.min(...allValues);
        const extremeValue = Math.max(...allValues);
        return value >= cutoffValue && value <= extremeValue
          ? { cutoffValue, extremeValue }
          : false;
      };
      break;
    case Comparator.GreaterThan:
      comparatorFunction = (value: number, allValues: number[]) =>
        typeof targetValue === 'number' && value > targetValue!
          ? {
              cutoffValue: targetValue!,
              extremeValue: Math.max(...allValues),
            }
          : false;
      break;
    case Comparator.LessThan:
      comparatorFunction = (value: number, allValues: number[]) =>
        typeof targetValue === 'number' && value < targetValue!
          ? {
              cutoffValue: targetValue!,
              extremeValue: Math.min(...allValues),
            }
          : false;
      break;
    case Comparator.GreaterOrEqual:
      comparatorFunction = (value: number, allValues: number[]) =>
        typeof targetValue === 'number' && value >= targetValue!
          ? {
              cutoffValue: targetValue!,
              extremeValue: Math.max(...allValues),
            }
          : false;
      break;
    case Comparator.LessOrEqual:
      comparatorFunction = (value: number, allValues: number[]) =>
        typeof targetValue === 'number' && value <= targetValue!
          ? {
              cutoffValue: targetValue!,
              extremeValue: Math.min(...allValues),
            }
          : false;
      break;
    case Comparator.Equal:
      comparatorFunction = (value: number | string) =>
        value === targetValue!
          ? { cutoffValue: targetValue!, extremeValue: targetValue! }
          : false;
      break;
    case Comparator.NotEqual:
      comparatorFunction = (value: number, allValues: number[]) => {
        if (typeof targetValue === 'number') {
          if (value === targetValue!) {
            return false;
          }
          const max = Math.max(...allValues);
          const min = Math.min(...allValues);
          return {
            cutoffValue: targetValue!,
            extremeValue:
              Math.abs(targetValue! - min) > Math.abs(max - targetValue!)
                ? min
                : max,
          };
        }
        return false;
      };

      break;
    case Comparator.Between:
      comparatorFunction = (value: number) =>
        value > targetValueLeft! && value < targetValueRight!
          ? { cutoffValue: targetValueLeft!, extremeValue: targetValueRight! }
          : false;
      break;
    case Comparator.BetweenOrEqual:
      comparatorFunction = (value: number) =>
        value >= targetValueLeft! && value <= targetValueRight!
          ? { cutoffValue: targetValueLeft!, extremeValue: targetValueRight! }
          : false;
      break;
    case Comparator.BetweenOrLeftEqual:
      comparatorFunction = (value: number) =>
        value >= targetValueLeft! && value < targetValueRight!
          ? { cutoffValue: targetValueLeft!, extremeValue: targetValueRight! }
          : false;
      break;
    case Comparator.BetweenOrRightEqual:
      comparatorFunction = (value: number) =>
        value > targetValueLeft! && value <= targetValueRight!
          ? { cutoffValue: targetValueLeft!, extremeValue: targetValueRight! }
          : false;
      break;
    case Comparator.BeginsWith:
      comparatorFunction = (value: string) =>
        isString(value) && value?.startsWith(targetValue as string)
          ? { cutoffValue: targetValue!, extremeValue: targetValue! }
          : false;
      break;
    case Comparator.EndsWith:
      comparatorFunction = (value: string) =>
        isString(value) && value?.endsWith(targetValue as string)
          ? { cutoffValue: targetValue!, extremeValue: targetValue! }
          : false;
      break;
    case Comparator.Containing:
      comparatorFunction = (value: string) =>
        isString(value) &&
        value?.toLowerCase().includes((targetValue as string).toLowerCase())
          ? { cutoffValue: targetValue!, extremeValue: targetValue! }
          : false;
      break;
    case Comparator.NotContaining:
      comparatorFunction = (value: string) =>
        isString(value) &&
        !value?.toLowerCase().includes((targetValue as string).toLowerCase())
          ? { cutoffValue: targetValue!, extremeValue: targetValue! }
          : false;

      break;
    case Comparator.IsTrue:
      comparatorFunction = (value: boolean | null) =>
        isBoolean(value) && value
          ? { cutoffValue: targetValue!, extremeValue: targetValue! }
          : false;
      break;
    case Comparator.IsFalse:
      comparatorFunction = (value: boolean | null) =>
        isBoolean(value) && !value
          ? { cutoffValue: targetValue!, extremeValue: targetValue! }
          : false;
      break;
    case Comparator.IsNull:
      comparatorFunction = (value: boolean | null) =>
        value === null
          ? { cutoffValue: targetValue!, extremeValue: targetValue! }
          : false;
      break;
    case Comparator.IsNotNull:
      comparatorFunction = (value: boolean | null) =>
        isBoolean(value) && value !== null
          ? { cutoffValue: targetValue!, extremeValue: targetValue! }
          : false;
      break;
    case Comparator.TopN:
    case Comparator.BottomN:
      comparatorFunction = rankComparator(
        operator === Comparator.TopN,
        targetValue,
      ) as typeof comparatorFunction;
      break;
    default:
      comparatorFunction = () => false;
      break;
  }

  const parseNumeric = NUMERIC_COMPARATORS.includes(operator);
  const comparedValues = parseNumeric
    ? (columnValues as (number | string)[]).map(v => parseRankNumber(v) ?? v)
    : columnValues;

  return (rawValue: number | string | boolean | null) => {
    if (isBlank(rawValue) && operator !== Comparator.IsNull) {
      return undefined;
    }
    let value = rawValue;
    if (parseNumeric) {
      value = parseRankNumber(rawValue) ?? rawValue;
    }
    const compareResult = comparatorFunction(
      value,
      comparedValues as typeof columnValues,
    );
    if (compareResult === false) return undefined;
    const { cutoffValue, extremeValue } = compareResult;

    // If useGradient is explicitly false, return solid color
    if (useGradient === false) {
      return colorScheme;
    }

    // Otherwise apply gradient (default behavior for backward compatibility)
    if (alpha === undefined || alpha) {
      return addAlpha(
        colorScheme,
        useGradient === undefined && SOLID_COLOR_COMPARATORS.includes(operator)
          ? maxOpacity
          : getOpacity(
              value,
              cutoffValue,
              extremeValue,
              minOpacity,
              maxOpacity,
            ),
      );
    }
    return colorScheme;
  };
};

export const getColorFormatters = memoizeOne(
  (
    columnConfig: ConditionalFormattingConfig[] | undefined,
    data: DataRecord[],
    theme?: Record<string, any>,
    alpha?: boolean,
  ) =>
    // Top/Bottom N rules go last so they win over other rules on the same cell
    // (consumers apply formatters in order, last match wins).
    [
      ...(columnConfig ?? []).filter(c => !isRankComparator(c?.operator)),
      ...(columnConfig ?? []).filter(c => isRankComparator(c?.operator)),
    ].reduce((acc: ColorFormatters, config: ConditionalFormattingConfig) => {
      let resolvedColorScheme = config.colorScheme;
      if (
        theme &&
        typeof config.colorScheme === 'string' &&
        config.colorScheme.startsWith('color') &&
        theme[config.colorScheme]
      ) {
        resolvedColorScheme = theme[config.colorScheme] as string;
      }

      if (
        config?.column !== undefined &&
        (config?.operator === Comparator.None ||
          (config?.operator !== undefined &&
            (MultipleValueComparators.includes(config?.operator)
              ? config?.targetValueLeft !== undefined &&
                config?.targetValueRight !== undefined
              : config?.targetValue !== undefined)))
      ) {
        acc.push({
          column: config?.column,
          toAllRow: config?.toAllRow,
          toTextColor: config?.toTextColor,
          columnFormatting: config?.columnFormatting,
          objectFormatting: config?.objectFormatting,
          getColorFromValue: getColorFunction(
            { ...config, colorScheme: resolvedColorScheme },
            data.map(row => row[config.column!] as number),
            alpha,
          ),
        });
      }
      return acc;
    }, []),
);

export const getReadableTextColor = (
  backgroundColor: string | undefined,
  surfaceColor: string,
): string | undefined => {
  if (!backgroundColor) {
    return undefined;
  }

  const background = tinycolor(backgroundColor);
  const surface = tinycolor(surfaceColor);

  if (!background.isValid() || !surface.isValid()) {
    return undefined;
  }

  const { r: bgR, g: bgG, b: bgB, a: bgAlpha } = background.toRgb();
  const { r: surfaceR, g: surfaceG, b: surfaceB } = surface.toRgb();
  const alpha = bgAlpha;

  const compositeColor = tinycolor({
    r: bgR * alpha + surfaceR * (1 - alpha),
    g: bgG * alpha + surfaceG * (1 - alpha),
    b: bgB * alpha + surfaceB * (1 - alpha),
  });

  return tinycolor
    .mostReadable(compositeColor, READABLE_TEXT_COLORS, {
      includeFallbackColors: true,
      level: 'AA',
      size: 'small',
    })
    .toRgbString();
};

export const getNormalizedTextColor = (
  color: string | undefined,
): string | undefined => {
  if (!color) {
    return undefined;
  }

  const parsedColor = tinycolor(color);
  if (!parsedColor.isValid()) {
    return color;
  }

  return parsedColor.setAlpha(1).toRgbString();
};

export const getTextColorForBackground = (
  result: ResolvedColorFormatterResult,
  surfaceColor: string,
): string | undefined =>
  getNormalizedTextColor(result.color) ??
  getReadableTextColor(result.backgroundColor, surfaceColor);
