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
import { styled } from '@apache-superset/core/theme';
import { createRef } from 'react';
import { HandlebarsViewer } from './components/Handlebars/HandlebarsViewer';
import { HandlebarsProps, HandlebarsStylesProps } from './types';

// a quoted string with nothing the CSS parser could read as structure
const PLAIN_STRING = /"[^"{};\\\n]*"|'[^'{};\\\n]*'/g;

/**
 * The chart's own CSS (style template), safe to scope, or null (CSS dropped)
 * when it could close the chart scope early and reach the whole page
 * (`} body {...}`). Fails closed: comments are removed first (an unclosed
 * one rejects), quoted strings may not hold braces, `;`, `\` or newlines,
 * any other quote or a backslash rejects, then braces must balance without
 * going below zero. What is checked is exactly what is returned. @import is
 * removed.
 */
export const scopedChartCss = (css: string): string | null => {
  let cleaned = css.replace(/\/\*[\s\S]*?\*\//g, '');
  if (cleaned.includes('/*') || cleaned.includes('\\')) return null;
  cleaned = cleaned.replace(/@import[^;{}]*;?/gi, '');
  const structure = cleaned.replace(PLAIN_STRING, '""');
  if (/["'][^"']|[^"']["']/.test(structure.replace(/""/g, ''))) return null;
  let depth = 0;
  for (const char of structure) {
    if (char === '{') depth += 1;
    if (char === '}') depth -= 1;
    if (depth < 0) return null;
  }
  return depth === 0 ? cleaned : null;
};

const Styles = styled.div<HandlebarsStylesProps & { chartCss: string }>`
  padding: ${({ theme }) => theme.sizeUnit * 4}px;
  border-radius: ${({ theme }) => theme.borderRadius}px;
  height: ${({ height }) => height}px;
  width: ${({ width }) => width}px;
  overflow: auto;
  /* position: fixed elements of the chart CSS stay inside the chart box */
  contain: paint;
  /* the style template, nested under this chart's class by Emotion */
  ${({ chartCss }) => chartCss}
`;

export default function Handlebars(props: HandlebarsProps) {
  const { data, height, width, formData } = props;
  // The style template is applied by Emotion, scoped to this chart, and not
  // appended to the template as a <style> block: the template output is
  // sanitized, and the sanitizer strips <style> blocks.
  const chartCss = scopedChartCss(formData.styleTemplate || '') ?? '';
  const templateSource = formData.handlebarsTemplate
    ? formData.handlebarsTemplate
    : '{{data}}';

  const rootElem = createRef<HTMLDivElement>();

  return (
    <Styles ref={rootElem} height={height} width={width} chartCss={chartCss}>
      <HandlebarsViewer data={{ data }} templateSource={templateSource} />
    </Styles>
  );
}
