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
/**
 * Optional check against real charts: HANDLEBARS_FIXTURES=/path/to.json,
 * a list of {id, template, data} dumped from a Superset instance (kept out of
 * git: it holds production data). Skipped when the variable is not set.
 */
import { readFileSync } from 'fs';
import Handlebars from 'handlebars';
import '../src/components/Handlebars/HandlebarsViewer';
import { renderTemplate } from '../src/components/Handlebars/renderTemplate';
import { scopedChartCss } from '../src/Handlebars';

const path = process.env.HANDLEBARS_FIXTURES;
const fixtures: {
  id: number;
  template: string;
  style?: string;
  data: any[] | null;
}[] = path ? JSON.parse(readFileSync(path, 'utf8')) : [];

(path ? describe : describe.skip)('real Handlebars charts', () => {
  test.each(fixtures.map(f => [f.id, f] as const))(
    'chart %s renders like Handlebars.compile',
    (_id, f) => {
      const context = { data: f.data || [] };
      const expected = Handlebars.compile(f.template)(context);
      expect(renderTemplate(Handlebars, f.template, context)).toBe(expected);
      // the chart's CSS is kept, not dropped by the scope check
      if (f.style) {
        expect(scopedChartCss(f.style, 'hb-x')).not.toBeNull();
      }
    },
  );
});
