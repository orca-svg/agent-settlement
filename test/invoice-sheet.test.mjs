// 청구서 시트: 사람에게는 금액과 까닭만 보인다. 방 version 같은 내부 값은 화면에 두지 않는다(사용자 테스트 11/5: "불필요한 정보")
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../public/room.js', import.meta.url), 'utf8');

test('청구서 시트에 방 version을 보이지 않는다', () => {
  const sheet = src.slice(src.indexOf('function invoiceSheet()'), src.indexOf('function invoiceSheet()') + 2000);
  assert.match(sheet, /낸 돈 \$\{won\(inv\.paid\)\} · 내 몫 \$\{won\(inv\.owed\)\}/);
  assert.doesNotMatch(sheet, /version/);
});
