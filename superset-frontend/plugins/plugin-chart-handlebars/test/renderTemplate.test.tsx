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
import Handlebars from 'handlebars';
// registers dateFormat, stringify, formatNumber, parseJson + helper libraries
import '../src/components/Handlebars/HandlebarsViewer';
import { renderTemplate } from '../src/components/Handlebars/renderTemplate';

const data = {
  data: [
    { NAME: 'Bo <A>', COUNT: 1200, PCT: 98.27, OK: true, group: 'x' },
    { NAME: 'Bo B', COUNT: 0, PCT: 100, OK: false, group: 'x' },
    { NAME: 'Bo C', COUNT: 35, PCT: null, OK: true, group: 'y' },
  ],
  title: 'Report & co',
  nested: { inner: { value: 7 } },
  json: '{"a": 1}',
};

const templates: Record<string, string> = {
  paths: '{{title}} {{data.[0].NAME}} {{data.[1].PCT}} {{nested.inner.value}}',
  raw: '{{{title}}} {{{data.[0].NAME}}}',
  each: '{{#each data}}<li>{{@index}} {{this.NAME}} {{COUNT}}</li>{{/each}}',
  eachMeta:
    '{{#each data}}{{#if @first}}F{{/if}}{{@key}}{{#if @last}}L{{/if}},{{/each}}',
  ifElse: '{{#each data}}{{#if OK}}ok{{else}}ko{{/if}}|{{/each}}',
  unless: '{{#each data}}{{#unless PCT}}none{{/unless}}{{/each}}',
  parent: '{{#each data}}{{NAME}}-{{../title}};{{/each}}',
  with: '{{#with nested.inner}}{{value}}/{{../title}}{{/with}}',
  blockParams: '{{#each data as |row i|}}{{i}}:{{row.NAME}} {{/each}}',
  nestedEach:
    '{{#each data}}{{#each ../data}}{{@../index}}{{@index}} {{/each}}|{{/each}}',
  whitespace:
    '<ul>\n  {{~#each data~}}\n    <li>{{NAME}}</li>\n  {{~/each~}}\n</ul>',
  comment: 'a{{! hidden }}b{{!-- also hidden --}}c',
  sections: '{{#title}}[{{this}}]{{/title}}{{^missing}}none{{/missing}}',
  root: '{{#each data}}{{@root.title}}{{/each}}',
  stringify: '{{stringify nested 1}} {{stringify title 1}}',
  formatNumber: '{{#each data}}{{formatNumber COUNT}} {{/each}}',
  dateFormat: '{{dateFormat "2026-11-30" format="DD/MM/YYYY"}}',
  parseJson: '{{#with (parseJson json)}}{{a}}{{/with}}',
  libHelpers:
    '{{#each data}}{{ifx (gt COUNT 10) "big" "small"}} {{sum COUNT 1}} {{uppercase NAME}} {{/each}}{{#if (gt data.length 2)}}many{{/if}} {{join (lookup data 0) ","}}',
  groupBy:
    '{{#group data by="group"}}[{{value}}:{{#each items}}{{NAME}} {{/each}}]{{/group}}',
  subexpr: '{{#if (eq title "Report & co")}}same{{/if}}',
  literals: '{{#if true}}T{{/if}}{{#if false}}F{{/if}}{{#if 0}}Z{{/if}}',
  lookup: '{{lookup data 1}} {{#with (lookup data 2)}}{{NAME}}{{/with}}',
};

test.each(Object.entries(templates))(
  'renders %s exactly like Handlebars.compile',
  (_name, source) => {
    const expected = Handlebars.compile(source)(data);
    expect(renderTemplate(Handlebars, source, data)).toBe(expected);
  },
);

test('never reads the prototype (same rule as Handlebars 4.6+)', () => {
  const source = '{{constructor}}{{__proto__}}{{data.constructor.name}}';
  expect(renderTemplate(Handlebars, source, data)).toBe('');
});

test('works with eval forbidden (Content-Security-Policy)', () => {
  const OriginalFunction = global.Function;
  // any new Function() / eval during rendering throws
  (global as any).Function = function forbidden() {
    throw new EvalError('eval is blocked by the CSP');
  };
  const originalEval = global.eval;
  (global as any).eval = () => {
    throw new EvalError('eval is blocked by the CSP');
  };
  try {
    expect(
      renderTemplate(Handlebars, templates.libHelpers + templates.each, data),
    ).toContain('<li>0 Bo &lt;A&gt; 1200</li>');
  } finally {
    global.Function = OriginalFunction;
    global.eval = originalEval;
  }
});

test('unknown helper with arguments fails like Handlebars', () => {
  expect(() => renderTemplate(Handlebars, '{{nope title}}', data)).toThrow(
    /Missing helper/,
  );
});

test('style template stays inside the chart scope', () => {
  // eslint-disable-next-line global-require
  const { scopedChartCss } = require('../src/Handlebars');
  expect(scopedChartCss('.a { color: red; } .b:hover { x: 1 }')).toBe(
    '.a { color: red; } .b:hover { x: 1 }',
  );
  expect(scopedChartCss('@import url(x.css); .a {}')).toBe(null);
  expect(scopedChartCss('@media (max-width: 1px) { .a { b: 1 } }')).not.toBe(
    null,
  );
  expect(scopedChartCss('@font-face { font-family: x }')).toBe(null);
  // stylis line comments: the way the previous counter was bypassed
  expect(scopedChartCss('//{\n} body { display: none }')).toBe(null);
  expect(scopedChartCss('} body { display: none } .a {')).toBeNull();
  // unclosed: stylis closes it inside the scope, no escape
  expect(scopedChartCss('.a { color: red; ')).not.toBeNull();
  // anything the CSS parser would apply outside the chart is rejected
  expect(scopedChartCss('/*{*/} body { display: none }')).toBe(null);
  expect(scopedChartCss('.a { content: "{" } } body { x: 1 } .b {')).toBe(null);
  // strings / escapes / open comments the parser keeps inside the scope are fine
  expect(scopedChartCss(".a { content: '}' }")).not.toBe(null);
  expect(scopedChartCss('.a { content: "x } y" }')).not.toBe(null);
  expect(scopedChartCss('.a { color: red } /* open } body { x: 1 }')).not.toBe(
    null,
  );
  // normal CSS, comments and plain strings are kept
  expect(
    scopedChartCss('/* c */ .a { font-family: "Inter", \'Arial\'; }'),
  ).toBe('/* c */ .a { font-family: "Inter", \'Arial\'; }');
});

test('style template rules are prefixed with the chart class', () => {
  // eslint-disable-next-line global-require
  const { render } = require('spec/helpers/testing-library');
  // eslint-disable-next-line global-require
  const Chart = require('../src/Handlebars').default;
  render(
    <Chart
      data={[]}
      height={100}
      width={100}
      formData={{
        handlebarsTemplate: '<p class="x">hi</p>',
        styleTemplate: 'body { display: none } .x { color: blue }',
      }}
    />,
  );
  const rules = Array.from(document.styleSheets).flatMap(sheet =>
    Array.from(sheet.cssRules).map(rule => rule.cssText),
  );
  const css = [
    ...rules,
    ...Array.from(document.querySelectorAll('style')).map(el => el.textContent),
  ].join('\n');
  expect(css).toMatch(/\.css-[\w-]+ body ?\{ ?display: ?none;? ?\}/);
  expect(css).toMatch(/\.css-[\w-]+ \.x ?\{ ?color: ?blue;? ?\}/);
  // no rule whose selector is the bare page body
  expect(rules.some(r => /^body ?\{/.test(r))).toBe(false);
});
