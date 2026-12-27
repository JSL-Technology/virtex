import { VxDateFieldComponent } from './date-field.component';
import { VxDateRangeComponent } from './date-range.component';
import { VxDueDateComponent } from './due-date.component';

export { VxDateFieldComponent, toCalendarDate } from './date-field.component';
export { VxDateRangeComponent } from './date-range.component';
export { VxDueDateComponent } from './due-date.component';
export { VxMomentFieldComponent } from './moment-field.component';
export { completeRange, orderedRange, type DateRangeValue } from './date-range-value';
export { VxRangeCalendarComponent, type CalendarGranularity } from './range-calendar.component';
export { VX_CALENDAR_TODAY } from './calendar-today';
export {
  DATE_RANGE_PRESETS,
  FILTER_PRESETS,
  ACCOUNTING_PRESETS,
  VALIDITY_PRESETS,
  type DateRangePreset,
  presetDays,
  presetSelection,
} from './date-range-presets';
export { dateOrder } from './date-range.validator';

export const VX_DATE = [VxDateFieldComponent, VxDateRangeComponent, VxDueDateComponent] as const;
