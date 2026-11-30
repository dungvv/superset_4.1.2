import { openDetailUrlWithCurrentFilters } from '../src/KpiLineChart';
import transformProps from '../src/plugin/transformProps';

let openSpy: jest.SpyInstance;
beforeEach(() => {
  window.history.pushState({}, '', '/superset/dashboard/1/?time_grain=day');
  openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
});
afterEach(() => openSpy.mockRestore());

test('rejects script and data URLs', () => {
  // eslint-disable-next-line no-script-url
  expect(openDetailUrlWithCurrentFilters('javascript:alert(1)')).toBe(false);
  expect(openDetailUrlWithCurrentFilters('data:text/html,x')).toBe(false);
  expect(openSpy).not.toHaveBeenCalled();
});

test('same-origin links keep the current period', () => {
  expect(openDetailUrlWithCurrentFilters('/superset/dashboard/2/')).toBe(true);
  expect(openSpy).toHaveBeenCalledWith(
    '/superset/dashboard/2/?time_grain=day',
    '_self',
  );
});

test('other hosts do not receive the current params', () => {
  openDetailUrlWithCurrentFilters('https://example.com/report');
  expect(openSpy).toHaveBeenCalledWith('https://example.com/report', '_self');
});

test('tooltip escapes labels and series names', () => {
  const props = transformProps({
    width: 400,
    height: 300,
    formData: {},
    queriesData: [
      {
        data: [
          { ds: 'summary', kpi: 90, cur: 90, prev: 90 },
          { ds: 'MTD', kpi: 90, cur: 90, prev: 90 },
          { ds: '<img src=x onerror=alert(1)>', kpi: 90, cur: 91, prev: 89 },
        ],
        colnames: ['ds', 'kpi', 'cur', 'prev'],
      },
    ],
    hooks: {},
    datasource: {},
  } as any);
  const { formatter } = (props.echartOptions as any).tooltip;
  const html = formatter([
    {
      name: '<img src=x onerror=alert(1)>',
      seriesName: '<b>x</b>',
      marker: '',
      data: ['d', 91],
    },
  ]);
  expect(html).not.toContain('<img');
  expect(html).not.toContain('<b>');
  expect(html).toContain('&lt;img');
});
