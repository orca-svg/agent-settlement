// 첫 화면 데모(#7): 민수의 위치 근거 한 줄은 샘플 타임라인 파일에서 실제로 계산한 값과 같다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readVisits, departure, timelineSummary } from '../public/timeline.js';
import { DEMO_DISPUTE, DEMO_EXPENSES } from '../public/data.js';

const sample = JSON.parse(readFileSync(new URL('../public/samples/timeline-minsu.json', import.meta.url), 'utf8'));
const bar = DEMO_EXPENSES.find((e) => e.id === DEMO_DISPUTE.expense);

test('민수의 샘플 타임라인에서 2차 바 시간대를 읽으면 데모의 떠난 시각과 근거 한 줄이 나온다', () => {
  const result = departure(readVisits(sample), bar);
  assert.equal(result.leftAt, DEMO_DISPUTE.leftAt);
  assert.equal(timelineSummary(result, bar), DEMO_DISPUTE.evidence[1]);
});

test('샘플 근거 한 줄에는 장소 이름이 없다', () => {
  assert.doesNotMatch(DEMO_DISPUTE.evidence[1], /호텔|바|USJ|SAMPLE/);
});
