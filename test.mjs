// node --test
// 답 문장은 2026-12-20 주 GenRank.com 응답에서 필요한 줄만 옮긴 것이다. cache/가 있으면 받은 응답 전체로도 확인한다.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import {
  daytimeLows, digest, duration, fastest, fromNow, ics, kstDate, kstMs, kstTime, levelAt, nameTable, risen, sentenceFor, tideEvents, tideMentions,
} from './src/lib.mjs';

const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} ≉ ${b} (±${by})`);

// 저조 0cm에서 6시간 12분 뒤 고조. 조차만 바꿔 쓴다.
const day = (range) =>
  tideEvents({
    '2027-01-03': [
      { time: '04:00', level: 0, type: 'low' },
      { time: '10:12', level: range, type: 'high' },
      { time: '16:24', level: 0, type: 'low' },
      { time: '22:36', level: range, type: 'high' },
    ],
  });

test('코사인 보간: 고조·저조에서는 예보값, 한가운데는 중간, 범위 밖은 null', () => {
  const e = day(600);
  assert.equal(levelAt(e, kstMs('2027-01-03', '04:00')), 0);
  assert.equal(levelAt(e, kstMs('2027-01-03', '10:12')), 600);
  near(levelAt(e, kstMs('2027-01-03', '07:06')), 300, 0.01);
  near(levelAt(e, kstMs('2027-01-03', '13:18')), 300, 0.01);
  assert.equal(levelAt(e, kstMs('2027-01-03', '03:59')), null);
  assert.equal(levelAt(e, kstMs('2027-01-03', '22:37')), null);
});

test('잠기는 시간: 기획의 어림값과 맞고, 그 시간만큼 지나면 정확히 15cm', () => {
  for (const [range, minutes, speed] of [[850, 4.2, 3.6], [650, 5.5, 2.7], [200, 17.8, 0.84], [25, 152, 0.106]]) {
    const e = day(range);
    const f = fastest(e, '2027-01-03');
    near(f.minutes, minutes, minutes * 0.03);
    near(f.cmPerMin, speed, speed * 0.03);
    near(risen(e, f.start, f.minutes * 60000), 15, 0.01);
  }
});

test('밀물이 15cm보다 작으면 잠기지 않는다', () => {
  const f = fastest(day(12), '2027-01-03');
  assert.equal(f.minutes, null);
  assert.equal(kstTime(f.start), '04:00');
  assert.equal(fastest(day(600), '2027-01-05'), null);
});

test('지금부터: 차는 중이면 지금, 빠지는 중이면 다음 저조부터', () => {
  const e = day(600);
  const up = fromNow(e, kstMs('2027-01-03', '07:00'));
  assert.equal(up.falling, false);
  near(risen(e, up.start, up.minutes * 60000), 15, 0.01);
  const down = fromNow(e, kstMs('2027-01-03', '12:00'));
  assert.equal(down.falling, true);
  assert.equal(kstTime(down.start), '16:24');
  assert.equal(fromNow(e, kstMs('2027-01-03', '10:00')).minutes, null); // 고조 직전에는 15cm가 남지 않는다
  assert.equal(fromNow(e, kstMs('2027-01-04', '12:00')), null);
});

test('고조가 지나면 더 오르지 않는다', () => {
  const e = day(600);
  assert.equal(risen(e, kstMs('2027-01-03', '04:00'), 9 * 3600000), 600);
});

test('날짜, 시간 글, 낮 저조, 알람', () => {
  assert.equal(kstDate(Date.parse('2027-01-02T15:30:00Z')), '2027-01-03');
  assert.equal(duration(5.53), '5분 32초');
  assert.equal(duration(150), '2시간 30분');
  assert.equal(duration(17.8), '18분');
  const days = { '2027-01-03': [{ time: '09:59', level: 1, type: 'low' }], '2027-01-04': [{ time: '10:40', level: 1, type: 'low' }] };
  assert.deepEqual(daytimeLows(days, '2027-01-03').map((l) => l.date), ['2027-01-04']);
  const text = ics({ id: 'x', date: '2027-01-04', time: '10:40', title: '저조, 10:40', note: '가\n나' });
  assert.match(text, /DTSTART:20270104T014000Z\r\n/);
  assert.match(text, /SUMMARY:저조\\, 10:40\r\n/);
  assert.match(text, /DESCRIPTION:가\\n나\r\n/);
});

const GEMINI = `3. **제주 협재해수욕장 / 금능해수욕장 (제주도)**
   * **특징:** 에메랄드빛 맑은 바다와 고운 모래로 유명합니다. 특히 **금능해수욕장**은 간조 때(물이 빠질 때) 얕은 물웅덩이와 모래사장이 넓게 드러나 어린아이들이 안전하게 물놀이하고 조개나 게를 관찰하기 좋습니다.

