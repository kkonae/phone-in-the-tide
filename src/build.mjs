// data/와 places.json으로 정적 사이트를 site/에 만든다.
// SITE_URL: 배포 주소(끝에 /). canonical, sitemap, og 그림 주소에 쓴다.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  PHONE_CM, addDays, cut, dayLabel, daytimeLows, duration, fastest, kstDate, kstTime, looksLikeSea, nameTable, tideEvents, weekLabel, weekday,
} from './lib.mjs';

const ROOT = new URL('..', import.meta.url);
const OUT = new URL('site/', ROOT);
const SITE = (process.env.SITE_URL ?? 'http://localhost:4173/').replace(/\/*$/, '/');
const read = (p) => readFile(new URL(p, ROOT), 'utf8');
const json = async (p) => JSON.parse(await read(p));
const list = (p) => readdir(new URL(p, ROOT)).catch(() => []);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// 받침이 있으면 앞의 조사, 없으면 뒤의 조사.
const josa = (word, a, b) => word + ((word.charCodeAt(word.length - 1) - 0xac00) % 28 ? a : b);
const script = (o) => JSON.stringify(o).replace(/</g, '\\u003c');

/* ---------- 자료 읽기 ---------- */

const places = await json('places.json');
const find = nameTable(places);
const weekFiles = (await list('data/weeks/')).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
if (!weekFiles.length) throw new Error('data/weeks/가 비었습니다. 먼저 node src/genrank.mjs를 실행하세요.');
const weeks = await Promise.all(weekFiles.map((f) => json(`data/weeks/${f}`)));
const latest = weeks.at(-1);

const today = kstDate(Date.now());
const stations = {};
let sample = false;
for (const code of new Set(places.map((p) => p.obsCode).filter(Boolean))) {
  let t = await json(`data/tide/${code}.json`).catch(() => null);
  if (!t) {
    t = await json(`data/tide-sample/${code}.json`).catch(() => null);
    if (t) sample = true;
  }
  if (t) stations[code] = { ...t, events: tideEvents(t.days) };
}
// 표본으로 계산한 숫자는 화면에만 띠와 함께 보여 주고, 검색 결과에 실리는 글과 찾은 사실에는 넣지 않는다.

const answers = weeks.flatMap((w) =>
  w.answers.map((a) => ({
    ...a,
    week: w.week,
    modelName: w.models[a.model] ?? a.model,
    question: w.questions.find((q) => q.slug === a.q).text,
    seas: [
      ...new Map(
        a.seas
          .map((s) => ({ ...s, place: find(s.name) }))
          .filter((s) => s.place)
          .sort((x, y) => (x.line?.length ?? 0) - (y.line?.length ?? 0)) // 같은 바다가 두 번 나오면 설명이 긴 쪽
          .map((s) => [s.place.id, s]),
      ).values(),
    ],
  })),
);
const unknown = new Set(weeks.flatMap((w) => w.answers.flatMap((a) => a.seas.map((s) => s.name))).filter((n) => !find(n) && looksLikeSea(n)));

const seas = places
  .map((p) => {
    const said = answers
      .flatMap((a) => a.seas.filter((s) => s.place.id === p.id).map((s) => ({ ...s, answer: a })))
      .reverse();
    const now = said.filter((s) => s.answer.week === latest.week);
    // 여러 바다를 한꺼번에 묶어 말한 문장보다 그 바다만 말한 문장을 먼저 쓴다.
    const own = (s) => s.line?.length >= 15 && s.answer.seas.filter((o) => o.line === s.line).length === 1;
    const pick = (from) => from.find(own) ?? from.find((s) => s.line?.length >= 15);
    const station = stations[p.obsCode] ?? null;
    return {
      ...p,
      said,
      now,
      quote: pick(now) ?? pick(said) ?? said[0],
      station,
      best: station && fastest(station.events, today),
      fresh: now.length > 0 && now.length === said.length && weeks.length > 1,
    };
  })
  .filter((s) => s.said.length);
const byId = new Map(seas.map((s) => [s.id, s]));

/* ---------- 조각 ---------- */

const COAST = { west: '서해', south: '남해', east: '동해', jeju: '제주' };
const qUrl = (slug) => `https://www.genrank.com/ko-kr/q/${encodeURIComponent(slug)}#model-answers`;
const eUrl = (slug) => `https://www.genrank.com/ko-kr/e/${encodeURIComponent(slug)}`;
const gen = (url, week) => `${weekLabel(week)} · <a href="${url}">GenRank.com에서 보기</a>`;
const genShort = (url, week) => `<a href="${url}">GenRank.com, ${weekLabel(week)}</a>`;
const time = (best) => (!best ? '예보 없음' : best.minutes === null ? '잠기지 않음' : duration(best.minutes));
const speedText = (best) => (best.cmPerMin >= 0.95 ? `1분에 ${best.cmPerMin.toFixed(1)}cm` : `10분에 ${(best.cmPerMin * 10).toFixed(1)}cm`);
const TIDE_LINK = '<a href="https://www.data.go.kr/data/15156018/openapi.do">국립해양조사원 조석예보(고, 저조)</a>';
const TIDE_SRC = sample ? `표본 조석 자료(${TIDE_LINK}를 받기 전)` : TIDE_LINK;
const noStation = (s) => (s.obsCode ? '조석예보를 아직 받지 못함' : '가까운 예보지점 없음');
const stationText = (s) =>
  s.station ? `예보지점 ${esc(s.obsName)}${s.distanceKm == null ? ' (가까운 곳으로 추정한 지점)' : s.distanceKm < 1 ? ' (1km 안)' : ` (약 ${Math.round(s.distanceKm)}km 떨어짐)`}` : noStation(s);
const SAFE = '예보로 계산한 물 높이이며 갯벌의 깊이나 갯골은 알 수 없습니다. 바람과 기압에 따라 달라집니다. 현장 안내와 출입 통제를 먼저 따르세요.';

const from = (s) => `${esc(s.answer.modelName)}의 답 · <a href="${qUrl(s.answer.q)}">“${esc(s.answer.question)}”</a><br>${gen(qUrl(s.answer.q), s.answer.week)}`;

const ruler = `<ol class="ruler" aria-hidden="true">${Array.from({ length: 40 }, (_, i) => `<li style="--n:${i + 1}" data-n="${i + 1}"></li>`).join('')}</ol>`;

const subText = (s) =>
  !s.best
    ? '이 날짜의 조석예보를 받지 못했습니다.'
    : s.best.minutes === null
      ? `이번 밀물은 ${Math.round(s.best.range)}cm. 폰 1대 ${PHONE_CM}cm에 못 미칩니다.`
      : `${dayLabel(today)} 가장 빨리 차는 ${kstTime(s.best.start)}부터 폰 1대 ${PHONE_CM}cm까지`;

// 자바스크립트가 없으면 물은 10초 동안 차는 높이에 멈춰 있다.
const column = (s, quote, root, source, afloat = '') => `<article class="col ${s.coast}" style="--h:${((s.best?.cmPerMin ?? 0) / 6).toFixed(2)}">
${root === null ? '' : `<h2><a href="${root}sea/${s.id}/">${esc(s.name)}</a></h2>\n`}<p class="big">${time(s.best)}</p>
<p class="sub">${subText(s)}</p>
<p class="from src">${source}</p>
<blockquote>${esc(cut(quote.line || `${josa(s.name, '을', '를')} 권했습니다.`, 62))}</blockquote>
${afloat}<div class="water"></div><p class="level" aria-hidden="true">${((s.best?.cmPerMin ?? 0) / 6).toFixed(1)}cm</p>
<div class="mark" style="--n:${PHONE_CM}" aria-hidden="true">폰 1대 ${PHONE_CM}cm</div>
</article>`;

const seaRow = (s, root, extra = '') => `<li class="${s.coast}" style="--half:${((s.best?.cmPerMin ?? 0) / 2).toFixed(3)}"><div class="who">
<p class="top"><a href="${root}sea/${s.id}/">${esc(s.name)}</a><span${s.station ? '' : ' class="src"'}>${s.station ? time(s.best) : noStation(s)}</span></p>
${extra}</div><div class="bar" aria-hidden="true"></div></li>`;

const bySpeed = (a, b) => (b.best?.cmPerMin ?? -1) - (a.best?.cmPerMin ?? -1) || a.name.localeCompare(b.name, 'ko');

const calibrate = `<section class="onlyjs cal"><h2 class="t">실제 크기 맞추기</h2>
<p>화면의 1cm는 기종마다 조금씩 다릅니다. 신용카드의 짧은 변을 아래 칸에 대고, 폭이 같아질 때까지 막대를 옮기세요. 한 번 맞추면 이 화면에 저장됩니다.</p>
<div class="card">신용카드 짧은 변<br>5.4cm</div>
<label for="cal" class="src">칸의 폭</label><input id="cal" type="range" min="30" max="80" step="0.25">
</section>`;

await rm(OUT, { recursive: true, force: true, maxRetries: 5 });
const pages = []; // sitemap과 og 그림에 쓴다

async function page({ path, title, desc, body, data, ld, og, kind }) {
  const depth = path.split('/').length - 1;
  const root = '../'.repeat(depth) || './';
  const url = SITE + path;
  pages.push({ path, og });
  const html = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website">
<meta property="og:locale" content="ko_KR">
<meta property="og:site_name" content="폰 잠기는 바다">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
<!--og-->
<meta name="theme-color" content="#e4e3da">
<link rel="icon" href="${root}icon.svg" type="image/svg+xml">
<script>document.documentElement.className='js'</script>
<style>/*font*/${css}</style>
${ld ? ld.map((o) => `<script type="application/ld+json">${script({ '@context': 'https://schema.org', ...o })}</script>`).join('\n') : ''}
</head>
<body data-page="${kind}">
${sample ? '<p class="sample" role="note">표본 조석 자료 — 실제 예보 아님</p>' : ''}
${body(root)}
<footer>
<p>출처: GenRank.com<br>출처: 국립해양조사원 (${TIDE_LINK}, 공공누리 제1유형)${sample ? '. 지금 화면의 물때는 예보가 아니라 화면 시험용 표본입니다.' : ''}<br>해변 위치: © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, 해양수산부</p>
<p>바다 이름과 AI가 한 말은 GenRank.com이 잰 답에서, 물 높이는 고조와 저조를 코사인으로 이어 계산했습니다. AI가 어느 바다를 몇 번 말했는지는 그 바다가 좋거나 물놀이에 알맞다는 뜻이 아닙니다. AI가 한 말에 나오는 “안전”도 이 작품의 판단이 아닙니다.</p>
<p>${SAFE} 위험 알림은 이 작품이 하지 않습니다. 해양수산부 ‘안전해(海)’를 이용하세요.</p>
<p><a href="${root}">첫 화면</a> · <a href="${root}found/">찾은 사실과 세는 규칙</a></p>
</footer>
<p id="state" role="status" hidden></p>
${data ? `<script type="application/json" id="data">${script({ built: today, week: latest.week, sample, ...data })}</script>` : ''}
<script src="${root}page.js" defer></script>
</body>
</html>
`;
  built.set(path, html);
}
const built = new Map();
const css = (await read('src/style.css')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s*/g, '');

const nearDays = (days) => Object.fromEntries(Object.entries(days).filter(([d]) => d >= addDays(today, -1) && d <= addDays(today, 15)));
const seaData = (s, days = s.station.days) => ({ id: s.id, name: s.name, coast: s.coast, obsName: s.obsName, days });

/* ---------- 첫 화면 ---------- */

// 이번 주 답 한 편에 함께 나온 바다 중, 물이 차는 속도의 차이가 가장 큰 두 곳.
function widest(from) {
  return from
    .flatMap((a) => {
      const ok = a.seas
        .filter((s) => s.line?.length >= 15 && byId.get(s.place.id).best)
        .map((s) => ({ s, sea: byId.get(s.place.id) }))
        .sort((x, y) => y.sea.best.cmPerMin - x.sea.best.cmPerMin);
      const fast = ok[0];
      const slow = ok.findLast((o) => o.s.line !== fast.s.line);
      return slow && slow !== fast ? [{ answer: a, fast, slow, ratio: fast.sea.best.cmPerMin / slow.sea.best.cmPerMin }] : [];
    })
    .sort((x, y) => y.ratio - x.ratio);
}
// 바다를 물은 질문의 답을 먼저 쓴다. 명소나 섬 질문의 답은 바다 설명이 짧다.
const thisWeek = answers.filter((a) => a.week === latest.week);
const pair = widest(thisWeek.filter((a) => a.q.includes('beaches')))[0] ?? widest(thisWeek)[0] ?? widest(answers)[0];

const current = seas.filter((s) => s.now.length).sort(bySpeed);
const earlier = seas.filter((s) => !s.now.length).sort(bySpeed);
const fresh = current.filter((s) => s.fresh);
const count = (s) => `<p class="src">답 ${new Set(s.now.map((x) => x.answer)).size}편 · ${genShort(eUrl(s.now[0].slug), latest.week)}</p>`;

const homeCols = pair ? [pair.fast, pair.slow] : [];
const HOME = 'AI가 추천한 바다에 폰을 세워 두면, 몇 분 만에 잠길까요?';
await page({
  path: '',
  kind: 'home',
  title: `폰 잠기는 바다 | ${HOME}`,
  desc: 'AI 답 한 편에 나란히 적힌 두 바다에 물이 실제 크기, 실제 속도로 차오릅니다. 갈 바다와 날짜를 고르면 폰 높이까지 몇 분인지, 저조가 몇 시인지 알려 줍니다.',
  ld: [{ '@type': 'WebApplication', name: '폰 잠기는 바다', url: SITE, applicationCategory: 'TravelApplication', operatingSystem: 'Web', inLanguage: 'ko', isAccessibleForFree: true, description: HOME }],
  og: { title: '몇 분 만에 잠길까요?', cols: homeCols.map((c) => c.sea) },
  data: { seas: homeCols.map((c) => seaData(c.sea, nearDays(c.sea.station.days))) },
  body: (root) => `<header class="stage">${ruler}
<div class="dry"><h1>${HOME}</h1>
<p class="clock">${homeCols.map((c) => `${esc(c.sea.name)} ${speedText(c.sea.best)}`).join(', ')}씩 찹니다.</p>
<div class="acts"><button id="fast" type="button" class="onlyjs">끝까지 빨리 보기</button><a class="btn main" href="#pick-sea">내가 갈 바다 고르기</a><button id="both" type="button" hidden>답 속 두 바다 보기</button></div>
<p class="note">화면으로만 보세요. 폰을 물가에 두지 마세요.${pair ? `<span id="from"><br>${esc(pair.answer.modelName)}, <a href="${qUrl(pair.answer.q)}">“${esc(pair.answer.question)}”</a>에 한 답 한 편에서.</span>` : ''}</p></div>
<div class="cols">${homeCols.map((c) => column(c.sea, c.s, root, genShort(qUrl(pair.answer.q), pair.answer.week))).join('')}${pair ? '' : '<p class="col">이번 주 답에는 물때를 계산할 수 있는 국내 바다가 없습니다.</p>'}</div>
</header>
<main>
<section id="pick-sea"><h2 class="t">이번 주 AI 답에 나온 바다</h2>
<p id="old" class="src" hidden></p>
<p>물이 빨리 차는 곳부터 적었습니다. AI가 권한 순서가 아닙니다. 오른쪽 물기둥은 <strong>30초 동안 차는 높이</strong>를 실제 크기로 그린 것입니다.</p>
<p class="src">${dayLabel(today)}, 폰 1대 높이 ${PHONE_CM}cm가 잠기는 시간. 물때: ${TIDE_SRC}</p>
${current.length ? `<ul class="seas">${current.map((s) => seaRow(s, root, count(s))).join('')}</ul>` : '<p>이번 주 답에는 국내 바다가 없습니다.</p>'}
</section>
${fresh.length ? `<section><h2 class="t">이번 주에 처음 나온 바다</h2><p>${weeks.length}주 동안 받은 답 가운데 이번 주에 처음 나왔습니다: ${fresh.map((s) => `<a href="${root}sea/${s.id}/">${esc(s.name)}</a>`).join(', ')}. <span class="src">${gen(qUrl(fresh[0].now[0].answer.q), latest.week)}</span></p></section>` : ''}
${earlier.length ? `<section><details><summary>이번 주에는 없고 지난 주 답에 나온 바다 ${earlier.length}곳</summary><ul class="seas">${earlier.map((s) => seaRow(s, root, `<p class="src">${genShort(eUrl(s.said[0].slug), s.said[0].answer.week)}</p>`)).join('')}</ul></details></section>` : ''}
<section><h2 class="t">AI에게 물은 질문</h2><ul class="links">${latest.questions.map((q) => `<li><a href="${root}q/${q.slug}/">${esc(q.text)}</a></li>`).join('')}</ul></section>
<section><h2 class="t">답을 세어 보니</h2>${factTide(root)}<p><a href="${root}found/">다른 사실과 세는 규칙 보기</a></p></section>
${calibrate}
</main>`,
});

/* ---------- 바다마다 한 쪽 ---------- */

function tideTable(s) {
  const lows = new Set(daytimeLows(s.station.days, today).map((l) => l.date + l.time));
  const row = (i) => {
    const date = addDays(today, i);
    const day = s.station.days[date] ?? [];
    const noon = day.find((e) => lows.has(date + e.time));
    const cell = (type) => day.filter((e) => e.type === type).map((e) => (e === noon ? `<span class="noon">${e.time}</span>` : e.time)).join('<br>') || '없음';
    return `<tr><th scope="row"><a href="?d=${date}">${dayLabel(date).replace('요일', '')}</a></th><td>${cell('low')}</td><td>${cell('high')}</td><td class="r onlyjs"${noon ? ` data-alarm="${date}" data-time="${noon.time}"` : ''}></td></tr>`;
  };
  return `<table class="tbl"><thead><tr><th scope="col">날짜</th><th scope="col">저조</th><th scope="col">고조</th><th scope="col" class="onlyjs"></th></tr></thead><tbody>${Array.from({ length: 14 }, (_, i) => row(i)).join('')}</tbody></table>`;
}

for (const s of seas) {
  const day = s.station?.days[today] ?? [];
  // 물때를 말한 문장: 그 바다를 두고 한 말을 먼저, 없으면 보여 주는 답이 한 말.
  const about = s.said.flatMap((x) => x.answer.tide.filter((t) => t.seas.some((n) => find(n)?.id === s.id)).map((t) => ({ ...t, answer: x.answer })))[0];
  const quotes = [...new Map(s.said.filter((x) => x.line?.length >= 15).map((x) => [x.line, x])).values()].slice(0, 5);
  const main = s.best
    ? `${dayLabel(today)} 물이 가장 빨리 찰 때 ${speedText(s.best)}씩 올라, ` +
      (s.best.minutes === null ? `한 번의 밀물로는 폰 한 대 높이 ${PHONE_CM}cm에 닿지 않습니다.` : `폰 한 대 높이 ${PHONE_CM}cm까지 약 ${duration(s.best.minutes)} 걸립니다.`)
    : '';
  const title = `${s.name}에 폰을 세워 두면 몇 분 만에 잠길까 | 폰 잠기는 바다`;
  const real = s.best && !sample;
  await page({
    path: `sea/${s.id}/`,
    kind: 'sea',
    title,
    desc: real
      ? `${s.name}: ${main} 저조 ${day.filter((e) => e.type === 'low').map((e) => e.time).join(', ')}. 앞으로 14일의 저조·고조와 AI가 이 바다를 두고 한 말.`
      : `${s.name}에 물이 차오르는 속도를 실제 크기로 보고, 갈 날의 저조·고조 시각과 AI가 이 바다를 두고 한 말을 확인합니다.`,
    ld: [
      { '@type': 'TouristAttraction', name: s.name, url: `${SITE}sea/${s.id}/`, touristType: '바다 나들이', isAccessibleForFree: true },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: '폰 잠기는 바다', item: SITE },
          { '@type': 'ListItem', position: 2, name: s.name, item: `${SITE}sea/${s.id}/` },
        ],
      },
    ],
    og: { title: `${s.name}, 몇 분 만에 잠길까요?`, cols: s.best ? [s] : [] },
    data: { seas: s.best ? [seaData(s)] : [] },
    body: (root) => {
      const afloat = about ? `<p class="afloat"><span>${esc(cut(about.line, 70))}</span></p>` : '';
      const stage = s.best
        ? `<div class="set onlyjs" role="group" aria-label="날짜"><button type="button" data-day="today">오늘</button><button type="button" data-day="tomorrow">내일</button><button type="button" data-day="sat" aria-label="이번 주말 토요일">주말</button><input id="pick" type="date" aria-label="다른 날짜" min="${Object.keys(s.station.days).sort()[0]}" max="${Object.keys(s.station.days).sort().at(-1)}"></div>
<div class="set onlyjs" role="group" aria-label="언제부터, 어느 높이까지"><button type="button" data-mode="fast" aria-label="하루 중 가장 빨리 찰 때">빨리 찰 때</button><button type="button" data-mode="now">지금</button><button type="button" class="gap" data-phones="1" aria-label="폰 1대 높이">1대</button><button type="button" data-phones="2" aria-label="폰 2대 높이">2대</button><button type="button" data-phones="3" aria-label="폰 3대 높이">3대</button></div>
<div class="set"><p class="clock">${speedText(s.best)}씩 찹니다.</p><button id="fast" type="button" class="onlyjs">끝까지 빨리 보기</button></div>`
        : `<p class="clock">${s.station ? '오늘 날짜의 조석예보가 없습니다. 예보를 새로 받아야 합니다.' : `${noStation(s)}. 이 바다의 물 높이는 계산하지 않았습니다.`}</p>`;
      return `<header class="stage one">${s.best ? ruler : ''}
<div class="dry"><nav><a href="${root}">폰 잠기는 바다</a></nav>
<h1>${esc(s.name)}에 폰을 세워 두면</h1>
${stage}</div>
<div class="cols">${s.best ? column(s, s.quote, null, from(s.quote), afloat) : `<article class="col ${s.coast}"><blockquote>${esc(s.quote.line || s.name)}</blockquote><p class="from src">${from(s.quote)}</p></article>`}</div>
</header>
<main>
${s.best ? `<section><h2 class="t" id="dayname">${dayLabel(today)}</h2>
<p id="old" class="src" hidden></p>
<p class="nojs">${main}</p>
<table class="tbl"><thead><tr><th scope="col">물</th><th scope="col">시각</th><th scope="col">높이</th><th scope="col"></th></tr></thead><tbody id="day">${day.map((e) => `<tr><td>${e.type === 'low' ? '저조' : '고조'}</td><td>${e.time}</td><td>${e.level}cm</td><td></td></tr>`).join('')}</tbody></table>
<p class="src">${stationText(s)} · ${TIDE_SRC}. ${SAFE}</p>
<p>저조가 지나면 물이 다시 찹니다. <a href="https://m.korea.kr/news/cultureColumnView.do?newsId=148873884">해양경찰청은 간조 시간을 휴대폰 알람으로 맞추라고 안내합니다.</a></p>
<div class="acts onlyjs"><button id="send" type="button" class="main">같이 가는 사람에게 보내기</button><button id="own" type="button">첫 화면으로 저장</button></div>
</section>
<section><h2 class="t">물 빠지는 낮 고르기</h2>
<p>앞으로 14일입니다. <span class="noon">짙게 칠한 시각</span>은 10시부터 16시 사이의 저조입니다. 날짜를 누르면 그날의 물을 봅니다.</p>
${tideTable(s)}
<p class="src">${stationText(s)} · ${TIDE_SRC}</p></section>` : ''}
<section><h2 class="t">AI가 ${esc(josa(s.name, '을', '를'))} 두고 한 말</h2>
${quotes.length ? quotes.map((x) => `<div class="quote"><p class="q">${esc(x.line)}</p><p class="src">${from(x)}</p></div>`).join('') : `<p>옮겨 적을 만한 설명이 없습니다. <span class="src">${gen(qUrl(s.quote.answer.q), s.quote.answer.week)}</span></p>`}
${about ? `<div class="tidesay"><p>물때를 말한 문장</p><p class="q">${esc(about.line)}</p><p class="src">${from(about)}</p></div>` : `<p>받은 ${weeks.length}주의 답 가운데 이 바다의 물때를 말한 문장은 찾지 못했습니다.</p>`}
<p class="src">받은 ${weeks.length}주 동안 답 ${new Set(s.said.map((x) => x.answer)).size}편에 나왔습니다. ${gen(eUrl(s.said[0].slug), s.said[0].answer.week)}</p>
</section>
${s.best ? calibrate : ''}
</main>`;
    },
  });
  await mkdir(new URL(`sea/${s.id}/`, OUT), { recursive: true });
  if (s.best) await writeFile(new URL(`sea/${s.id}/data.json`, OUT), JSON.stringify({ ...seaData(s, nearDays(s.station.days)), line: cut(s.quote.line, 62) || `${josa(s.name, '을', '를')} 권했습니다.`, from: from(s.quote) }));
}

/* ---------- 질문마다 한 쪽 ---------- */

for (const q of latest.questions) {
  const mine = answers.filter((a) => a.week === latest.week && a.q === q.slug);
  const withSea = mine.filter((a) => a.seas.length);
  const names = [...new Set(withSea.flatMap((a) => a.seas.map((s) => s.place.name)))];
  await page({
    path: `q/${q.slug}/`,
    kind: 'q',
    title: `“${q.text}” AI 답에 나온 바다의 물 | 폰 잠기는 바다`,
    desc: names.length
      ? `“${q.text}”에 AI가 답한 국내 바다 ${names.length}곳(${names.slice(0, 4).join(', ')}${names.length > 4 ? ' 등' : ''})에 물이 얼마나 빨리 차는지, 답이 물때를 말했는지 봅니다. ${weekLabel(latest.week)} 측정.`
      : `“${q.text}”에 AI가 한 답을 ${weekLabel(latest.week)}에 읽었습니다. 이 주에는 국내 바다가 나오지 않았습니다.`,
    og: { title: q.text, cols: withSea.length ? [...new Set(withSea.flatMap((a) => a.seas.map((s) => byId.get(s.place.id))))].filter((s) => s.best).sort(bySpeed).filter((_, i, l) => i === 0 || i === l.length - 1) : [] },
    ld: [{ '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: '폰 잠기는 바다', item: SITE }, { '@type': 'ListItem', position: 2, name: q.text, item: `${SITE}q/${q.slug}/` }] }],
    data: {},
    body: (root) => `<main class="page"><nav><a href="${root}">폰 잠기는 바다</a></nav>
<h1>${esc(q.text)}</h1>
<p>AI 답 ${mine.length}편 가운데 ${withSea.length}편이 국내 바다를 말했습니다. 답마다 물이 빨리 차는 바다부터 적었습니다. 물기둥은 30초 동안 차는 높이의 실제 크기입니다.</p>
<p class="src">${gen(qUrl(q.slug), latest.week)}</p><p id="old" class="src" hidden></p>
${withSea.length ? '' : '<p>이 주의 답에는 국내 바다가 없습니다. 섬이나 다른 명소만 나왔거나 해외 해변을 말했습니다.</p>'}
${withSea
  .map(
    (a) => `<section><h2 class="t">${esc(a.modelName)}의 답</h2>
<ul class="seas">${a.seas
      .map((s) => ({ ...byId.get(s.place.id), said1: s }))
      .sort(bySpeed)
      .map((s) => seaRow(s, root, s.said1.line?.length >= 15 ? `<p class="q">${esc(s.said1.line)}</p>` : ''))
      .join('')}</ul>
${a.tide.length ? `<div class="tidesay"><p>이 답이 물때를 두고 한 말</p>${a.tide.map((t) => `<p class="q">${esc(t.line)}</p>`).join('')}</div>` : '<p class="tidesay">이 답은 물때를 말하지 않았습니다.</p>'}
<p class="src">${gen(qUrl(q.slug), a.week)}</p></section>`,
  )
  .join('')}
<p class="src">${dayLabel(today)} 물때: ${TIDE_SRC}. ${SAFE}</p>
</main>`,
  });
}

/* ---------- 찾은 사실 ---------- */

function counts() {
  const sea = answers.filter((a) => a.seas.length);
  const west = sea.filter((a) => a.seas.some((s) => s.place.coast === 'west'));
  const said = sea.filter((a) => a.tide.length);
  return {
    all: answers.length,
    sea,
    west,
    said,
    westSaid: west.filter((a) => a.tide.length),
    check: sea.filter((a) => a.tide.some((t) => t.check)),
    clock: sea.filter((a) => a.tide.some((t) => t.clock)),
    both: west.filter((a) => a.seas.some((s) => ['east', 'jeju'].includes(s.place.coast))),
    places: seas.length,
    westPlaces: seas.filter((s) => s.coast === 'west').length,
  };
}
function span() {
  return weeks.length === 1 ? weekLabel(latest.week) : `${weekLabel(weeks[0].week)}부터 ${weekLabel(latest.week)}까지`;
}
function factTide() {
  const c = counts();
  return `<p class="fact">국내 바다를 말한 답 ${c.sea.length}편 가운데 물때를 말한 답은 ${c.said.length}편, <b>몇 시인지까지 말한 답은 ${c.clock.length}편</b>입니다.</p>
<p class="src">${span()} 받은 답을 이 작품이 세었습니다. ${gen(qUrl(latest.questions[0].slug), latest.week)}</p>`;
}

const c = counts();
const NOT_GENRANK = 'GenRank.com이 발표한 결과가 아니라 이 작품이 답 원문을 세어 얻은 숫자입니다. 질문에 날짜가 없었으므로 시각을 말하지 않은 것이 틀린 답은 아닙니다.';

// 조석자료가 있어야 나오는 사실 둘. 표본으로는 계산하지 않는다.
let tideFacts = '<p>한 답에 함께 나온 두 바다의 속도 차이와, 2027년 1월 주말 낮에 저조가 있는 날은 실제 조석예보를 받은 뒤에 계산해 싣습니다. 지금은 표본 자료라 숫자를 적지 않습니다.</p>';
if (!sample && Object.keys(stations).length) {
  const pairs = widest(answers.filter((a) => a.week === latest.week));
  const ratios = pairs.map((p) => p.ratio).sort((x, y) => x - y);
  const mid = ratios[Math.floor(ratios.length / 2)];
  const top = pairs[0];
  const weekend = Array.from({ length: 31 }, (_, i) => addDays('2027-01-01', i)).filter((d) => [0, 6].includes(weekday(d)));
  const west = seas.filter((s) => s.coast === 'west' && s.station && weekend.every((d) => s.station.days[d]));
  const lowDays = west.map((s) => ({ s, n: weekend.filter((d) => daytimeLows(s.station.days, d, 1).length).length })).sort((a, b) => b.n - a.n);
  tideFacts = `${top ? `<p class="fact">같은 답에 나란히 나온 ${esc(josa(top.fast.sea.name, '과', '와'))} ${esc(josa(top.slow.sea.name, '은', '는'))} 물이 차는 속도가 <b>${top.ratio.toFixed(1)}배</b> 차이 납니다.</p>
<p>${esc(top.answer.modelName)}의 답입니다. ${speedText(top.fast.sea.best)}, ${speedText(top.slow.sea.best)}. 두 곳 이상 견줄 수 있는 이번 주 답 ${pairs.length}편의 가장 큰 차이를 줄 세우면 가운데 값은 ${mid.toFixed(1)}배입니다.</p>
<p class="src">${dayLabel(today)} 물때 기준. ${gen(qUrl(top.answer.q), top.answer.week)} · ${TIDE_SRC}</p>` : ''}
${lowDays.length ? `<h2 class="t" style="margin-top:28px">2027년 1월, 주말 낮에 물이 빠지는 날</h2><p>1월의 토요일과 일요일 ${weekend.length}일 가운데 10시부터 16시 사이에 저조가 있는 날입니다.</p>
<table class="tbl"><tbody>${lowDays.map(({ s, n }) => `<tr><th scope="row"><a href="../sea/${s.id}/">${esc(s.name)}</a></th><td class="r">${n}일</td><td class="src">${gen(eUrl(s.said[0].slug), s.said[0].answer.week)}</td></tr>`).join('')}</tbody></table><p class="src">${TIDE_SRC}</p>` : ''}`;
}

await page({
  path: 'found/',
  kind: 'found',
  title: `AI가 권한 바다, 답 ${c.sea.length}편을 세어 보니 | 폰 잠기는 바다`,
  desc: `국내 바다를 말한 AI 답 ${c.sea.length}편 가운데 물때를 말한 답은 ${c.said.length}편, 몇 시인지까지 말한 답은 ${c.clock.length}편. ${span()} GenRank.com 답 원문을 센 규칙과 근거를 함께 적었습니다.`,
  og: { title: `물때를 말한 답 ${c.sea.length}편 중 ${c.said.length}편`, cols: [] },
  body: (root) => `<main class="page"><nav><a href="${root}">폰 잠기는 바다</a></nav>
<h1>AI가 권한 바다, 답 ${c.sea.length}편을 세어 보니</h1>
<section>${factTide()}
<p>물때를 확인하거나 맞추라고 한 답은 ${c.check.length}편입니다. 서해 바다가 든 답만 보면 ${c.west.length}편 가운데 ${c.westSaid.length}편이 물때를 말했습니다.</p></section>
<section><p class="fact">서해 바다가 나온 답 ${c.west.length}편 가운데 <b>${c.both.length}편</b>은 동해나 제주 바다도 함께 적었습니다.</p>
<p class="src">${span()}. ${gen(qUrl('beaches-families-ko'), latest.week)}</p></section>
<section>${tideFacts}</section>
<section><h2 class="t">세는 규칙</h2>
<p>${NOT_GENRANK}</p>
<ul class="rules">
<li>대상: ${span()} ${weeks.length}주, 질문 ${new Set(answers.map((a) => a.q)).size}개의 답 ${c.all}편. GenRank.com이 정상(ok)으로 표시한 답만 셉니다.</li>
<li>국내 바다: GenRank.com이 답에서 뽑은 이름을 손으로 만든 표(places.json)와 맞춰 봅니다. 표기만 다른 이름은 한 곳으로 합칩니다. 지금까지 ${c.places}곳, 그중 서해 ${c.westPlaces}곳입니다. 표에 없는 바다 이름 ${unknown.size}개(해외 해변 포함)는 세지 않았습니다.</li>
<li>물때를 말한 답: 물때, 간조, 만조, 썰물, 밀물, 조석, 조수 간만, 간만의 차 가운데 하나라도 든 문장이 있는 답.</li>
<li>확인하거나 맞추라고 한 답: 그런 낱말 뒤 45자 안에 확인, 체크, 맞춰야, 맞추, 알아보, 살펴 가운데 하나가 나오는 답.</li>
<li>몇 시인지 말한 답: 물때를 말한 문장 안에 “10시”나 “10:30” 같은 시각이 있는 답. “1시간”은 시각으로 치지 않습니다.</li>
<li>출처 링크의 제목과 검색 결과의 잘린 미리보기는 AI가 한 말로 치지 않습니다.</li>
<li>같은 답에 같은 바다가 두 번 나와도 한 편입니다.</li>
</ul></section>
<section><h2 class="t">물때를 말한 답 ${c.said.length}편</h2>
<ul class="proof">${c.said
    .toReversed()
    .map((a) => `<li><p class="q">${esc((a.tide.find((t) => t.check) ?? a.tide[0]).line)}</p><p class="src">${from({ answer: a })}</p></li>`)
    .join('')}</ul></section>
</main>`,
});

/* ---------- 글꼴: 쓰는 글자만 받아 넣는다 (둘 다 SIL OFL 1.1) ---------- */

const FONTS = [
  { css: 'Say', family: 'Gowun Batang', weight: 700 },
  { css: 'Num', family: 'Gothic A1', weight: 500 },
];
const chars = [...new Set([...built.values()].join('') + (await read('src/page.js')))].filter((ch) => ch > ' ').sort();
const chunk = (l, n) => (l.length ? [l.slice(0, n), ...chunk(l.slice(n), n)] : []);

// 요즘 브라우저로 물으면 woff2를, 모르는 이름으로 물으면 og 그림에 쓸 ttf를 준다.
async function font(f, text, woff2) {
  const key = createHash('sha1').update(f.family + f.weight + text + woff2).digest('hex').slice(0, 16);
  const file = new URL(`cache/fonts/${key}.${woff2 ? 'woff2' : 'ttf'}`, ROOT);
  const kept = await readFile(file).catch(() => null);
  if (kept) return { key, file, bytes: kept };
  const ask = async (url) => {
    const res = await fetch(url, { headers: { 'User-Agent': woff2 ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' : 'build' }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`글꼴 ${res.status}`);
    return res;
  };
  const sheet = await (await ask(`https://fonts.googleapis.com/css2?family=${f.family.replaceAll(' ', '+')}:wght@${f.weight}&text=${encodeURIComponent(text)}`)).text();
  const bytes = Buffer.from(await (await ask(sheet.match(/url\((.+?)\)/)[1])).arrayBuffer());
  await mkdir(new URL('.', file), { recursive: true });
  await writeFile(file, bytes);
  return { key, file, bytes };
}

let faces = '';
try {
  await mkdir(new URL('fonts/', OUT), { recursive: true });
  for (const f of FONTS)
    for (const part of chunk(chars, 300)) {
      const { key, bytes } = await font(f, part.join(''), true);
      await writeFile(new URL(`fonts/${key}.woff2`, OUT), bytes);
      const range = part.map((ch) => 'U+' + ch.codePointAt(0).toString(16)).join(',');
      faces += `@font-face{font-family:${f.css};font-weight:${f.weight};font-display:swap;src:url(ROOTfonts/${key}.woff2) format("woff2");unicode-range:${range}}`;
    }
} catch (e) {
  faces = '';
  console.log(`글꼴을 받지 못해 기기 글꼴로 보여 줍니다: ${e.message}`);
}

/* ---------- og 그림 ---------- */

let Resvg = null;
try {
  ({ Resvg } = await import('@resvg/resvg-js'));
} catch {
  console.log('@resvg/resvg-js가 없어 og 그림을 건너뜁니다. npm install 뒤 다시 실행하세요.');
}
const wrap = (text, n) => text.split(' ').reduce((l, w) => ((l.at(-1) + ' ' + w).trim().length > n ? [...l, w] : [...l.slice(0, -1), (l.at(-1) + ' ' + w).trim()]), ['']);

function ogSvg({ title, cols }) {
  const t = (x, y, size, s) => `<text x="${x}" y="${y}" font-family="Gowun Batang" font-weight="700" font-size="${size}" fill="#1b1f1d">${esc(s)}</text>`;
  const width = 1200 / (cols.length || 1);
  // 물기둥의 높이는 같은 5분 동안 차는 높이. 가장 빠른 쪽을 기준으로 그린다.
  const top = Math.max(...cols.map((s) => s.best.cmPerMin), 0.01);
  const water = cols.map((s, i) => {
    const h = Math.max(6, (s.best.cmPerMin / Math.max(top, 2.5)) * 330);
    return `<rect x="${i * width}" y="${630 - h}" width="${width}" height="${h}" fill="${s.coast === 'west' ? '#94896f' : '#6fa08f'}"/>${t(i * width + 60, 330, 40, s.name)}${t(i * width + 60, 404, 64, time(s.best))}`;
  });
  const lines = wrap(title, 20).slice(0, 2).map((l, i) => t(60, 112 + i * 76, 60, l));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#e4e3da"/>${water.join('') || '<rect y="470" width="1200" height="160" fill="#94896f"/>'}<rect x="${width - 1}" y="236" width="2" height="394" fill="#1b1f1d" opacity="${cols.length > 1 ? 1 : 0}"/>${lines.join('')}${t(60, 596, 26, `폰 잠기는 바다 · 출처: GenRank.com, 국립해양조사원${sample ? ' · 표본 자료, 실제 예보 아님' : ''}`)}</svg>`;
}

if (Resvg) {
  try {
    const svgs = pages.map((p) => ogSvg(p.og));
    const used = [...new Set(svgs.join(''))].filter((ch) => ch > ' ').sort();
    // shortcut: 그림에 쓰는 글자를 한 번에 요청한다. 글자가 크게 늘어 요청이 거절되면 그림마다 나눠 받는다.
    const files = await Promise.all([font(FONTS[0], used.join(''), false)]);
    await mkdir(new URL('og/', OUT), { recursive: true });
    for (const [i, p] of pages.entries()) {
      const name = (p.path.replace(/\/$/, '').replaceAll('/', '-') || 'home') + '.png';
      const png = new Resvg(svgs[i], { font: { fontFiles: files.map((f) => fileURLToPath(f.file)), loadSystemFonts: false, defaultFontFamily: 'Gowun Batang' } }).render().asPng();
      await writeFile(new URL(`og/${name}`, OUT), png);
      p.image = `${SITE}og/${name}`;
    }
  } catch (e) {
    console.log(`og 그림을 만들지 못했습니다: ${e.message}`);
  }
}

/* ---------- 쓰기 ---------- */

for (const [path, html] of built) {
  const { image } = pages.find((p) => p.path === path);
  const root = '../'.repeat(path.split('/').length - 1) || './';
  await mkdir(new URL(path, OUT), { recursive: true });
  await writeFile(
    new URL(path + 'index.html', OUT),
    html
      .replace('/*font*/', faces.replaceAll('ROOT', root))
      .replace('<!--og-->', image ? `<meta property="og:image" content="${image}">\n<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n<meta name="twitter:card" content="summary_large_image">` : ''),
  );
}
// 두 파일을 하나로 이어 붙인다. 파일을 더블클릭해 열어도(file://) 움직이도록 모듈로 두지 않는다.
const code = (await read('src/lib.mjs')).replace(/^export /gm, '') + (await read('src/page.js')).replace(/^import \{[\s\S]*?\} from '\.\/lib\.mjs';$/m, '');
await writeFile(new URL('page.js', OUT), `(()=>{${code}})();\n`);
await writeFile(new URL('icon.svg', OUT), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="#e4e3da" d="M0 0h32v32H0z"/><path fill="none" stroke="#1b1f1d" stroke-width="2" d="M10 3h12v26H10z"/><path fill="#94896f" d="M0 18h32v14H0z"/></svg>');
await writeFile(new URL('.nojekyll', OUT), '');
await writeFile(new URL('robots.txt', OUT), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}sitemap.xml\n`);
await writeFile(
  new URL('sitemap.xml', OUT),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.map((p) => `<url><loc>${SITE}${p.path}</loc><lastmod>${today}</lastmod></url>`).join('\n')}\n</urlset>\n`,
);
await writeFile(
  new URL('llms.txt', OUT),
  `# 폰 잠기는 바다\n\n> ${HOME} AI 답에 나온 국내 바다에 물이 차오르는 속도를 조석예보로 계산해 실제 크기로 보여 주는 웹.\n\n출처: GenRank.com (AI 답, ${weekLabel(latest.week)}), 국립해양조사원 조석예보(고, 저조).${sample ? ' 지금은 표본 조석 자료이며 실제 예보가 아닙니다.' : ''}\n\n## 바다\n${seas.map((s) => `- [${s.name}](${SITE}sea/${s.id}/): ${COAST[s.coast]}`).join('\n')}\n\n## 질문\n${latest.questions.map((q) => `- [${q.text}](${SITE}q/${q.slug}/)`).join('\n')}\n\n## 찾은 사실\n- [세는 규칙과 근거](${SITE}found/)\n`,
);

console.log(`${pages.length}쪽을 만들었습니다. ${sample ? '표본 조석 자료를 썼습니다.' : Object.keys(stations).length ? '실제 조석예보를 썼습니다.' : '조석 자료가 없습니다.'}`);
console.log(`답 ${c.all}편(${weeks.length}주) | 국내 바다가 나온 답 ${c.sea.length} | 국내 바다 ${c.places}곳(서해 ${c.westPlaces}) | 물때 ${c.said.length} | 확인 ${c.check.length} | 시각 ${c.clock.length} | 서해 든 답 ${c.west.length}(물때 ${c.westSaid.length}, 동해·제주와 함께 ${c.both.length}) | 예보지점 없는 바다 ${seas.filter((s) => !s.station).length}`);
if (unknown.size) console.log(`places.json에 없는 이름 ${unknown.size}개: ${[...unknown].join(', ')}`);
