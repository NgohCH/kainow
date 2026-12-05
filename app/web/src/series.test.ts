import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeRule } from './series.ts';

test('a rule and its end in words', () => {
  assert.equal(describeRule({ every: 'week', weekdays: [1] }, { until: '2027-06-30' }), 'every Monday, until 30 Jun 2027');
  assert.equal(describeRule({ every: 'week', weekdays: [4, 1] }, { count: 10 }), 'every Monday and Thursday, 10 times');
  assert.equal(describeRule({ every: 'month', day: 1 }, { until: '2027-01-05' }), 'monthly on day 1, until 5 Jan 2027');
  assert.equal(describeRule({ every: 'month', day: 'last_working_day' }, { count: 1 }), 'monthly on the last working day, 1 time');
  assert.equal(describeRule({ every: 'working_days', n: 3 }, { count: 4 }), 'every 3 working days, 4 times');
  assert.equal(describeRule({ every: 'week', weekdays: [1, 3, 5] }, { count: 2 }), 'every Monday, Wednesday and Friday, 2 times');
});