4. **충남 대천해수욕장 (서해안)**
   * **특징:** 서해안이지만 모래사장이 넓고 단단해 아이들이 뛰어놀기 좋습니다. 완만한 해안선과 풍부한 놀거리가 강점입니다.

* 서해나 남해 일부 해변(다대포, 금능 등)은 **물때(간조·만조)**에 따라 바닷물이 빠져나가는 정도가 다르므로 방문 전 시간대를 확인하시는 것이 좋습니다.`;

test('바다마다 그 바다를 두고 한 문장을 찾는다', () => {
  assert.equal(sentenceFor(GEMINI, ['대천해수욕장']), '서해안이지만 모래사장이 넓고 단단해 아이들이 뛰어놀기 좋습니다.');
  assert.equal(sentenceFor(GEMINI, ['제주 협재해수욕장']), '에메랄드빛 맑은 바다와 고운 모래로 유명합니다.');
  const table = '| 을왕리 해수욕장 | 인천 | 모래 해변, 아이 동반 적합, 인천공항 근처 | 아이 동반 가족 |';
  assert.equal(sentenceFor(table, ['인천 을왕리해수욕장']), '인천, 모래 해변, 아이 동반 적합, 인천공항 근처, 아이 동반 가족');
  // 아래 줄이 다른 바다 이야기면 가져오지 않는다.
  const two = '- 부산 해운대\n  - 광안리: 밤이 되면 화려한 광안대교 야경과 드론 쇼 등 볼거리가 가득합니다.';
  assert.doesNotMatch(sentenceFor(two, ['부산 해운대해수욕장'], ['광안리 해수욕장']), /광안리/);
});

test('물때를 말한 문장: 어느 바다 이야기인지, 확인하라고 했는지, 시각을 말했는지', () => {
  const t = tideMentions(GEMINI, ['제주 협재해수욕장', '금능해수욕장', '대천해수욕장', '다대포해수욕장']);
  assert.equal(t.length, 2);
  assert.deepEqual(t[0].seas, ['금능해수욕장']);
  assert.equal(t[0].check, false);
  assert.deepEqual(t[1].seas, ['금능해수욕장', '다대포해수욕장']);
  assert.equal(t[1].check, true);
  assert.ok(t.every((x) => !x.clock));
  assert.equal(tideMentions('간조는 오전 10시 30분입니다.', [])[0].clock, true);
  assert.equal(tideMentions('썰물 때 1시간쯤 걷습니다.', [])[0].clock, false);
  assert.equal(tideMentions('야간조명이 예쁩니다.', []).length, 0);
  assert.equal(tideMentions('[태안 장삼포, 물때·갯벌 체험까지](https://blog.naver.com/x)', []).length, 0);
});

test('이름은 표에 있는 것만 짝짓는다', () => {
  const find = nameTable([{ id: 'daecheon', name: '대천해수욕장', aliases: ['보령 대천 해수욕장'] }]);
  assert.equal(find('보령 대천해수욕장').id, 'daecheon');
  assert.equal(find('클리어워터 비치(플로리다)'), null);
});

test('받은 응답 전체: 깨진 문장이 없고, 원문에 없는 말을 만들지 않는다', async (t) => {
  const files = (await readdir('cache').catch(() => [])).filter((f) => /results.*week_/.test(f));
  if (!files.length) return t.skip('cache/ 없음');
  const find = nameTable(JSON.parse(await readFile('places.json', 'utf8')));
  let lines = 0;
  let seas = 0;
  for (const f of files) {
    const d = JSON.parse(await readFile(`cache/${f}`, 'utf8'));
    const ok = d.responses.filter((r) => r.status === 'ok');
    for (const [i, a] of digest(d, find).entries()) {
      const raw = ok[i].response_text.replace(/\[강조 표시 (?:시작|끝)\]/g, '').replace(/[^가-힣]/g, '');
      const matched = a.seas.filter((s) => find(s.name));
      seas += matched.length;
      for (const line of [...matched.map((s) => s.line), ...a.tide.map((x) => x.line)].filter(Boolean)) {
        lines++;
        assert.ok(line.length <= 141, line);
        assert.doesNotMatch(line, /https?:|\*\*|\]\(/, line);
        // 표의 줄은 이름 칸을 빼고 쉼표로 이으므로 조각마다 원문에 있는지 본다.
        for (const part of line.split(', ')) assert.ok(raw.includes(part.replace(/[^가-힣]/g, '')), `${f}: ${line}`);
      }
    }
  }
  assert.ok(seas > 0 && lines > seas * 0.9, `바다 ${seas}, 문장 ${lines}`);
});
