// 빌드(Node)와 화면(브라우저)이 함께 쓰는 순수 함수. 파일 읽기나 화면 조작은 여기에 두지 않는다.

export const PHONE_CM = 15;
const MIN = 60000;
const DAY = 86400000;

/* ---------- 날짜 (모두 한국 시각) ---------- */

export const kstMs = (date, time = '00:00') => Date.parse(`${date}T${time}:00+09:00`);
export const kstDate = (ms) => new Date(ms + 9 * 3600000).toISOString().slice(0, 10);
export const kstTime = (ms) => new Date(ms + 9 * 3600000).toISOString().slice(11, 16);
export const addDays = (date, n) => kstDate(kstMs(date) + n * DAY);
export const weekday = (date) => new Date(date + 'T00:00:00Z').getUTCDay();
export const dayLabel = (date) =>
  `${+date.slice(5, 7)}월 ${+date.slice(8)}일 ${'일월화수목금토'[weekday(date)]}요일`;
export const weekLabel = (week) => `${+week.slice(5, 7)}월 ${+week.slice(8)}일 주`;

/* ---------- 물 높이 ---------- */

// 날짜별 만조·간조를 시각 순서의 한 줄로 편다.
export const tideEvents = (days) =>
  Object.entries(days)
    .flatMap(([date, list]) => list.map((e) => ({ t: kstMs(date, e.time), level: e.level, type: e.type })))
    .sort((a, b) => a.t - b.t);

// 만조와 간조 사이를 코사인으로 잇는다. 예보 범위 밖이면 null.
export function levelAt(events, t) {
  const i = events.findIndex((e) => e.t >= t);
  if (i < 0) return null;
  const b = events[i];
  if (b.t === t) return b.level;
  if (i === 0) return null;
  const a = events[i - 1];
  return a.level + ((b.level - a.level) * (1 - Math.cos((Math.PI * (t - a.t)) / (b.t - a.t)))) / 2;
}

const rises = (events) =>
  events.slice(1).flatMap((b, i) => {
    const a = events[i];
    return b.level > a.level ? [{ a, b, range: b.level - a.level, ms: b.t - a.t }] : [];
  });

// 그날 물이 가장 빨리 차는 때. 물이 가장 빠른 순간(밀물의 한가운데)이 그 날짜에 드는 밀물 중에서 고른다.
// cmPerMin은 그 순간의 속도, minutes는 그 순간을 가운데 두고 cm만큼 차는 데 걸리는 시간.
export function fastest(events, date, cm = PHONE_CM) {
  const day = rises(events).filter(({ a, b }) => kstDate((a.t + b.t) / 2) === date);
  if (!day.length) return null;
  const top = day.reduce((x, y) => (y.range / y.ms > x.range / x.ms ? y : x));
  const mid = (top.a.t + top.b.t) / 2;
  const cmPerMin = ((Math.PI * top.range) / (2 * top.ms)) * MIN;
  // 한 번의 밀물에 오르는 높이가 cm보다 작으면 잠기지 않는다. 이때는 간조부터 보여 준다.
  if (top.range < cm) return { start: top.a.t, mid, minutes: null, cmPerMin, range: top.range };
  const ms = ((2 * top.ms) / Math.PI) * Math.asin(cm / top.range);
  return { start: mid - ms / 2, mid, minutes: ms / MIN, cmPerMin, range: top.range };
}

// t부터 지켜볼 때. 물이 빠지는 중이면 다음 간조부터 센다.
export function fromNow(events, t, cm = PHONE_CM) {
  const seg = rises(events).find(({ b }) => b.t > t);
  if (!seg || levelAt(events, t) === null) return null;
  const start = Math.max(t, seg.a.t);
  const from = levelAt(events, start);
  const cmPerMin = ((Math.PI * seg.range) / (2 * seg.ms)) * MIN * Math.sin((Math.PI * (start - seg.a.t)) / seg.ms);
  const left = seg.b.level - from;
  const out = { start, falling: seg.a.t > t, cmPerMin, range: left, minutes: null };
  if (left < cm) return out;
  const x = 1 - (2 * (from + cm - seg.a.level)) / seg.range;
  const end = seg.a.t + (seg.ms * Math.acos(Math.max(-1, Math.min(1, x)))) / Math.PI;
  return { ...out, minutes: (end - start) / MIN };
}

// start부터 ms가 지났을 때 물이 몇 cm 올랐나. 그 밀물의 만조에서 멈춘다.
export function risen(events, start, ms) {
  const high = events.find((e) => e.t > start && e.type === 'high');
  if (!high) return 0;
  return Math.max(0, levelAt(events, Math.min(start + ms, high.t)) - levelAt(events, start));
}

