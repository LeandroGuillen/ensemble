import {
  DEFAULT_CALENDAR, WorldCalendar, dateFromDay, dayNumber, formatDuration,
  formatWorldDate, formatWorldSpan, parseWorldDate, parseWorldSpan,
  resolveCalendar, serializeWorldSpan, spanDays,
} from './world-date.utils';

const COAST: WorldCalendar = {
  name: 'Coast Reckoning', suffix: 'CR',
  months: [{ name: 'Thaw', days: 30 }, { name: 'Gale', days: 30 }, { name: 'Salt', days: 40 }],
};

describe('world-date.utils', () => {
  it('parses dates and spans across default and custom calendars and rejects invalid inputs', () => {
    expect(parseWorldDate('322')).toEqual({ year: 322 });
    expect(parseWorldDate('322-03-09')).toEqual({ year: 322, month: 3, day: 9 });
    expect(parseWorldDate('c. 1')).toEqual({ year: 1, approx: true });
    expect(parseWorldDate('-50')).toEqual({ year: -50 });
    expect(parseWorldDate('322-03-35', COAST)).toEqual({ year: 322, month: 3, day: 35 });
    for (const bad of ['322-13', '322-02-30', 'spring']) expect(parseWorldDate(bad)).toBeNull();
    expect(parseWorldDate('322-04', COAST)).toBeNull();

    expect(parseWorldSpan('330-03-09 → 330-03-10')).toEqual({ start: { year: 330, month: 3, day: 9 }, end: { year: 330, month: 3, day: 10 } });
    expect(parseWorldSpan('330 -> 331')!.end).toEqual({ year: 331 });
    expect(parseWorldSpan('330..331')!.end).toEqual({ year: 331 });
    expect(parseWorldSpan('')).toBeNull();
    expect(parseWorldSpan('331 → 330')).toBeUndefined();
    expect(parseWorldSpan('soon')).toBeUndefined();
  });

  it('converts day numbers/spans, formats dates/spans/durations, and resolves calendars', () => {
    const march = spanDays({ start: { year: 1, month: 3 }, end: null }, DEFAULT_CALENDAR);
    expect(march.end - march.start + 1).toBe(31);
    const coastYr = spanDays({ start: { year: 1 }, end: null }, COAST);
    expect(coastYr.end - coastYr.start + 1).toBe(100);
    expect(dateFromDay(dayNumber({ year: 330, month: 3, day: 9 }, COAST), COAST)).toEqual({ year: 330, month: 3, day: 9 });
    expect(dateFromDay(dayNumber({ year: -2, month: 2, day: 1 }, COAST), COAST)).toEqual({ year: -2, month: 2, day: 1 });

    expect(formatWorldDate({ year: 330, month: 3, day: 9 }, DEFAULT_CALENDAR)).toBe('9 Mar 330');
    expect(formatWorldDate({ year: 1, approx: true }, COAST, { suffix: true })).toBe('c. 1 CR');
    expect(formatWorldDate({ year: 1, month: 3, day: 2 }, COAST)).toBe('2 Salt 1');
    expect(formatWorldSpan({ start: { year: 330, month: 3, day: 3 }, end: { year: 330, month: 3, day: 9 } }, DEFAULT_CALENDAR)).toBe('3 – 9 Mar 330');
    expect(serializeWorldSpan({ start: { year: 330, month: 3, day: 3 }, end: { year: 330, month: 4 } })).toBe('330-03-03 → 330-04');
    expect([formatDuration(1, DEFAULT_CALENDAR), formatDuration(34, DEFAULT_CALENDAR), formatDuration(120, DEFAULT_CALENDAR), formatDuration(365 * 3 + 120, DEFAULT_CALENDAR)])
      .toEqual(['1 day', '34 days', '4 mo', '3 yrs 4 mo']);

    expect(resolveCalendar(undefined).months.length).toBe(12);
    expect(resolveCalendar({ months: [{ name: '', days: 0 }] }).months.length).toBe(12);
    expect(resolveCalendar({ name: ' Reckoning ', months: [{ name: '', days: 20 }] }))
      .toEqual({ name: 'Reckoning', months: [{ name: 'Month 1', days: 20 }] });
  });
});
