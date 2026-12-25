// node --test
// 답 문장은 2026-12-20 주 GenRank.com 응답에서 필요한 줄만 옮긴 것이다. cache/가 있으면 받은 응답 전체로도 확인한다.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import {
  daytimeLows, digest, duration, fastest, fromNow, ics, kstDate, kstMs, kstTime, levelAt, nameTable, nearDays, nextLow, risen, sentenceFor, tideEvents, tideMentions,
} from './src/lib.mjs';
import { collect } from './src/genrank.mjs';

const near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} ≉ ${b} (±${by})`);

// 간조 0cm에서 6시간 12분 뒤 만조. 조차만 바꿔 쓴다.
const day = (range) =>
  tideEvents({
    '2027-01-03': [
      { time: '04:00', level: 0, type: 'low' },
      { time: '10:12', level: range, type: 'high' },
      { time: '16:24', level: 0, type: 'low' },
      { time: '22:36', level: range, type: 'high' },
    ],
  });

test('코사인 보간: 만조·간조에서는 예보값, 한가운데는 중간, 범위 밖은 null', () => {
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

test('지금부터: 차는 중이면 지금, 빠지는 중이면 다음 간조부터', () => {
  const e = day(600);
  const up = fromNow(e, kstMs('2027-01-03', '07:00'));
  assert.equal(up.falling, false);
  near(risen(e, up.start, up.minutes * 60000), 15, 0.01);
  const down = fromNow(e, kstMs('2027-01-03', '12:00'));
  assert.equal(down.falling, true);
  assert.equal(kstTime(down.start), '16:24');
  assert.equal(fromNow(e, kstMs('2027-01-03', '10:00')).minutes, null); // 만조 직전에는 15cm가 남지 않는다
  assert.equal(fromNow(e, kstMs('2027-01-04', '12:00')), null);
});

test('만조가 지나면 더 오르지 않는다', () => {
  const e = day(600);
  assert.equal(risen(e, kstMs('2027-01-03', '04:00'), 9 * 3600000), 600);
});

test('날짜, 시간 글, 낮 간조, 알람', () => {
  assert.equal(kstDate(Date.parse('2027-01-02T15:30:00Z')), '2027-01-03');
  assert.equal(duration(5.53), '5분 32초');
  assert.equal(duration(150), '2시간 30분');
  assert.equal(duration(17.8), '18분');
  const days = { '2027-01-03': [{ time: '09:59', level: 1, type: 'low' }], '2027-01-04': [{ time: '10:40', level: 1, type: 'low' }] };
  assert.deepEqual(daytimeLows(days, '2027-01-03').map((l) => l.date), ['2027-01-04']);
  const text = ics({ id: 'x', date: '2027-01-04', time: '10:40', title: '간조, 10:40', note: '가\n나' });
  assert.match(text, /DTSTART:20270104T014000Z\r\n/);
  assert.match(text, /SUMMARY:간조\\, 10:40\r\n/);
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
  // 표에서는 맺은 말이 든 칸 하나만 그대로 옮기고, 낱말만 늘어놓은 줄은 옮기지 않는다.
  assert.equal(sentenceFor('| 을왕리 해수욕장 | 인천 | 넓은 백사장이 있어 아이와 놀기 좋음 |', ['인천 을왕리해수욕장']), '넓은 백사장이 있어 아이와 놀기 좋음');
  assert.equal(sentenceFor('| 을왕리 해수욕장 | 인천 | 모래 해변, 아이 동반 적합, 인천공항 근처 |', ['인천 을왕리해수욕장']), '');
  // 아래 줄이 다른 바다 이야기면 가져오지 않는다.
  const two = '- 부산 해운대\n  - 광안리: 밤이 되면 화려한 광안대교 야경과 드론 쇼 등 볼거리가 가득합니다.';
  assert.doesNotMatch(sentenceFor(two, ['부산 해운대해수욕장'], ['광안리 해수욕장']), /광안리/);
});

test('바다 설명이 아닌 말은 옮기지 않는다: 별점, 펜션, 안전, 다른 해변, 뜻이 다른 낱말', () => {
  const none = (text, name, others) => assert.equal(sentenceFor(text, [name], others), '', text);
  none('- 곽지해수욕장: 4.6 (307 reviews) — 관광 명소 — 제주특별자치도 제주시', '곽지해수욕장');
  none('**월송 해변 인근**\n- 바다가 보이는 방이 있고 바비큐를 할 수 있는 펜션입니다.', '월송 해변');
  none('- 제부도해수욕장: 수심이 얕아 아이들이 안전하게 놀기 좋은 곳입니다.', '제부도해수욕장');
  none('- 신두리해수욕장\n  - 태안 쪽의 밭개 해수욕장은 꽃지해수욕장에 비해 사람이 거의 없어 산책하기 좋습니다.', '신두리해수욕장');
  none('일출 명소 해변으로는 넓은 백사장이 있는 정동진이 좋습니다.', '명사해수욕장');
  // 부산 송정과 강릉 송정이 한 답에 있으면 "송정"만으로는 어느 쪽인지 알 수 없다.
  none('송정은 파도가 좋아 서핑을 배우기 좋은 바다입니다.', '강릉 송정해변', ['부산 송정해수욕장']);
  assert.equal(sentenceFor('- 부산 송정해수욕장: 파도가 좋아 서핑을 배우기 좋은 바다입니다.', ['강릉 송정해변'], ['부산 송정해수욕장']), '');
});

test('물때를 말한 문장: 어느 바다 이야기인지, 확인하라고 했는지, 시각을 말했는지', () => {
  const t = tideMentions(GEMINI, ['제주 협재해수욕장', '금능해수욕장', '대천해수욕장', '다대포해수욕장']);
  assert.equal(t.length, 2);
  assert.deepEqual(t[0].seas, ['금능해수욕장']);
  assert.equal(t[0].check, false);
  assert.deepEqual(t[1].seas, ['금능해수욕장', '다대포해수욕장']);
  assert.equal(t[1].check, true);
  assert.ok(t.every((x) => !x.clock));
  // 다른 바다를 두고 한 물때 문장, 어느 바다인지 알 수 없는 문장은 바다에 붙이지 않는다.
  assert.deepEqual(tideMentions('- 중문색달해수욕장: 서핑으로 유명합니다.\n- 태안 방갈리처럼 한적한 곳은 물때를 맞춰야 합니다.', ['중문색달해수욕장'])[0].seas, []);
  assert.deepEqual(tideMentions('해운대해수욕장은 편합니다.\n\n서해안에서는 물때를 미리 확인하세요.', ['해운대해수욕장'])[0].seas, []);
  assert.equal(tideMentions('간조는 오전 10시 30분입니다.', [])[0].clock, true);
  assert.equal(tideMentions('썰물 때 1시간쯤 걷습니다.', [])[0].clock, false);
  assert.equal(tideMentions('야간조명이 예쁩니다.', []).length, 0);
  assert.equal(tideMentions('[태안 장삼포, 물때·갯벌 체험까지](https://blog.naver.com/x)', []).length, 0);
});

test('알람은 지난 간조를 고르지 않는다', () => {
  const low = (time) => ({ time, level: 1, type: 'low' });
  const days = { '2027-01-03': [low('00:30'), low('12:25')], '2027-01-04': [low('01:15'), low('13:12')] };
  const at = (time) => kstMs('2027-01-03', time);
  assert.deepEqual(nextLow(days, '2027-01-03', at('09:00')), { date: '2027-01-03', time: '12:25' });
  assert.deepEqual(nextLow(days, '2027-01-03', at('12:25')), { date: '2027-01-04', time: '01:15' });
  assert.deepEqual(nextLow(days, '2027-01-04', at('09:00')), { date: '2027-01-04', time: '13:12' }); // 다른 날이면 낮 간조
  assert.equal(nextLow(days, '2027-01-02', at('09:00')), null);
});

test('첫 화면에는 40일 뒤까지의 예보를 싣는다', () => {
  const days = { '2026-12-23': 1, '2026-12-24': 1, '2027-02-03': 1, '2027-02-04': 1 };
  assert.deepEqual(Object.keys(nearDays(days, '2026-12-25')), ['2026-12-24', '2027-02-03']);
});

test('다른 질문의 답이 오면 그 질문만 건너뛴다', async () => {
  const load = async (path) => {
    const slug = /questions\/([^/]+)\//.exec(path)[1];
    const got = slug === 'islands-visit-ko' ? 'travel-islands-best-general' : slug;
    return { question: { slug: got, text: got }, models: [], responses: [{ status: 'ok', model_id: 'm', response_text: '', entities: [] }] };
  };
  const { questions, answers } = await collect('2027-01-03', () => null, load);
  assert.equal(questions.length, 7);
  assert.ok(answers.every((a) => questions.some((q) => q.slug === a.q)));
});

test('브라우저로 가는 코드에 뒤돌아보기 정규식이 없다(Safari 16.3 이하에서 문법 오류)', async () => {
  const lib = (await readFile('src/lib.mjs', 'utf8')).split('/* ---------- 이름');
  assert.equal(lib.length, 2);
  const page = await readFile('src/page.js', 'utf8');
  assert.doesNotMatch(lib[0] + page, /\(\?<[=!]/);
  for (const name of /import \{([\s\S]*?)\}/.exec(page)[1].split(',').map((x) => x.trim()).filter(Boolean)) assert.match(lib[0], new RegExp(`export (?:const|function) ${name}\\b`), name);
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
        assert.ok(raw.includes(line.replace(/[^가-힣]/g, '')), `${f}: ${line}`);
      }
      for (const { line } of matched) assert.doesNotMatch(line ?? '', /안전|reviews|…$|펜션/, line);
    }
  }
  assert.ok(seas > 0 && lines > seas * 0.7, `바다 ${seas}, 문장 ${lines}`);
});
