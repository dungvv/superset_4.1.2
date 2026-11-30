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
import { createRef, useMemo } from 'react';
// stylis: the CSS parser Emotion also uses (dependency of @emotion/cache)
// eslint-disable-next-line import/no-extraneous-dependencies
import { compile, serialize, stringify } from 'stylis';
import { HandlebarsViewer } from './components/Handlebars/HandlebarsViewer';
import { HandlebarsProps, HandlebarsStylesProps } from './types';

type CssNode = { type: string; props: string[] | string; children: unknown };

const NESTING_AT_RULES = new Set(['@media', '@supports']);

/**
 * True when every rule of the compiled CSS targets the chart element itself
 * or its descendants / children: `.scope`, `.scope x`, `.scope > x`.
 * Siblings (`.scope ~ x`, `.scope + x`), pseudo-classes on the scope and
 * at-rules other than @media / @supports make it false.
 */
const insideScope = (nodes: CssNode[], scope: string): boolean =>
  nodes.every(node => {
    if (node.type === 'rule') {
      return (node.props as string[]).every(selector => {
        if (!selector.startsWith(scope)) return false;
        const rest = selector.slice(scope.length);
        return rest === '' || /^(\s+(?![~+>\s])|\s*>\s*)\S/.test(rest);
      });
    }
    if (NESTING_AT_RULES.has(node.type)) {
      return insideScope(node.children as CssNode[], scope);
    }
    return node.type === 'comm' || node.type === 'decl';
  });

/**
 * The chart's own CSS (style template) scoped to `scopeClass`, or null (CSS
 * dropped) when any rule would apply outside the chart. The CSS is parsed
 * once with stylis under the scope; the checked syntax tree is what gets
 * serialized and applied, so no other parser can read it differently.
 */
export const scopedChartCss = (
  css: string,
  scopeClass: string,
): string | null => {
  const scope = `.${scopeClass}`;
  try {
    const nodes = compile(`${scope}{${css}}`);
    return insideScope(nodes, scope) ? serialize(nodes, stringify) : null;
  } catch {
    return null;
  }
};

const Styles = styled.div<HandlebarsStylesProps>`
  padding: ${({ theme }) => theme.sizeUnit * 4}px;
  border-radius: ${({ theme }) => theme.borderRadius}px;
  height: ${({ height }) => height}px;
  width: ${({ width }) => width}px;
  overflow: auto;
  /* position: fixed elements of the chart CSS stay inside the chart box */
  contain: paint;
`;

export default function Handlebars(props: HandlebarsProps) {
  const { data, height, width, formData } = props;
  const templateSource = formData.handlebarsTemplate
    ? formData.handlebarsTemplate
    : '{{data}}';
  // The style template is not appended to the template (its output is
  // sanitized, which strips <style>): it is scoped to this chart's own class
  // and rendered as the text of a <style> element.
  const scopeClass = useMemo(
    () => `hb-chart-${Math.random().toString(36).slice(2, 10)}`,
    [],
  );
  const chartCss = formData.styleTemplate
    ? scopedChartCss(formData.styleTemplate, scopeClass)
    : null;

  const rootElem = createRef<HTMLDivElement>();

  return (
    <Styles ref={rootElem} className={scopeClass} height={height} width={width}>
      {chartCss && <style>{chartCss}</style>}
      <HandlebarsViewer data={{ data }} templateSource={templateSource} />
    </Styles>
  );
}
