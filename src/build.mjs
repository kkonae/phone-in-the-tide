// data/와 places.json으로 정적 사이트를 site/에 만든다.
// SITE_URL: 배포 주소(끝에 /). canonical, sitemap, og 그림 주소에 쓴다.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  PHONE_CM, addDays, dayLabel, daytimeLows, duration, fastest, kstDate, kstTime, looksLikeSea, nameTable, nearDays, tideEvents, weekLabel, weekday,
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
    names: a.seas.map((s) => ({ ...s, place: find(s.name) })).filter((s) => s.place), // 합치기 전의 이름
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

const BIG = 62; // 큰 글씨로 먼저 고르는 인용의 길이. 자르지 않고 짧은 문장을 고른다.
const seas = places
  .map((p) => {
    const said = answers
      .flatMap((a) => a.seas.filter((s) => s.place.id === p.id).map((s) => ({ ...s, answer: a })))
      .reverse();
    const now = said.filter((s) => s.answer.week === latest.week);
    // 여러 바다를 한꺼번에 묶어 말한 문장보다 그 바다만 말한 문장을 먼저 쓴다.
    const own = (s) => s.line && s.answer.seas.filter((o) => o.line === s.line).length === 1;
    const pick = (from) => from.find((s) => own(s) && s.line.length <= BIG) ?? from.find(own) ?? from.find((s) => s.line);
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
// 데이터 바로 옆에 "출처: GenRank.com"과 측정 주를 같이 적는다
const genShort = (url, week) => `출처: <a href="${url}">GenRank.com, <span style="white-space:nowrap">${weekLabel(week)}</span></a>`;
const time = (best) => (!best ? '예보 없음' : best.minutes === null ? '안 잠김' : duration(best.minutes));
const speedText = (best) => (best.cmPerMin >= 0.95 ? `1분에 ${best.cmPerMin.toFixed(1)}cm` : `10분에 ${(best.cmPerMin * 10).toFixed(1)}cm`);
const TIDE_URL = 'https://www.data.go.kr/data/15156018/openapi.do';
const TIDE_LINK = `<a href="${TIDE_URL}">국립해양조사원 조석예보(고, 저조)</a>`;
const TIDE_SRC = sample ? `시험용 물때(${TIDE_LINK} 받기 전)` : TIDE_LINK;
const noStation = (s) => (s.obsCode ? '예보 아직 못 받음' : '가까운 예보 없음');
const stationText = (s) =>
  s.station ? `${esc(s.obsName)} 예보 기준${s.distanceKm == null ? ' (가까운 곳으로 짐작)' : s.distanceKm < 1 ? ' (1km 안)' : ` (약 ${Math.round(s.distanceKm)}km 거리)`}` : noStation(s);
const SAFE = '예보로 계산한 높이라 바람과 기압에 따라 달라져요. 갯벌 깊이나 갯골은 여기서 알 수 없어요. 물에 들어갈지 말지를 이 숫자로 정하지 마시고, 현장 안내와 출입 통제를 먼저 따르세요.';

const from = (s) => `${esc(s.answer.modelName)}의 답 · <a href="${qUrl(s.answer.q)}">“${esc(s.answer.question)}”</a><br>${gen(qUrl(s.answer.q), s.answer.week)}`;

// AI가 한 말에는 따옴표를 붙여 화면의 말과 구분한다.
const say = (line) => `<p class="q">“${esc(line)}”</p>`;
const NO_QUOTE = '이름은 나왔는데, 옮길 만한 설명은 없었어요.';
const bigQuote = (line) => (line ? `<blockquote>“${esc(line)}”</blockquote>` : `<p class="src">${NO_QUOTE}</p>`);

const ruler = `<ol class="ruler" aria-hidden="true">${Array.from({ length: 46 }, (_, i) => `<li style="--n:${i + 1}" data-n="${i + 1}"></li>`).join('')}</ol>`;

const subText = (s) =>
  !s.best
    ? '그날 물때 예보를 아직 못 받았어요.'
    : s.best.minutes === null
      ? `이번 밀물은 ${Math.round(s.best.range)}cm라, 폰 1대(${PHONE_CM}cm)가 다 잠기진 않아요.`
      : `${dayLabel(today)} 가장 빨리 차는 ${kstTime(s.best.start)}부터 폰 1대(${PHONE_CM}cm)가 잠길 때까지`;

// 자바스크립트가 없으면 물은 10초 동안 차는 높이에 멈춰 있다.
const column = (s, quote, root, source, afloat = '') => `<article class="col ${s.coast}" style="--h:${((s.best?.cmPerMin ?? 0) / 6).toFixed(2)}">
<div class="txt">${root === null ? '' : `<h2><a href="${root}sea/${s.id}/">${esc(s.name)}</a></h2>\n`}<p class="big">${time(s.best)}</p>
<p class="sub">${subText(s)}</p>
<div class="next onlyjs"></div>
<p class="from src">${source}</p>
<div class="said">${bigQuote(quote.line)}</div></div>
${afloat}<div class="water"></div><p class="level" aria-hidden="true">${((s.best?.cmPerMin ?? 0) / 6).toFixed(1)}cm</p>
<div class="mark" aria-hidden="true">폰 1대 ${PHONE_CM}cm</div>
</article>`;

const seaRow = (s, root, extra = '') => `<li class="${s.coast}" style="--half:${((s.best?.cmPerMin ?? 0) / 2).toFixed(3)}"><div class="who">
<p class="top"><a href="${root}sea/${s.id}/">${esc(s.name)}</a><span${s.station ? '' : ' class="src"'}>${s.station ? time(s.best) : noStation(s)}</span></p>
${extra}</div><div class="bar" aria-hidden="true"></div></li>`;

const bySpeed = (a, b) => (b.best?.cmPerMin ?? -1) - (a.best?.cmPerMin ?? -1) || a.name.localeCompare(b.name, 'ko');

const calibrate = `<section class="onlyjs cal"><h2 class="t">실제 크기 맞추기</h2>
<p>화면의 1cm는 폰마다 조금씩 달라요. 신용카드를 세로로 세워 아래 칸에 대고, 폭이 똑같아질 때까지 막대를 밀어 주세요. 한 번 맞추면 다음에도 그대로예요.</p>
<div class="card">신용카드 짧은 쪽<br>5.4cm</div>
<label for="cal" class="src">칸 너비</label><input id="cal" type="range" min="30" max="80" step="0.25">
</section>`;

await rm(OUT, { recursive: true, force: true, maxRetries: 5 });
const pages = []; // sitemap과 og 그림에 쓴다

async function page({ path, title, desc, body, data, ld, og, kind }) {
  const depth = path.split('/').length - 1;
  const root = '../'.repeat(depth) || './';
  const url = SITE + path;
  pages.push({ path, og });
  const inner = body(root);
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
${sample ? '<p class="sample" role="note">시험용 물때예요. 실제 예보가 아니에요.</p>' : ''}
${inner}
<footer>
<p>출처: GenRank.com<br>출처: 국립해양조사원 (<a href="${TIDE_URL}">조석예보(고, 저조)</a>, 공공누리 제1유형)${sample ? '. 지금 보이는 물때는 시험용이에요.' : ''}<br>해변 위치: © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, 해양수산부</p>
<p>바다 이름과 AI가 한 말은 GenRank.com에서 가져왔고, 물 높이는 만조와 간조 사이를 곡선(코사인)으로 이어 계산했어요. AI 답에 자주 나온다고 더 좋거나 물놀이하기 알맞은 바다라는 뜻은 아니에요. AI가 “안전”하다고 한 말도 여기서 확인한 게 아니고요.</p>
<p>${inner.includes(SAFE) ? '' : `${SAFE} `}위험을 알려 주는 기능은 없어요. 그건 해양수산부 ‘안전해(海)’ 앱에서 보세요.</p>
<p><a href="${root}">첫 화면</a> · <a href="${root}found/">어떻게 세었나</a></p>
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

const seaData = (s, days = s.station.days) => ({ id: s.id, name: s.name, coast: s.coast, obsName: s.obsName, days });

/* ---------- 첫 화면 ---------- */

// 이번 주 답 하나에 함께 나온 바다 중, 물이 차는 속도의 차이가 가장 큰 두 곳.
function widest(from) {
  return from
    .flatMap((a) => {
      const ok = a.seas
        .filter((s) => byId.get(s.place.id).best)
        .map((s) => ({ s, sea: byId.get(s.place.id) }))
        .sort((x, y) => y.sea.best.cmPerMin - x.sea.best.cmPerMin);
      const fast = ok[0];
      const slow = ok.at(-1);
      return ok.length > 1 ? [{ answer: a, fast, slow, ratio: fast.sea.best.cmPerMin / slow.sea.best.cmPerMin }] : [];
    })
    .sort((x, y) => y.ratio - x.ratio);
}
// 바다를 물은 질문의 답을 먼저 쓴다. 명소나 섬 질문의 답은 바다 설명이 짧다.
const thisWeek = answers.filter((a) => a.week === latest.week);
// 좁은 칸에 들어갈 만한 인용이 둘 다 있는 답을 먼저 고른다.
const quotable = (p) => [p.fast, p.slow].every((o) => o.s.line && o.s.line.length <= BIG);
const pairs = [...widest(thisWeek.filter((a) => a.q.includes('beaches'))), ...widest(thisWeek)];
const pair = pairs.find(quotable) ?? pairs[0] ?? widest(answers)[0];

const current = seas.filter((s) => s.now.length).sort(bySpeed);
const earlier = seas.filter((s) => !s.now.length).sort(bySpeed);
const fresh = current.filter((s) => s.fresh);
// 한 바다로 합친 이름마다 GenRank.com 페이지가 따로 있다. 링크마다 그 이름이 나온 답의 수를 적는다.
const count = (s) => {
  const names = new Map();
  for (const { answer } of s.now)
    for (const n of answer.names) if (n.place.id === s.id) names.set(n.slug, { ...n, answers: (names.get(n.slug)?.answers ?? new Set()).add(answer) });
  const l = [...names.values()].sort((a, b) => b.answers.size - a.answers.size);
  const all = `AI 답 ${new Set(s.now.map((x) => x.answer)).size}개`;
  return `<p class="src">${all} · ${l.length === 1 ? genShort(eUrl(l[0].slug), latest.week) : `출처: GenRank.com, ${weekLabel(latest.week)}: ${l.map((n) => `<a href="${eUrl(n.slug)}">${esc(n.name)} ${n.answers.size}개</a>`).join(', ')}`}</p>`;
};

// 2027년 1월 주말 낮(10~16시)에 간조가 드는 날이 많은 서해 바다부터.
const weekend = Array.from({ length: 31 }, (_, i) => addDays('2027-01-01', i)).filter((d) => [0, 6].includes(weekday(d)));
const lowDays = (sample ? [] : seas.filter((s) => s.coast === 'west' && s.station && weekend.every((d) => s.station.days[d])))
  .map((s) => ({ s, n: weekend.filter((d) => daytimeLows(s.station.days, d, 1).length).length }))
  .sort((a, b) => b.n - a.n);
const janTop = lowDays.filter((l) => l.n === lowDays[0].n);
const homeCols = pair ? [pair.fast, pair.slow] : [];
const HOME = 'AI가 추천한 바다에 폰을 세워 두면, 몇 분 만에 잠길까요?';
await page({
  path: '',
  kind: 'home',
  title: `폰 잠기는 바다 | ${HOME}`,
  desc: 'AI가 답 하나에 같이 적은 두 바다, 물 차는 속도는 얼마나 다를까요? 갈 바다와 날짜를 고르면 폰이 몇 분 만에 잠기는지, 간조가 몇 시인지 알려 드려요.',
  ld: [{ '@type': 'WebApplication', name: '폰 잠기는 바다', url: SITE, applicationCategory: 'TravelApplication', operatingSystem: 'Web', inLanguage: 'ko', isAccessibleForFree: true, description: HOME }],
  og: { title: '폰을 세워 두면 몇 분 만에 잠길까요?', cols: homeCols.map((c) => c.sea) },
  data: { seas: homeCols.map((c) => seaData(c.sea, nearDays(c.sea.station.days, today))) },
  body: (root) => `<header class="stage">
<div class="dry"><h1>${HOME}</h1>
<p class="when">바다 갈 날 정하는 밤, 물가에 내려가기 전에 보세요.</p>
<p class="clock">${homeCols.map((c) => `${esc(c.sea.name)} ${speedText(c.sea.best)}`).join(', ')}씩 차요.</p>
<div class="acts"><button id="fast" type="button" class="onlyjs">처음부터 다시</button><a class="btn main" href="#pick-sea">갈 바다 고르기</a><button id="both" type="button" hidden>처음 두 바다 보기</button></div>
<p class="note">화면으로만 보세요. 진짜로 물가에 세워 두시면 안 돼요.${pair ? `<span id="from"><br>${esc(pair.answer.modelName)}에 <a href="${qUrl(pair.answer.q)}">“${esc(pair.answer.question)}”</a>${/[?.]$/.test(pair.answer.question) ? ' 하고' : '라고'} 물었을 때 같이 나온 두 곳이에요.</span>` : ''}</p></div>
<div class="cols">${ruler}${homeCols.map((c) => column(c.sea, c.s, root, genShort(qUrl(pair.answer.q), pair.answer.week))).join('')}${pair ? '' : '<p class="col">이번 주 답에는 물때를 계산할 만한 국내 바다가 안 나왔어요.</p>'}</div>
</header>
<main>
<section><h2 class="t">AI가 물때도 알려 줬을까요?</h2>${factTide()}${pair && !sample ? `<p>위의 두 바다는 물 차는 속도가 ${pair.ratio.toFixed(1)}배 차이 나요. ${dayLabel(today)} 물때로 계산했어요.</p>` : ''}${janTop.length ? `<p>2027년 1월 토·일요일 ${weekend.length}일 중 낮(10시~16시)에 간조가 드는 날은 ${janTop.slice(0, 3).map(({ s }) => `<a href="${root}sea/${s.id}/">${esc(s.name)}</a>`).join(', ')}${janTop.length > 3 ? ' 등' : ''}에서 ${janTop[0].n}일로 제일 많아요.</p>` : ''}<p><a href="${root}found/">더 세어 본 것 보기</a></p></section>
<section id="pick-sea"><h2 class="t">이번 주 AI 답에 나온 바다</h2>
<p id="old" class="src" hidden></p>
<p>AI가 적은 순서 말고, 물이 빨리 차는 순서로 놓았어요. 오른쪽 막대는 <strong>30초 동안 차는 높이</strong>예요. 크기도 실제 그대로고요.</p>
<p class="src">${dayLabel(today)}에 폰 1대(${PHONE_CM}cm)가 잠기는 데 걸리는 시간이에요. 물때: ${TIDE_SRC}</p>
${current.length ? `<ul class="seas">${current.map((s) => seaRow(s, root, count(s))).join('')}</ul>` : '<p>이번 주 답에는 국내 바다가 안 나왔어요.</p>'}
</section>
${fresh.length ? `<section><h2 class="t">이번 주에 처음 나온 바다</h2><p>${weeks.length}주째 답을 모으는 중인데, ${fresh.length === 1 ? '이 이름은' : '이 이름들은'} 이번 주에 처음 봤어요. ${fresh.map((s) => `<a href="${root}sea/${s.id}/">${esc(s.name)}</a>`).join(', ')}. <span class="src">${gen(qUrl(fresh[0].now[0].answer.q), latest.week)}</span></p></section>` : ''}
${earlier.length ? `<section><details><summary>이번 주엔 빠졌지만 전에 나온 바다 ${earlier.length}곳</summary><ul class="seas">${earlier.map((s) => seaRow(s, root, `<p class="src">${genShort(eUrl(s.said[0].slug), s.said[0].answer.week)}</p>`)).join('')}</ul></details></section>` : ''}
<section><h2 class="t">AI한테 이렇게 물었어요</h2><ul class="links">${latest.questions.map((q) => `<li><a href="${root}q/${q.slug}/">${esc(q.text)}</a></li>`).join('')}</ul></section>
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
  return `<table class="tbl"><thead><tr><th scope="col">날짜</th><th scope="col">간조</th><th scope="col">만조</th><th scope="col" class="onlyjs"></th></tr></thead><tbody>${Array.from({ length: 14 }, (_, i) => row(i)).join('')}</tbody></table>`;
}

const NO_TIDE = (s) => (s.station || s.obsCode ? '물때 예보를 아직 못 받아 잠기는 시간을 계산하지 못했어요.' : '가까운 물때 예보 지점을 못 찾아 잠기는 시간을 계산하지 못했어요.');
for (const s of seas) {
  const day = s.station?.days[today] ?? [];
  // 물때를 말한 문장: 그 바다를 두고 한 말을 먼저, 없으면 보여 주는 답이 한 말.
  const about = s.said.flatMap((x) => x.answer.tide.filter((t) => t.seas.some((n) => find(n)?.id === s.id)).map((t) => ({ ...t, answer: x.answer })))[0];
  const quotes = [...new Map(s.said.filter((x) => x.line).map((x) => [x.line, x])).values()].slice(0, 5);
  const main = s.best
    ? `${dayLabel(today)}, 물이 가장 빨리 찰 때는 ${speedText(s.best)}씩 차요. ` +
      (s.best.minutes === null ? `밀물이 한 번 들어와도 폰 한 대(${PHONE_CM}cm)가 다 잠기진 않아요.` : `폰 한 대(${PHONE_CM}cm)가 잠기는 데 약 ${duration(s.best.minutes)} 걸려요.`)
    : '';
  const title = `${s.best ? `${s.name}에 폰을 세워 두면 몇 분 만에 잠길까` : `${s.name}, AI는 뭐라고 했을까`} | 폰 잠기는 바다`;
  const real = s.best && !sample;
  await page({
    path: `sea/${s.id}/`,
    kind: 'sea',
    title,
    desc: real
      ? `${s.name}: ${main} 간조는 ${day.filter((e) => e.type === 'low').map((e) => e.time).join(', ')}. 앞으로 2주 물때와 AI가 이 바다를 뭐라고 소개했는지도 있어요.`
      : s.best
        ? `${s.name}에 물이 얼마나 빨리 차는지, AI가 이 바다를 어떻게 소개했는지 모아 두었어요.`
        : `${josa(s.name, '은', '는')} ${NO_TIDE(s)} AI가 이 바다를 어떻게 소개했는지는 모아 두었어요.`,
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
    og: { title: s.best ? `${s.name}, 몇 분 만에 잠길까요?` : `${s.name}, AI는 뭐라고 했을까요?`, cols: s.best ? [s] : [] },
    data: { seas: s.best ? [seaData(s)] : [] },
    body: (root) => {
      // 맑은 바다는 잠겨도 인용이 비치므로 그 위에 띄우지 않는다.
      const afloat = s.coast === 'west' && about && about.line.length <= 70 ? `<p class="afloat"><span>“${esc(about.line)}”</span></p>` : '';
      const stage = s.best
        ? `<div class="set onlyjs" role="group" aria-label="날짜"><button type="button" data-day="today">오늘</button><button type="button" data-day="tomorrow">내일</button><button type="button" data-day="sat" aria-label="이번 주말 토요일">주말</button><input id="pick" type="date" aria-label="다른 날짜" min="${Object.keys(s.station.days).sort()[0]}" max="${Object.keys(s.station.days).sort().at(-1)}"></div>
<div class="set onlyjs" role="group" aria-label="언제부터, 어느 높이까지"><button type="button" data-mode="fast" aria-label="하루 중 가장 빨리 찰 때">빨리 찰 때</button><button type="button" data-mode="now">지금</button><button type="button" class="gap" data-phones="1" aria-label="폰 1대 높이">1대</button><button type="button" data-phones="2" aria-label="폰 2대 높이">2대</button><button type="button" data-phones="3" aria-label="폰 3대 높이">3대</button></div>
<div class="set"><p class="clock">${speedText(s.best)}씩 차요.</p><button id="fast" type="button" class="onlyjs">처음부터 다시</button></div>`
        : `<p class="clock">${s.station ? '오늘 물때 예보를 아직 못 받았어요.' : '가까운 물때 예보 지점을 못 찾아서, 이 바다는 물 높이를 계산하지 못했어요.'}</p>`;
      return `<header class="stage one${s.best ? '' : ' none'}">
<div class="dry"><nav><a href="${root}">폰 잠기는 바다</a></nav>
<h1>${esc(s.name)}${s.best ? '에 폰을 세워 두면' : ''}</h1>
${stage}</div>
<div class="cols">${s.best ? ruler + column(s, s.quote, null, `${stationText(s)}<br>${from(s.quote)}`, afloat) : `<article class="col ${s.coast}">${bigQuote(s.quote.line)}<p class="from src">${from(s.quote)}</p></article>`}</div>
</header>
<main>
${s.best ? `<section><h2 class="t" id="dayname">${dayLabel(today)}</h2>
<p id="old" class="src" hidden></p>
<p class="nojs">${main}</p>
<table class="tbl"><thead><tr><th scope="col">물때</th><th scope="col">시각</th><th scope="col">예보 높이</th><th scope="col"></th></tr></thead><tbody id="day">${day.map((e) => `<tr><td>${e.type === 'low' ? '간조' : '만조'}</td><td>${e.time}</td><td>${e.level}cm</td><td></td></tr>`).join('')}</tbody></table>
<p class="src">${stationText(s)} · ${TIDE_SRC}. ${SAFE}</p>
<p>간조(물이 제일 많이 빠지는 때)가 지나면 물이 다시 들어와요. <a href="https://m.korea.kr/news/cultureColumnView.do?newsId=148873884">해양경찰청도 간조 시간에 휴대폰 알람을 맞춰 두라고 해요.</a></p>
<div class="acts onlyjs"><button id="send" type="button" class="main">같이 갈 사람한테 보내기</button><button id="own" type="button">이 바다 먼저 보기</button></div>
</section>
<section><h2 class="t">낮에 물 빠지는 날 고르기</h2>
<p>앞으로 2주 물때예요. <span class="noon">짙게 칠한 시각</span>은 낮(10시~16시)에 드는 간조예요. 날짜를 누르면 그날 물때로 바뀌어요.</p>
${tideTable(s)}</section>` : ''}
<section><h2 class="t">AI는 ${esc(josa(s.name, '을', '를'))} 이렇게 소개했어요</h2>
${quotes.length ? quotes.map((x) => `<div class="quote">${say(x.line)}<p class="src">${from(x)}</p></div>`).join('') : `<p>${NO_QUOTE} <span class="src">${gen(qUrl(s.quote.answer.q), s.quote.answer.week)}</span></p>`}
${about ? `<div class="tidesay"><p>물때 얘기도 있었어요</p>${say(about.line)}<p class="src">${from(about)}</p></div>` : `<p>${weeks.length}주 치 답을 뒤졌지만 이 바다 물때 얘기는 못 찾았어요.</p>`}
<p class="src">${weeks.length}주 동안 답 ${new Set(s.said.map((x) => x.answer)).size}개에 나왔어요. ${gen(eUrl(s.said[0].slug), s.said[0].answer.week)}</p>
</section>
${s.best ? calibrate : ''}
</main>`;
    },
  });
  await mkdir(new URL(`sea/${s.id}/`, OUT), { recursive: true });
  if (s.best) await writeFile(new URL(`sea/${s.id}/data.json`, OUT), JSON.stringify({ ...seaData(s, nearDays(s.station.days, today)), said: bigQuote(s.quote.line), from: `${stationText(s)}<br>${from(s.quote)}` }));
}

/* ---------- 질문마다 한 쪽 ---------- */

for (const q of latest.questions) {
  const mine = answers.filter((a) => a.week === latest.week && a.q === q.slug);
  const withSea = mine.filter((a) => a.seas.length);
  const names = [...new Set(withSea.flatMap((a) => a.seas.map((s) => s.place.name)))];
  await page({
    path: `q/${q.slug}/`,
    kind: 'q',
    title: `“${q.text}” AI가 답한 바다, 물은 얼마나 빨리 찰까 | 폰 잠기는 바다`,
    desc: names.length
      ? `“${q.text}”에 AI가 답한 국내 바다 ${names.length}곳(${names.slice(0, 4).join(', ')}${names.length > 4 ? ' 등' : ''})이에요. 물이 얼마나 빨리 차는지, 물때 얘기는 했는지 모았어요. ${weekLabel(latest.week)} 측정.`
      : `“${q.text}”에 AI가 한 답이에요. ${weekLabel(latest.week)}에는 국내 바다가 안 나왔어요.`,
    og: { title: q.text, cols: withSea.length ? [...new Set(withSea.flatMap((a) => a.seas.map((s) => byId.get(s.place.id))))].filter((s) => s.best).sort(bySpeed).filter((_, i, l) => i === 0 || i === l.length - 1) : [] },
    ld: [{ '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: '폰 잠기는 바다', item: SITE }, { '@type': 'ListItem', position: 2, name: q.text, item: `${SITE}q/${q.slug}/` }] }],
    data: {},
    body: (root) => `<main class="page"><nav><a href="${root}">폰 잠기는 바다</a></nav>
<h1>${esc(q.text)}</h1>
${withSea.length ? `<p>AI 답 ${mine.length}개${withSea.length === mine.length ? '에 모두' : ` 중 ${withSea.length}개에`} 국내 바다가 나왔어요. 답마다 물이 빨리 차는 바다부터 놓았고, 막대는 30초 동안 차는 높이를 실제 크기로 그린 거예요.</p>` : ''}
<p class="src">${gen(qUrl(q.slug), latest.week)}</p><p id="old" class="src" hidden></p>
${withSea.length ? '' : '<p>이번 주 답에는 국내 바다가 안 나왔어요. 섬이나 다른 명소, 해외 해변 얘기뿐이었어요.</p>'}
${withSea
  .map(
    (a) => `<section><h2 class="t">${esc(a.modelName)}의 답</h2>
<ul class="seas">${a.seas
      .map((s) => ({ ...byId.get(s.place.id), said1: s }))
      .sort(bySpeed)
      .map((s) => seaRow(s, root, s.said1.line ? say(s.said1.line) : ''))
      .join('')}</ul>
${a.tide.length ? `<div class="tidesay"><p>물때 얘기는 이렇게 했어요</p>${a.tide.map((t) => say(t.line)).join('')}</div>` : '<p class="tidesay">물때 얘기는 없었어요.</p>'}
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
  return `<p class="fact">국내 바다가 나온 AI 답 ${c.sea.length}개 중 물때 얘기를 한 건 ${c.said.length}개예요. <b>몇 시인지 알려 준 답은 ${c.clock.length}개</b>였고요.</p>
<p class="src">${span()} 받은 답을 여기서 세어 봤어요.</p>
<details class="src"><summary>GenRank.com에서 질문 ${latest.questions.length}개의 답 보기</summary><ul class="links">${latest.questions.map((q) => `<li><a href="${qUrl(q.slug)}">${esc(q.text)}</a></li>`).join('')}</ul></details>`;
}

const c = counts();
const NOT_GENRANK = 'GenRank.com에 있는 답 원문을 여기서 따로 센 숫자예요. GenRank.com의 공식 집계는 아니에요. 그리고 질문에 날짜를 넣지 않았으니, 시각을 안 알려 줬다고 틀린 답이라고 할 수는 없어요.';

// 조석자료가 있어야 나오는 사실 둘. 표본으로는 계산하지 않는다.
let tideFacts = '<p>두 바다의 속도 차이와 2027년 1월 주말 간조는 실제 예보를 받으면 계산해서 올릴게요. 지금은 시험용 물때라 숫자를 비워 뒀어요.</p>';
if (!sample && Object.keys(stations).length) {
  const pairs = widest(thisWeek);
  const ratios = pairs.map((p) => p.ratio).sort((x, y) => x - y);
  const mid = ratios[Math.floor(ratios.length / 2)];
  const top = pairs[0];
  tideFacts = `${top ? `<p class="fact">한 답에 나란히 나온 ${esc(josa(top.fast.sea.name, '과', '와'))} ${esc(josa(top.slow.sea.name, '은', '는'))} 물 차는 속도가 <b>${top.ratio.toFixed(1)}배</b> 차이 나요. ${dayLabel(today)} 기준이에요.</p>
<p>${esc(top.answer.modelName)}의 답이에요. 한쪽은 ${speedText(top.fast.sea.best)}, 다른 쪽은 ${speedText(top.slow.sea.best)}예요. 배수는 반올림하기 전 값으로 나눴어요.</p>
<p>이번 주 답 중에 바다를 두 곳 이상 비교할 수 있는 게 ${pairs.length}개예요. 답마다 제일 빠른 곳과 느린 곳을 견줘 차이 순으로 세우면, 한가운데가 ${mid.toFixed(1)}배예요.</p>
<p class="src">${dayLabel(today)} 물때 기준. ${gen(qUrl(top.answer.q), top.answer.week)} · ${TIDE_SRC}</p>` : ''}
${lowDays.length ? `<h2 class="t" style="margin-top:28px">2027년 1월, 주말 낮에 물이 빠지는 날</h2><p>1월 토·일요일 ${weekend.length}일 중 낮(10시~16시)에 간조가 드는 날이 며칠인지 세었어요.</p>
<table class="tbl"><tbody>${lowDays.map(({ s, n }) => `<tr><th scope="row"><a href="../sea/${s.id}/">${esc(s.name)}</a></th><td class="r">${n}일</td><td class="src">${gen(eUrl(s.said[0].slug), s.said[0].answer.week)}</td></tr>`).join('')}</tbody></table><p class="src">${TIDE_SRC}</p>` : ''}`;
}

await page({
  path: 'found/',
  kind: 'found',
  title: `바다 추천한 AI 답 ${c.sea.length}개, 물때도 알려 줬을까 | 폰 잠기는 바다`,
  desc: `국내 바다가 나온 AI 답 ${c.sea.length}개 중 물때 얘기를 한 건 ${c.said.length}개, 몇 시인지 알려 준 답은 ${c.clock.length}개였어요. ${span()} GenRank.com 답을 어떻게 세었는지도 적어 두었어요.`,
  og: { title: `AI 답 ${c.sea.length}개 중 물때 얘기는 ${c.said.length}개`, cols: [] },
  body: (root) => `<main class="page"><nav><a href="${root}">폰 잠기는 바다</a></nav>
<h1>바다 추천한 AI 답 ${c.sea.length}개, 물때도 알려 줬을까</h1>
<section>${factTide()}
<p>물때를 확인하거나 맞춰 가라고 한 답은 ${c.check.length}개예요. 서해 바다가 나온 답만 보면 ${c.west.length}개 중 ${c.westSaid.length}개가 물때 얘기를 했고요.</p></section>
<section><p class="fact">서해 바다가 나온 답 ${c.west.length}개 중 <b>${c.both.length}개</b>에는 동해나 제주 바다도 같이 있었어요.</p>
<p class="src">${span()}. ${gen(qUrl('beaches-families-ko'), latest.week)}</p></section>
<section>${tideFacts}</section>
<section><h2 class="t">이렇게 세었어요</h2>
<p>${NOT_GENRANK}</p>
<ul class="rules">
<li>센 답: ${span()} ${weeks.length}주 동안 질문 ${new Set(answers.map((a) => a.q)).size}개에 달린 답 ${c.all}개. GenRank.com이 정상으로 표시한 것만 셌어요.</li>
<li>국내 바다: GenRank.com이 답에서 뽑은 이름을 손으로 만든 바다 목록과 맞춰 봐요. 이름만 조금 다르면 한 곳으로 합쳐요. 지금까지 ${c.places}곳, 그중 서해가 ${c.westPlaces}곳이에요. 목록에 없는 이름 ${unknown.size}개(해외 해변 포함)는 빼고 셌어요.</li>
<li>물때 얘기를 한 답: 물때, 간조, 만조, 썰물, 밀물, 조석, 조수 간만, 간만의 차 중 하나라도 나온 답.</li>
<li>확인하거나 맞춰 가라고 한 답: 물때, 간조, 만조, 조석 뒤 45자 안에 확인, 체크, 맞춰야, 맞추, 알아보, 살펴 중 하나가 나온 답.</li>
<li>몇 시인지 알려 준 답: 물때 얘기를 한 문장에 “10시”나 “10:30” 같은 시각이 있는 답. “1시간”은 시각으로 안 쳐요.</li>
<li>출처 링크 제목이나 잘린 검색 미리보기는 AI가 한 말이 아니라서 뺐어요.</li>
<li>한 답에 같은 바다가 두 번 나와도 하나로 세요.</li>
</ul></section>
<section><h2 class="t">물때 얘기를 한 답 ${c.said.length}개</h2>
<ul class="proof">${c.said
    .toReversed()
    .map((a) => `<li>${say((a.tide.find((t) => t.check) ?? a.tide[0]).line)}<p class="src">${from({ answer: a })}</p></li>`)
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
  // 막대의 높이는 같은 5분 동안 차는 높이. 가장 빠른 쪽을 기준으로 그린다.
  const top = Math.max(...cols.map((s) => s.best.cmPerMin), 0.01);
  const water = cols.map((s, i) => {
    const h = Math.max(6, (s.best.cmPerMin / Math.max(top, 2.5)) * 330);
    return `<rect x="${i * width}" y="${630 - h}" width="${width}" height="${h}" fill="${s.coast === 'west' ? '#94896f' : '#6fa08f'}"/>${t(i * width + 60, 330, 40, s.name)}${t(i * width + 60, 404, 64, time(s.best))}`;
  });
  const lines = wrap(title, 20).slice(0, 2).map((l, i) => t(60, 112 + i * 76, 60, l));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#e4e3da"/>${water.join('') || '<rect y="470" width="1200" height="160" fill="#94896f"/>'}<rect x="${width - 1}" y="236" width="2" height="394" fill="#1b1f1d" opacity="${cols.length > 1 ? 1 : 0}"/>${lines.join('')}${t(60, 596, 26, `폰 잠기는 바다 · 출처: GenRank.com, 국립해양조사원${sample ? ' · 시험용 물때, 실제 예보 아님' : ''}`)}</svg>`;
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
const code = (await read('src/lib.mjs')).split('/* ---------- 이름')[0].replace(/^export /gm, '') + (await read('src/page.js')).replace(/^import \{[\s\S]*?\} from '\.\/lib\.mjs';$/m, '');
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
  `# 폰 잠기는 바다\n\n> ${HOME} AI 답에 나온 국내 바다에 물이 얼마나 빨리 차는지 조석예보로 계산해 보여 줍니다.\n\n출처: GenRank.com (AI 답, ${weekLabel(latest.week)}), 국립해양조사원 조석예보(고, 저조).${sample ? ' 지금은 시험용 물때이며 실제 예보가 아닙니다.' : ''}\n\n## 바다\n${seas.map((s) => `- [${s.name}](${SITE}sea/${s.id}/): ${COAST[s.coast]}`).join('\n')}\n\n## 질문\n${latest.questions.map((q) => `- [${q.text}](${SITE}q/${q.slug}/)`).join('\n')}\n\n## 세어 본 것\n- [어떻게 세었나](${SITE}found/)\n`,
);

console.log(`${pages.length}쪽을 만들었습니다. ${sample ? '시험용 물때를 썼습니다.' : Object.keys(stations).length ? '실제 조석예보를 썼습니다.' : '조석 자료가 없습니다.'}`);
console.log(`답 ${c.all}개(${weeks.length}주) | 국내 바다가 나온 답 ${c.sea.length} | 국내 바다 ${c.places}곳(서해 ${c.westPlaces}) | 물때 ${c.said.length} | 확인 ${c.check.length} | 시각 ${c.clock.length} | 서해 든 답 ${c.west.length}(물때 ${c.westSaid.length}, 동해·제주와 함께 ${c.both.length}) | 예보지점 없는 바다 ${seas.filter((s) => !s.station).length}`);
if (unknown.size) console.log(`places.json에 없는 이름 ${unknown.size}개: ${[...unknown].join(', ')}`);
