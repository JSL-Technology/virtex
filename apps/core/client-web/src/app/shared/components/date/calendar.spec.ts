import {
  addDays,
  addMonths,
  addMonthsToMonth,
  clampTo,
  clipRange,
  dayOf,
  daysBetween,
  endOfQuarter,
  isCalendarDay,
  isCalendarMonth,
  lastDayOfMonth,
  monthWeeks,
  monthsBetween,
  ordered,
  splitTypedRange,
  startOfWeek,
  weekdayOf,
  weekdayOrder,
  yearMonths,
} from './calendar';
import { DATE_RANGE_PRESETS, ACCOUNTING_PRESETS, isWholeMonths, matchingPreset, presetDays, presetSelection } from './date-range-presets';

/**
 * The arithmetic under the range picker. Every expectation is a calendar date as a string: the
 * picker this replaced built its days as local `Date`s, which is how a day moves when a clock does.
 */
describe('calendario', () => {
  describe('fechas civiles', () => {
    it('reconoce solo fechas que existen', () => {
      expect(isCalendarDay('2026-09-14')).toBe(true);
      expect(isCalendarDay('2028-02-29')).toBe(true);
      expect(isCalendarDay('2026-02-29')).toBe(false);
      expect(isCalendarDay('2026-13-01')).toBe(false);
      expect(isCalendarDay('2026-9-14')).toBe(false);
      expect(isCalendarDay(null)).toBe(false);
      expect(isCalendarMonth('2026-09')).toBe(true);
      expect(isCalendarMonth('2026-00')).toBe(false);
    });

    it('suma días y meses cruzando años y sin saltarse febrero', () => {
      expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
      expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
      expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
      expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
      expect(addMonths('2026-03-31', -13)).toBe('2025-02-28');
      expect(addMonthsToMonth('2026-11', 3)).toBe('2027-02');
      expect(addMonthsToMonth('2026-01', -1)).toBe('2025-12');
      expect(lastDayOfMonth('2026-02')).toBe('2026-02-28');
      expect(dayOf(2026, 3, 0)).toBe('2026-02-28');
    });

    it('cuenta días y meses entre dos fechas', () => {
      expect(daysBetween('2026-09-01', '2026-09-30')).toBe(29);
      expect(daysBetween('2026-09-30', '2026-09-01')).toBe(-29);
      // Un cambio de hora en marzo no quita ni pone un día.
      expect(daysBetween('2026-03-01', '2026-04-01')).toBe(31);
      expect(monthsBetween('2025-11', '2026-02')).toBe(3);
    });

    it('sabe en qué día de la semana cae una fecha y dónde empieza su semana', () => {
      expect(weekdayOf('2026-09-14')).toBe(1); // lunes
      expect(startOfWeek('2026-09-16', 1)).toBe('2026-09-14');
      expect(startOfWeek('2026-09-16', 0)).toBe('2026-09-13');
      expect(startOfWeek('2026-09-16', 6)).toBe('2026-09-12');
      expect(endOfQuarter('2026-08-20')).toBe('2026-09-30');
    });

    it('ordena, acota y recorta', () => {
      expect(ordered('2026-09-30', '2026-09-01')).toEqual(['2026-09-01', '2026-09-30']);
      expect(clampTo('2026-01-01', '2026-03-01', null)).toBe('2026-03-01');
      expect(clampTo('2026-12-01', null, '2026-09-15')).toBe('2026-09-15');
      expect(clipRange('2026-01-01', '2026-12-31', null, '2026-09-15')).toEqual({ start: '2026-01-01', end: '2026-09-15' });
      expect(clipRange('2027-01-01', '2027-12-31', null, '2026-09-15')).toBeNull();
    });
  });

  describe('rejilla del mes', () => {
    it('rota los días de la semana según el primer día elegido', () => {
      expect(weekdayOrder(1)).toEqual([1, 2, 3, 4, 5, 6, 0]);
      expect(weekdayOrder(0)).toEqual([0, 1, 2, 3, 4, 5, 6]);
      expect(weekdayOrder(6)).toEqual([6, 0, 1, 2, 3, 4, 5]);
    });

    it('pone cada día bajo su columna, con seis filas siempre', () => {
      // Septiembre de 2026 empieza en martes.
      const monday = monthWeeks('2026-09', 1);
      expect(monday).toHaveLength(6);
      expect(monday[0]).toEqual([null, '2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-05', '2026-09-06']);
      const sunday = monthWeeks('2026-09', 0);
      expect(sunday[0]).toEqual([null, null, '2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-05']);
      const saturday = monthWeeks('2026-09', 6);
      expect(saturday[0]).toEqual([null, null, null, '2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04']);
      // Todos los días del mes, una vez cada uno.
      expect(monday.flat().filter(Boolean)).toHaveLength(30);
      expect(sunday.flat().filter(Boolean)).toHaveLength(30);
    });

    it('agrupa los meses del año en filas de tres', () => {
      expect(yearMonths(2026)).toEqual([
        ['2026-01', '2026-02', '2026-03'],
        ['2026-04', '2026-05', '2026-06'],
        ['2026-07', '2026-08', '2026-09'],
        ['2026-10', '2026-11', '2026-12'],
      ]);
    });
  });

  describe('períodos rápidos', () => {
    const today = '2026-09-15'; // martes

    it('cubren el período completo que nombran', () => {
      expect(presetDays('today', today)).toEqual({ start: today, end: today });
      expect(presetDays('yesterday', today)).toEqual({ start: '2026-09-14', end: '2026-09-14' });
      expect(presetDays('last_7_days', today)).toEqual({ start: '2026-09-09', end: today });
      expect(presetDays('last_30_days', today)).toEqual({ start: '2026-08-17', end: today });
      expect(presetDays('this_month', today)).toEqual({ start: '2026-09-01', end: '2026-09-30' });
      expect(presetDays('last_month', today)).toEqual({ start: '2026-08-01', end: '2026-08-31' });
      expect(presetDays('next_month', today)).toEqual({ start: '2026-10-01', end: '2026-10-31' });
      expect(presetDays('this_quarter', today)).toEqual({ start: '2026-07-01', end: '2026-09-30' });
      expect(presetDays('last_quarter', today)).toEqual({ start: '2026-04-01', end: '2026-06-30' });
      expect(presetDays('next_quarter', today)).toEqual({ start: '2026-10-01', end: '2026-12-31' });
      expect(presetDays('this_year', today)).toEqual({ start: '2026-01-01', end: '2026-12-31' });
      expect(presetDays('last_year', today)).toEqual({ start: '2025-01-01', end: '2025-12-31' });
      expect(presetDays('year_to_date', today)).toEqual({ start: '2026-01-01', end: today });
      expect(presetDays('last_12_months', today)).toEqual({ start: '2025-10-01', end: '2026-09-30' });
    });

    it('cuentan la semana desde el día en que la empresa la empieza', () => {
      expect(presetDays('this_week', today, 1)).toEqual({ start: '2026-09-14', end: '2026-09-20' });
      expect(presetDays('this_week', today, 0)).toEqual({ start: '2026-09-13', end: '2026-09-19' });
      expect(presetDays('last_week', today, 6)).toEqual({ start: '2026-09-05', end: '2026-09-11' });
    });

    it('no se equivocan en los bordes del año ni en un bisiesto', () => {
      expect(presetDays('last_month', '2026-01-10')).toEqual({ start: '2025-12-01', end: '2025-12-31' });
      expect(presetDays('last_quarter', '2026-02-01')).toEqual({ start: '2025-10-01', end: '2025-12-31' });
      expect(presetDays('this_month', '2028-02-10')).toEqual({ start: '2028-02-01', end: '2028-02-29' });
      expect(presetDays('yesterday', '2026-03-01')).toEqual({ start: '2026-02-28', end: '2026-02-28' });
    });

    it('se recortan a lo que el campo admite, o se rechazan si no queda nada', () => {
      const bounded = { today, granularity: 'day' as const, max: today };
      expect(presetSelection('this_month', bounded)).toEqual({ start: '2026-09-01', end: today });
      expect(presetSelection('next_month', bounded)).toBeNull();
      expect(presetSelection('this_year', { ...bounded, min: '2026-06-01' })).toEqual({ start: '2026-06-01', end: today });
    });

    it('en meses, cubren meses enteros', () => {
      expect(presetSelection('this_quarter', { today, granularity: 'month' })).toEqual({ start: '2026-07', end: '2026-09' });
      expect(presetSelection('last_12_months', { today, granularity: 'month' })).toEqual({ start: '2025-10', end: '2026-09' });
      expect(ACCOUNTING_PRESETS.every(isWholeMonths)).toBe(true);
      expect(isWholeMonths('last_7_days')).toBe(false);
    });

    it('reconocen el período que un rango ya es', () => {
      const options = { today, granularity: 'day' as const };
      expect(matchingPreset({ start: '2026-08-01', end: '2026-08-31' }, DATE_RANGE_PRESETS, options)).toBe('last_month');
      expect(matchingPreset({ start: '2026-08-01', end: '2026-08-30' }, DATE_RANGE_PRESETS, options)).toBeNull();
      expect(matchingPreset({ start: '2026-08-01', end: null }, DATE_RANGE_PRESETS, options)).toBeNull();
      // Recortado por el máximo, «este mes» sigue siendo «este mes».
      expect(matchingPreset({ start: '2026-09-01', end: today }, ['this_month'], { ...options, max: today })).toBe('this_month');
    });
  });

  describe('un período pegado', () => {
    it('se parte en sus dos fechas por la raya que las separa', () => {
      expect(splitTypedRange('01/09/2026 – 30/09/2026')).toEqual(['01/09/2026', '30/09/2026']);
      expect(splitTypedRange('01/09/2026–30/09/2026')).toEqual(['01/09/2026', '30/09/2026']);
      expect(splitTypedRange('  01.09.2026 — 30.09.2026  ')).toEqual(['01.09.2026', '30.09.2026']);
      //  Un guion con espacios separa; el de dentro de una fecha ISO, no.
      expect(splitTypedRange('2026-09-01 - 2026-09-30')).toEqual(['2026-09-01', '2026-09-30']);
    });

    it('una fecha sola, un extremo vacío o tres fechas no son un período', () => {
      expect(splitTypedRange('2026-09-01')).toBeNull();
      expect(splitTypedRange('01/09/2026')).toBeNull();
      expect(splitTypedRange('01/09/2026 – ')).toBeNull();
      expect(splitTypedRange('01/09/2026 – 15/09/2026 – 30/09/2026')).toBeNull();
      expect(splitTypedRange('')).toBeNull();
    });
  });
});
