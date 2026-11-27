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
import { useState, useCallback, useEffect, useRef, FocusEvent, FC } from 'react';

import { t, useTheme } from '@superset-ui/core';

import { AntdInput, Select } from 'src/components';
import { Input } from 'src/components/Input';
import { CronPicker, CronError } from 'src/components/CronPicker';
import { StyledInputContainer } from '../AlertReportModal';

export interface AlertReportCronSchedulerProps {
  value: string;
  onChange: (change: string) => any;
}

enum ScheduleType {
  Picker = 'picker',
  Interval = 'interval',
  Input = 'input',
}

type IntervalUnit = 'minute' | 'hour';

// only values that divide the hour / the day, so the runs are evenly spaced
const INTERVAL_VALUES: Record<IntervalUnit, number[]> = {
  minute: [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30],
  hour: [1, 2, 3, 4, 6, 8, 12],
};

const buildIntervalCron = (unit: IntervalUnit, every: number) =>
  unit === 'minute' ? `*/${every} * * * *` : `0 */${every} * * *`;

const parseIntervalCron = (
  cron: string,
): { unit: IntervalUnit; every: number } | null => {
  const minutes = /^\*\/(\d+) \* \* \* \*$/.exec(cron.trim());
  if (minutes && INTERVAL_VALUES.minute.includes(Number(minutes[1]))) {
    return { unit: 'minute', every: Number(minutes[1]) };
  }
  const hours = /^0 \*\/(\d+) \* \* \*$/.exec(cron.trim());
  if (hours && INTERVAL_VALUES.hour.includes(Number(hours[1]))) {
    return { unit: 'hour', every: Number(hours[1]) };
  }
  return null;
};

const SCHEDULE_TYPE_OPTIONS = [
  {
    label: t('Recurring (every)'),
    value: ScheduleType.Picker,
  },
  {
    label: t('Every N minutes / hours'),
    value: ScheduleType.Interval,
  },
  {
    label: t('CRON Schedule'),
    value: ScheduleType.Input,
  },
];

export const AlertReportCronScheduler: FC<AlertReportCronSchedulerProps> = ({
  value,
  onChange,
}) => {
  const theme = useTheme();
  const inputRef = useRef<AntdInput>(null);
  const initialInterval = parseIntervalCron(value || '');
  const [scheduleFormat, setScheduleFormat] = useState<ScheduleType>(
    initialInterval ? ScheduleType.Interval : ScheduleType.Picker,
  );
  const [intervalUnit, setIntervalUnit] = useState<IntervalUnit>(
    initialInterval?.unit ?? 'minute',
  );
  const [intervalEvery, setIntervalEvery] = useState<number>(
    initialInterval?.every ?? 10,
  );

  // an alert saved with an interval cron is opened in the interval form, also
  // when its cron arrives after the form was created
  useEffect(() => {
    const parsed = parseIntervalCron(value || '');
    if (parsed && scheduleFormat === ScheduleType.Picker) {
      setScheduleFormat(ScheduleType.Interval);
      setIntervalUnit(parsed.unit);
      setIntervalEvery(parsed.every);
    }
  }, [value]);

  const customSetValue = useCallback(
    (newValue: string) => {
      onChange(newValue);
      inputRef.current?.setValue(newValue);
    },
    [inputRef, onChange],
  );

  const handleBlur = useCallback(
    (event: FocusEvent<HTMLInputElement>) => {
      onChange(event.target.value);
    },
    [onChange],
  );

  const handlePressEnter = useCallback(() => {
    onChange(inputRef.current?.input.value || '');
  }, [onChange]);

  const [error, onError] = useState<CronError>();

  return (
    <>
      <StyledInputContainer>
        <div className="control-label">
          {t('Schedule type')}
          <span className="required">*</span>
        </div>
        <div className="input-container">
          <Select
            ariaLabel={t('Schedule type')}
            placeholder={t('Schedule type')}
            onChange={(e: ScheduleType) => {
              setScheduleFormat(e);
              if (e === ScheduleType.Interval) {
                customSetValue(buildIntervalCron(intervalUnit, intervalEvery));
              }
            }}
            value={scheduleFormat}
            options={SCHEDULE_TYPE_OPTIONS}
          />
        </div>
      </StyledInputContainer>

      <StyledInputContainer data-test="input-content" className="styled-input">
        <div className="control-label">
          {t('Schedule')}
          <span className="required">*</span>
        </div>
        {scheduleFormat === ScheduleType.Interval && (
          <div
            data-test="interval-schedule"
            style={{ display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <span>{t('Every')}</span>
            <Select
              ariaLabel={t('Interval')}
              value={intervalEvery}
              options={INTERVAL_VALUES[intervalUnit].map(n => ({
                label: String(n),
                value: n,
              }))}
              onChange={(n: number) => {
                setIntervalEvery(n);
                customSetValue(buildIntervalCron(intervalUnit, n));
              }}
              css={{ width: 90 }}
            />
            <Select
              ariaLabel={t('Interval unit')}
              value={intervalUnit}
              options={[
                { label: t('minutes'), value: 'minute' },
                { label: t('hours'), value: 'hour' },
              ]}
              onChange={(unit: IntervalUnit) => {
                const every = INTERVAL_VALUES[unit].includes(intervalEvery)
                  ? intervalEvery
                  : INTERVAL_VALUES[unit][0];
                setIntervalUnit(unit);
                setIntervalEvery(every);
                customSetValue(buildIntervalCron(unit, every));
              }}
              css={{ width: 120 }}
            />
          </div>
        )}
        {scheduleFormat === ScheduleType.Input && (
          <Input
            type="text"
            name="crontab"
            ref={inputRef}
            style={error ? { borderColor: theme.colors.error.base } : {}}
            placeholder={t('CRON expression')}
            value={value}
            onBlur={handleBlur}
            onChange={e => customSetValue(e.target.value)}
            onPressEnter={handlePressEnter}
          />
        )}
        {scheduleFormat === ScheduleType.Picker && (
          <CronPicker
            clearButton={false}
            value={value}
            setValue={customSetValue}
            displayError={scheduleFormat === ScheduleType.Picker}
            onError={onError}
          />
        )}
      </StyledInputContainer>
    </>
  );
};
