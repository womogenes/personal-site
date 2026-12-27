import { useRef, useState } from 'react';
import { addDays, format, isValid, parse, startOfDay } from 'date-fns';
import type { DateRange } from 'react-day-picker';
import { CalendarBlankIcon, XIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export function dateBounds(range?: DateRange) {
  if (!range?.from) return undefined;
  const start = startOfDay(range.from);
  const lastDay = startOfDay(range.to ?? range.from);
  return { start: start.toISOString(), end: addDays(lastDay, 1).toISOString() };
}

const dateInputFormat = 'yyyy-MM-dd';

function readDate(value: string) {
  const text = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined;
  const result = parse(text, dateInputFormat, new Date());
  return isValid(result) ? result : undefined;
}

export function dateText(date?: Date) {
  return date ? format(date, dateInputFormat) : '';
}

export function MediaDateFilter({
  dates,
  onChange,
  ready,
}: {
  dates?: DateRange;
  onChange: (range?: DateRange) => void;
  ready: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [dateError, setDateError] = useState(false);
  const [month, setMonth] = useState<Date>();
  const [draft, setDraft] = useState({ from: '', to: '' });
  const trigger = useRef<HTMLButtonElement>(null);
  const from = readDate(draft.from);
  const to = readDate(draft.to);
  const reversed = Boolean(from && to && to < from);
  const invalidEnd = Boolean(draft.to.trim() && !to) || reversed;
  const startLabel = dateText(dates?.from);
  const endLabel = dateText(dates?.to);
  const label =
    endLabel && endLabel !== startLabel
      ? `${startLabel} – ${endLabel}`
      : startLabel || 'Any date';

  function changeInput(field: 'from' | 'to', value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
    setDateError(false);
    const date = readDate(value);
    if (field === 'from' && date) setMonth(date);
  }

  return (
    <div className="flex w-64 min-w-0 items-center gap-2">
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) {
            setCalendarOpen(false);
            setDateError(false);
            setDraft({ from: dateText(dates?.from), to: dateText(dates?.to) });
            setMonth(dates?.from ?? new Date());
          }
          setOpen(next);
        }}
      >
        <PopoverTrigger
          render={
            <Button
              ref={trigger}
              id="filter-date"
              variant="outline"
              className="min-w-0 flex-1 justify-start"
              disabled={!ready}
            />
          }
          aria-label={
            dates?.from ? `Filter by date: ${label}` : 'Filter by date'
          }
        >
          <CalendarBlankIcon />
          <span className="truncate" title={label}>
            {label}
          </span>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="max-w-[calc(100dvw-2rem)]"
          aria-label="Choose an upload date range"
          finalFocus={trigger}
        >
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!from || invalidEnd) return setDateError(true);
              onChange({ from, to: to ?? from });
              setOpen(false);
            }}
          >
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1">
                <Label htmlFor="date-from">Start date</Label>
                <Input
                  id="date-from"
                  placeholder="YYYY-MM-DD"
                  aria-describedby="date-range-note"
                  aria-invalid={dateError && (!from || reversed)}
                  value={draft.from}
                  onChange={(event) => changeInput('from', event.target.value)}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="date-to">End date</Label>
                <Input
                  id="date-to"
                  placeholder="YYYY-MM-DD"
                  aria-describedby="date-range-note"
                  aria-invalid={dateError && invalidEnd}
                  value={draft.to}
                  onChange={(event) => changeInput('to', event.target.value)}
                />
              </div>
            </div>
            <p
              id="date-range-note"
              role="status"
              className="text-destructive text-xs empty:hidden"
            >
              {dateError &&
                (reversed
                  ? 'End date is before start date.'
                  : 'Enter dates as YYYY-MM-DD.')}
            </p>
            {calendarOpen && (
              <Calendar
                id="date-range-calendar"
                className="mx-auto [--cell-size:--spacing(8)]"
                classNames={{ week: 'rdp-week flex w-full' }}
                captionLayout="dropdown"
                startMonth={new Date(1900, 0)}
                endMonth={
                  new Date(
                    Math.max(
                      new Date().getFullYear() + 1,
                      month?.getFullYear() ?? 0,
                    ),
                    11,
                  )
                }
                fixedWeeks
                mode="range"
                resetOnSelect
                month={month}
                onMonthChange={setMonth}
                selected={
                  from ? { from, to: reversed ? undefined : to } : undefined
                }
                onSelect={(selection) => {
                  setDateError(false);
                  setDraft({
                    from: dateText(selection?.from),
                    to: dateText(selection?.to),
                  });
                }}
              />
            )}
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Show calendar"
                aria-expanded={calendarOpen}
                aria-controls={calendarOpen ? 'date-range-calendar' : undefined}
                onClick={() => setCalendarOpen((shown) => !shown)}
              >
                <CalendarBlankIcon />
              </Button>
              <Button type="submit">Apply</Button>
            </div>
          </form>
        </PopoverContent>
      </Popover>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Clear date filter"
        className={dates?.from ? undefined : 'invisible'}
        disabled={!dates?.from}
        onClick={() => {
          onChange(undefined);
          trigger.current?.focus();
        }}
      >
        <XIcon />
      </Button>
    </div>
  );
}