// 10시부터 16시 사이에 간조가 있는 날.
export const daytimeLows = (days, from, count = 14) =>
  Array.from({ length: count }, (_, i) => addDays(from, i)).flatMap((date) => {
    const low = (days[date] ?? []).find((e) => e.type === 'low' && e.time >= '10:00' && e.time <= '16:00');
    return low ? [{ date, ...low }] : [];
  });

// 알람을 걸 간조. 지난 간조는 고르지 않는다. 오늘이면 다음 간조, 다른 날이면 그날 낮(10~16시) 간조를 먼저.
export function nextLow(days, date, now) {
  const lows = (d) => (days[d] ?? []).filter((e) => e.type === 'low' && kstMs(d, e.time) > now).map((e) => ({ date: d, time: e.time }));
  if (date === kstDate(now)) return lows(date)[0] ?? lows(addDays(date, 1))[0] ?? null;
  return lows(date).find((e) => e.time >= '10:00' && e.time <= '16:00') ?? lows(date)[0] ?? null;
}

// 첫 화면에 싣는 예보: 어제부터 40일 뒤까지. 배포가 한 달 넘게 멈춰야 첫 화면이 빈다.
export const nearDays = (days, today) => Object.fromEntries(Object.entries(days).filter(([d]) => d >= addDays(today, -1) && d <= addDays(today, 40)));

export function duration(minutes) {
  const s = Math.round(minutes * 60);
  if (s < 60) return `${s}초`;
  if (s < 600) return s % 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s / 60}분`;
  const m = Math.round(minutes);
  if (m < 60) return `${m}분`;
  return m % 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m / 60}시간`;
}

