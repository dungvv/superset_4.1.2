import dayjs from 'dayjs';
import { quarterOf, quarterStartIso } from '../src/TimeFilterChart';

test('quarter start dates', () => {
  expect(quarterStartIso('2026', 'Q1')).toBe('2026-01-01');
  expect(quarterStartIso('2026', 'Q3')).toBe('2026-07-01');
  expect(quarterStartIso('2026', 'Q4')).toBe('2026-10-01');
});

test('picked date maps back to its quarter', () => {
  expect(quarterOf(dayjs('2026-03-31'))).toBe('Q1');
  expect(quarterOf(dayjs('2026-04-01'))).toBe('Q2');
  expect(quarterOf(dayjs('2026-12-31'))).toBe('Q4');
  // round trip, as the picker does
  ['Q1', 'Q2', 'Q3', 'Q4'].forEach(q =>
    expect(quarterOf(dayjs(quarterStartIso('2026', q)))).toBe(q),
  );
});
