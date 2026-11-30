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

// stylis is the CSS parser Emotion uses (dependency of @emotion/cache)
// eslint-disable-next-line import/no-extraneous-dependencies
import { compile } from 'stylis';

type CssNode = { type: string; props: string[] | string; children: unknown };

const SCOPE = '.__chart_scope__';
const NESTING_AT_RULES = new Set(['@media', '@supports']);

const insideScope = (nodes: CssNode[]): boolean =>
  nodes.every(node => {
    if (node.type === 'rule') {
      return (node.props as string[]).every(
        selector => selector === SCOPE || selector.startsWith(`${SCOPE} `),
      );
    }
    if (NESTING_AT_RULES.has(node.type)) {
      return insideScope(node.children as CssNode[]);
    }
    return node.type === 'comm';
  });

/**
 * The chart's own CSS (style template), or null (CSS dropped) when any part
 * of it would apply outside the chart. The check uses the parser Emotion
 * itself applies (stylis): the CSS is compiled under a marker scope and every
 * resulting rule must stay inside it, so comment or string tricks such as
 * `//{` + newline + `} body {...}` cannot slip past it. At-rules other than
 * @media / @supports (@import, @font-face, @keyframes...) are rejected.
 */
export const scopedChartCss = (css: string): string | null => {
  try {
    return insideScope(compile(`${SCOPE}{${css}}`)) ? css : null;
  } catch {
    return null;
  }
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