// 간조 시각에 울리는 달력 알람 하나.
export function ics({ id, date, time, title, note }) {
  const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, '');
  const esc = (s) => s.replace(/([\\,;])/g, '\\$1').replace(/\n/g, '\\n');
  const at = kstMs(date, time);
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//phone-under-tide//KO',
    'BEGIN:VEVENT',
    `UID:${id}-${date}-${time.replace(':', '')}@phone-under-tide`,
    `DTSTAMP:${stamp(at)}`,
    `DTSTART:${stamp(at)}`,
    `DTEND:${stamp(at + 10 * MIN)}`,
    `SUMMARY:${esc(title)}`,
    `DESCRIPTION:${esc(note)}`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${esc(title)}`,
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

/* ---------- 이름 ---------- */
// 여기부터는 빌드에서만 쓴다. build.mjs가 이 줄 앞까지만 브라우저로 보낸다(뒤돌아보기 정규식은 Safari 16.3 이하에서 문법 오류다).

const tight = (s) => s.replace(/\s+/g, '');

// places.json의 name과 aliases로만 짝짓는다. 표에 없는 이름은 추측하지 않고 null.
export function nameTable(places) {
  const map = new Map(places.flatMap((p) => [p.name, ...p.aliases].map((n) => [tight(n), p])));
  return (name) => map.get(tight(name)) ?? null;
}

// 표에 없을 때 사람이 살펴볼 이름인가.
export const looksLikeSea = (name) => /[가-힣]/.test(name) && /(?:해수욕장|해변|비치|명사십리)(?:\s*\(.*\))?$/.test(name);

const REGION =
  /^(?:(?:한국|국내|서울|부산|울산|인천|경기|강원도?|충남|충북|전남|전북|경남|경북|제주도?|옹진군?|강화|안산|당진|태안|보령|서천|군산|부안|고창|영광|신안|완도|진도|여수|남해|통영|거제|포항|울진|영덕|삼척|동해|강릉|양양|속초|고성|기장|우도)\s+)+/;
const SUFFIX = /\s*(?:해수욕장|해변|비치|백사장)$/;
// 바다 이름에서 '해수욕장'을 떼면 다른 뜻으로 흔히 쓰이는 말이 되는 것. 떼지 않고 찾는다.
const COMMON = /^(?:가진|산호|인구|하도|명사|망치|감추|사계|장사|도구|신남|증산|샛별)$/;
const PLACE_WORD = /^(?:해수욕장|해변|비치|백사장|바다)$/;

// "제주 협재해수욕장" → "제주협재해수욕장", "협재해수욕장", "협재". 긴 것부터 찾는다.
function needles(names) {
  const set = new Set();
  for (const raw of names) {
    const n = raw.replace(/\(.*?\)/g, '').trim();
    const short = n.replace(REGION, '');
    if (PLACE_WORD.test(short)) { // "속초 해수욕장"에서 지역을 떼면 아무 해수욕장이나 된다
      set.add(tight(n));
      continue;
    }
    for (const x of [n, short, short.replace(SUFFIX, '')]) if (tight(x).length >= 2 && !COMMON.test(tight(x))) set.add(tight(x));
  }
  return [...set].sort((a, b) => b.length - a.length);
}

/* ---------- 답 원문에서 문장 찾기 ---------- */

const clean = (line) =>
  line
    .replace(/\(\s*\[[^\]]*\]\([^)]*\)(?:[,;\s]*\[[^\]]*\]\([^)]*\))*\s*\)/g, '') // ([출처](주소))
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, '')
    .replace(/\\([^\w\s])/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}|\uFE0F|\u200D|[★☆]/gu, '')
    .replace(/^\s*(?:#{1,6}\s+|[-*•>]\s+|\d+[.)]\s+)+/, '')
    .replace(/^\s*(?:특징|장점|추천 이유|이유|(?:(?:매력|추천|핵심) )?포인트|꿀?팁)\s*:\s*/, '')
    .replace(/\[강조 표시 (?:시작|끝)\]/g, '')
    .replace(/(?<=[가-힣)])\s+\d{1,2}\s*(?=\.(?:\s|$))/g, '') // 문장 끝에 남은 출처 번호: "좋습니다 1."
    .replace(/(?<=[가-힣.)])\s\d{1,2}$/, '')
    .replace(/\s+([.,])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

const cells = (line) => (/\|.*\||\s\|\s/.test(line) ? line.split('|').map(clean).filter(Boolean) : null);
const isRule = (line) => /^[\s|:*_-]*$/.test(line);
// 줄 전체가 출처 링크이거나, 검색 결과의 글 제목과 잘린 미리보기인 줄. AI가 한 말이 아니다.
const isSource = (line) =>
  /^\s*(?:[-*]\s+)?(?:\[\d+\]\s*)?\[.*\]\(https?:[^)]*\)\s*$/.test(line) ||
  /^\s*\[\d+\]\s*\[.*\]\(https?:/.test(line) ||
  /(?:네이버|다음|티스토리)\s*(?:블로그|카페)\s*[—-]/.test(line) ||
  /(?:\.\.\.|…)\s*$/.test(line);

const sentences = (s) =>
  s.split(/(?<=[다요죠음함됨]\.|[!?])(?:\s+(?=\S)|(?=[가-힣A-Za-z]))/).map((x) => x.trim()).filter(Boolean);
const ENDS = /[다요죠음함됨임움능][)”’"']*[.!?~]*$/; // 문장이거나 "~하기 좋음"처럼 맺은 말

export const cut = (s, max) => (s.length <= max ? s : s.slice(0, max).replace(/\s+\S*$/, '') + '…');

// 이름은 낱말의 처음에서만 찾는다("아래에서 피톤치드"의 "서피"는 서피비치가 아니다).
// '해수욕장'을 뗀 짧은 이름 뒤에는 조사만 올 수 있다("해운대블루라인파크", "월송솔머리펜션", "송정동"은 바다가 아니다).
const AFTER = '(?=[^가-힣]|$|해수욕장|해변|비치|바다|백사장|[은는이가도을를의에와과나로만쪽]|보다|처럼|까지|부터|라)';
const patterns = new Map();
const pattern = (n) => patterns.get(n) ?? patterns.set(n, new RegExp('(?<![가-힣])' + [...n].map((c) => RegExp.escape(c)).join('\\s*') + (/(?:해수욕장|해변|비치)$/.test(n) ? '' : AFTER))).get(n);
const hit = (line, list) => list.some((n) => pattern(n).test(line));

// 답에 나온 바다마다 찾을 말. 한 답에 두 송정(부산, 강릉)이 있으면 둘 다에 맞는 말("송정")로는 찾지 않는다.
function roster(groups) {
  const all = groups.map((names) => ({ name: names[0], list: needles(names) }));
  return all.map((a) => ({ ...a, list: a.list.filter((n) => !all.some((b) => b !== a && b.list.includes(n))) }));
}

const TOPIC = '(?:\\s*(?:해수욕장|해변|비치))?(?:\\s*\\([^)]*\\))?(?:은|는|이|가|도|\\s*역시)(?![가-힣])';
const LABEL = /^(.{2,45}?)\s*[:—–]\s/;
const NEAR = /(?:인근|근처|주변)/; // "월송 해변 인근" 아래는 펜션 이야기다
const ELSEWHERE = /(?:해수욕장|해변|비치|바다|공원|마을|펜션|카페|[가-힣]{2,}[리도섬항])(?:\s*\(.*\))?(?:\s*등.*)?$/;
const VERSUS = /(?:\S+(?:이?나|[와과])\s+)?\S+(?:\s(?:해수욕장|해변))?(?:보다|에\s비해|처럼|[와과]는\s다른)/g;
const OTHER_TOPIC = /(?:^|\s)[가-힣]{2,}(?:\s?해수욕장|\s?해변|[항리])[은는]\s|[동서남]해안(?:에서는|의 경우|\s지역|을\s방문)/;

// 답을 문장으로 나누고, 문장마다 어느 바다를 두고 한 말인지 붙인다. 확실하지 않으면 빈 목록이다.
// 문장에 이름이 없으면 같은 줄의 앞, 그다음 그 줄을 품은 항목이나 제목에서 찾는다. 나란한 다른 항목에서는 가져오지 않는다.
function sayings(text, known) {
  const names = (s) => known.filter((k) => hit(s, k.list)).map((k) => k.name);
  const topic = (s) => known.filter((k) => k.list.some((n) => new RegExp(pattern(n).source + TOPIC).test(s))).map((k) => k.name);
  const out = [];
  let above = []; // 이 줄을 품은 제목과 항목 { indent, seas }
  let gap = true;
  for (const line of text.split('\n')) {
    if (!line.trim()) gap = true;
    if (!line.trim() || isRule(line) || isSource(line)) continue;
    const row = cells(line);
    if (row) {
      out.push({ row, seas: names(line) });
      continue;
    }
    const whole = clean(line);
    const indent = line.search(/\S/);
    const bullet = /^\s*(?:[-*•]|\d+[.)])\s/.test(line);
    const title = !ENDS.test(whole) && whole.length <= 60;
    const label = title && !LABEL.test(whole) ? whole : (LABEL.exec(whole)?.[1] ?? '');
    const head = /^\s*#/.test(line) || (!bullet && (title || /^\P{L}*\*\*[^*]+\*\*:?\s*$/u.test(line)));
    if (head) above = [];
    else if (bullet || gap) above = above.filter((a) => a.indent < indent);
    gap = false;

    let mine = NEAR.test(label) ? [] : names(label);
    if (!mine.length && title) mine = NEAR.test(whole) ? [] : names(whole);
    // 이름표가 표에 없는 다른 곳이면 위의 바다를 물려받지 않는다.
    const context = mine.length ? mine : NEAR.test(label) || ELSEWHERE.test(label) ? [] : (above.at(-1)?.seas ?? []);
    let now = context;
    for (const s of sentences(whole)) {
      const here = names(s.replace(VERSUS, ' ')); // "협재보다 한적한 금능"은 금능 이야기다
      const same = here.filter((n) => now.includes(n));
      let seas;
      if (same.length) seas = same;
      else if (here.length && now.length) seas = topic(s).length ? topic(s) : now;
      else if (here.length) seas = here;
      else seas = OTHER_TOPIC.test(s) || (!now.length && names(s).length) ? [] : now;
      out.push({ s, seas });
      // 한 줄에서 여러 바다를 차례로 말하면, 이름 없는 다음 문장이 어느 바다 이야기인지 알 수 없다.
      if (here.length && String(seas) !== String(now)) now = now.length ? [] : seas;
    }
    if (head) above = [{ indent: -1, seas: mine }];
    else if (bullet) above.push({ indent, seas: context });
  }
  return out;
}

// 바다 설명으로 옮기지 않는 말: 안전하다는 말, 별점, 숙소·가게 소개, 앞뒤 없이는 모를 말.
const UNFIT = /안전|안심|reviews?\)|펜션|민박|게스트하우스|(?:카페|숙소)(?:이에요|예요|입니다)|확인하지 못했|이 정보는|검색 결과|후기 수|네이버|만족도|(?:확인|살펴)[가-힣 ]{0,4}(?:보세요|편이|것이)|맞춤|앞서 소개|(?:[두세네]|다섯|여섯|나머지) ?(?:곳|후보|해변)|\?$/;

// 그 바다를 두고 한 말. 옮길 만한 문장이 없으면 빈 글자. 자르지 않고, 길면 다른 문장을 쓴다.
function quoteFor(said, { name, list }, max = 110) {
  // 이름은 화면에 따로 적으므로 "협재해수욕장: 물이 맑고…"에서 앞의 이름표를 뗀다.
  const bare = (s) => {
    for (const cutter of [
      /^(.{2,60}?)\s*[—–]\s+(.{15,})$/,
      /^(.{2,45}?)\s*:\s+(.{15,})$/,
      /^(.{2,45}?\([^)]*\))\.\s+(.{15,})$/,
      /^([가-힣\d]+(?:해수욕장|해변))\s+(?!앞|뒤|근처|주변|인근|일대|바로)([가-힣]{2,4}[의에\s].{15,})$/, // "샛별해수욕장 안면도에 위치한…"
    ]) {
      const m = cutter.exec(s);
      if (m && hit(m[1], list)) return m[2];
    }
    return s;
  };
  const fit = said
    .filter((x) => x.seas.includes(name) && x.seas.length < 3) // 셋 넘게 늘어놓은 문장은 설명이 아니다
    .map((x) => ({ ...x, s: x.row ? x.row.filter((c) => !hit(c, list) || c.length > 25).reduce((a, b) => (b.length > a.length ? b : a), '') : bare(x.s) }))
    .filter(({ s }) => list.reduce((r, n) => r.replaceAll(n, ''), tight(s)).length >= 15 && s.length <= max && ENDS.test(s) && !UNFIT.test(s));
  return (fit.find((x) => x.seas.length === 1) ?? fit[0])?.s ?? '';
}
export function sentenceFor(text, names, others = []) {
  const known = roster([names, ...others.map((o) => [o])]);
  return quoteFor(sayings(text, known), known[0]);
}

const TIDE = /물때|(?<!야)간조|만조|썰물|밀물|조수\s*간만|간만의\s*차|조석/;
const CLOCK = /\d{1,2}\s*시(?!간)|\d{1,2}:\d{2}/;
// 물때를 확인하거나 맞추라는 말. 같은 문장이라도 멀리 떨어진 '확인'은 다른 이야기로 본다.
const CHECK = /(?:물때|간조|만조|조석)[^.]{0,45}(?:확인|체크|맞춰야|맞추(?!지)|알아보|살펴)/;

// 물때를 말한 문장들. seas는 그 바다의 물때를 두고 한 말이라고 확인되는 바다만.
function tidesIn(said, known) {
  return said.flatMap(({ row, s = row.join(', '), seas }) => {
    if (!TIDE.test(s)) return [];
    // "방아머리에서 쉬거나, 을왕리는 물때 확인이 중요합니다": 여러 바다를 말했으면 물때가 든 마디의 바다만.
    if (seas.length > 1) {
      const part = s.split(/,(?![^(]*\))/).filter((p) => TIDE.test(p)).join(',');
      if (known.some((k) => hit(s, k.list))) seas = seas.filter((n) => hit(part, known.find((k) => k.name === n).list));
    }
    const line = row ? row.filter((c) => TIDE.test(c)).reduce((a, b) => (b.length > a.length ? b : a)) : s;
    return [{ line: cut(line, 140), seas, clock: CLOCK.test(s), check: CHECK.test(s) }];
  });
}
export function tideMentions(text, seas) {
  const known = roster(seas.map((name) => [name]));
  return tidesIn(sayings(text, known), known);
}

// API 응답 하나를 저장소에 남길 만큼만 줄인다. 답 원문 전체는 남기지 않는다.
export function digest(result, find) {
  return result.responses
    .filter((r) => r.status === 'ok')
    .map((r) => {
      const seas = [...new Map((r.entities ?? []).map((e) => [e.name, e])).values()]
        .map((e) => ({ name: e.name, slug: e.slug, place: find(e.name) }))
        .filter((e) => e.place || looksLikeSea(e.name));
      // 같은 바다를 다른 이름으로 뽑은 것은 한 바다로 묶어 찾는다.
      const groups = Map.groupBy(seas, (s) => s.place ?? s.name);
      const known = roster([...groups].map(([place, l]) => [...l.map((s) => s.name), ...(place.id ? [place.name, ...(place.aliases ?? [])] : [])]));
      const said = sayings(r.response_text, known);
      const who = new Map([...groups.values()].flatMap((l, i) => l.map((s) => [s.name, known[i]])));
      return {
        q: result.question.slug,
        model: r.model_id,
        seas: seas.map(({ name, slug, place }) => ({ name, slug, ...(place && { line: quoteFor(said, who.get(name)) }) })),
        tide: tidesIn(said, known),
      };
    });
}
