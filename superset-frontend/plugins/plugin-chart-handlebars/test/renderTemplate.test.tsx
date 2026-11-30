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
  const scoped = (css: string) => scopedChartCss(css, 'hb-x');
  const rulesOutsideScope = (out: string) =>
    out
      .replace(/@(media|supports)[^{]*\{/g, '')
      .split('}')
      .map(part => part.split('{')[0].trim())
      .filter(Boolean)
      .flatMap(selectors => selectors.split(','))
      .filter(sel => !/^\.hb-x(\s|>|$)/.test(sel.trim()));

  // kept, every rule prefixed with the scope
  const ok = scoped(
    '.a { color: red; } .b:hover { x: 1 } @media (max-width: 1px) { .c { d: 1 } }',
  );
  expect(ok).toContain('.hb-x .a{color:red;}');
  expect(rulesOutsideScope(ok)).toEqual([]);
  expect(
    scoped('/* c */ .a { content: \'}\'; font-family: "Inter" }'),
  ).not.toBe(null);
  expect(scoped('> .direct { x: 1 }')).toMatch(/\.hb-x ?>\.direct/);

  // anything that would apply outside the chart: dropped
  [
    '} body { display: none } .a {',
    '/*{*/} body { display: none }',
    '//{\n} body { display: none }',
    '.a { content: "{" } } body { x: 1 } .b {',
    '~ div { display: none }',
    '+ div { display: none }',
    '&:hover { x: 1 }',
    '@import url(x.css); .a {}',
    '@font-face { font-family: x }',
    '@keyframes k { from { x: 1 } }',
    'label: x; } body { x: 1 } .a {',
  ].forEach(css => expect(scoped(css)).toBe(null));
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
  const css = Array.from(document.querySelectorAll('style'))
    .map(el => el.textContent || '')
    .join('\n');
  expect(css).toMatch(/\.hb-chart-\w+ body\{display:none;\}/);
  expect(css).toMatch(/\.hb-chart-\w+ \.x\{color:blue;\}/);
  // the scope class is on the chart container
  expect(document.querySelector('[class*="hb-chart-"]')).not.toBeNull();
  // no rule of the chart CSS targets the bare page body
  expect(css).not.toMatch(/(^|\})body\{/);
});

test('browser-parse check rejects any rule outside the scope', () => {
  // eslint-disable-next-line global-require
  const { sheetInsideScope } = require('../src/Handlebars');
  const parsed = (css: string) => {
    const el = document.createElement('style');
    el.textContent = css;
    document.head.appendChild(el);
    const rules = el.sheet!.cssRules;
    const ok = sheetInsideScope(rules, '.hb-x');
    el.remove();
    return ok;
  };
  expect(parsed('.hb-x .a { color: red } .hb-x > .b { color: blue }')).toBe(
    true,
  );
  expect(parsed('@media (max-width: 1px) { .hb-x .a { color: red } }')).toBe(
    true,
  );
  expect(parsed('.hb-x .a { color: red } body { display: none }')).toBe(false);
  expect(parsed('.hb-x ~ div { display: none }')).toBe(false);
  expect(parsed('.hb-x + div { display: none }')).toBe(false);
  expect(parsed('.hb-x .a, body { color: red }')).toBe(false);
  expect(parsed('@media all { body { color: red } }')).toBe(false);
  expect(parsed('@font-face { font-family: x; src: url(x.woff) }')).toBe(false);
});
