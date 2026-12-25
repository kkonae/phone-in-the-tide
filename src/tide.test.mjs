import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTide } from './tide.mjs';

// 공공데이터포털 15156018 명세의 항목 이름으로 만든 응답. 가이드 예시는 XML 한 건뿐이라 나머지 값은 지어낸 것.
const item = (predcDt, predcTdlvVl, extrSe) => ({ obsvtrNm: '군산', lot: 126.563, lat: 35.975, predcDt, predcTdlvVl, extrSe });
const body = (items) => ({
  header: { resultCode: '00', resultMsg: 'NORMAL_SERVICE' },
  body: { items: { item: items }, pageNo: 1, numOfRows: 10, totalCount: 4, type: 'json' },
});
const day = [
  item('2027-01-03 16:31', 698, 3),
  item('2027-01-03 04:12', 712, 1),
  item('2027-01-03 10:40', 41, 2),
  item('2027-01-03 22:55', 88.4, 4),
];
const want = [
  { time: '04:12', level: 712, type: 'high' },
  { time: '10:40', level: 41, type: 'low' },
  { time: '16:31', level: 698, type: 'high' },
  { time: '22:55', level: 88, type: 'low' },
];

test('고조·저조를 시간순으로 읽는다 (response로 감싼 응답도)', () => {
  assert.deepEqual(parseTide(JSON.stringify(body(day)), '2027-01-03'), want);
  assert.deepEqual(parseTide(JSON.stringify({ response: body(day) }), '2027-01-03'), want);
});

test('활용가이드(261106)의 예시 응답 값', () => {
  const guide = { obsvtrNm: '군산', lot: '126.56305', lat: '35.97555', predcDt: '2025-11-26 00:47', predcTdlvVl: '190.0', extrSe: '2' };
  assert.deepEqual(parseTide(JSON.stringify({ response: body(guide) }), '2025-11-26'), [{ time: '00:47', level: 190, type: 'low' }]);
});

test('붙여 쓴 일시, 문자열 숫자, 배열이 아닌 item도 읽는다', () => {
  const one = item('202701030412', '712', '1');
  assert.deepEqual(parseTide(JSON.stringify(body(one)), '2027-01-03'), [want[0]]);
});

test('빈 응답, 다른 날짜, XML 오류, 모르는 값은 오류', () => {
  assert.throws(() => parseTide(JSON.stringify(body([])), '2027-01-03'), /자료 없음/);
  assert.throws(() => parseTide(JSON.stringify(body(day)), '2027-01-04'), /자료 없음/);
  assert.throws(() => parseTide('<OpenAPI_ServiceResponse/>', '2027-01-03'), /JSON이 아닌/);
  assert.throws(() => parseTide(JSON.stringify(body([item('2027-01-03 04:12', 712, 9)])), '2027-01-03'), /읽을 수 없는/);
});
