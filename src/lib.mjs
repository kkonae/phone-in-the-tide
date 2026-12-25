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

// 날짜별 고조·저조를 시각 순서의 한 줄로 편다.
export const tideEvents = (days) =>
  Object.entries(days)
    .flatMap(([date, list]) => list.map((e) => ({ t: kstMs(date, e.time), level: e.level, type: e.type })))
    .sort((a, b) => a.t - b.t);

// 고조와 저조 사이를 코사인으로 잇는다. 예보 범위 밖이면 null.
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
  // 한 번의 밀물에 오르는 높이가 cm보다 작으면 잠기지 않는다. 이때는 저조부터 보여 준다.
  if (top.range < cm) return { start: top.a.t, mid, minutes: null, cmPerMin, range: top.range };
  const ms = ((2 * top.ms) / Math.PI) * Math.asin(cm / top.range);
  return { start: mid - ms / 2, mid, minutes: ms / MIN, cmPerMin, range: top.range };
}

// t부터 지켜볼 때. 물이 빠지는 중이면 다음 저조부터 센다.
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

// start부터 ms가 지났을 때 물이 몇 cm 올랐나. 그 밀물의 고조에서 멈춘다.
export function risen(events, start, ms) {
  const high = events.find((e) => e.t > start && e.type === 'high');
  if (!high) return 0;
  return Math.max(0, levelAt(events, Math.min(start + ms, high.t)) - levelAt(events, start));
}

// 10시부터 16시 사이에 저조가 있는 날.
export const daytimeLows = (days, from, count = 14) =>
  Array.from({ length: count }, (_, i) => addDays(from, i)).flatMap((date) => {
    const low = (days[date] ?? []).find((e) => e.type === 'low' && e.time >= '10:00' && e.time <= '16:00');
    return low ? [{ date, ...low }] : [];
  });

export function duration(minutes) {
  const s = Math.round(minutes * 60);
  if (s < 60) return `${s}초`;
  if (s < 600) return s % 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s / 60}분`;
  const m = Math.round(minutes);
  if (m < 60) return `${m}분`;
  return m % 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m / 60}시간`;
}

// 저조 시각에 울리는 달력 알람 하나.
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
    for (const x of [n, short, short.replace(SUFFIX, '')]) if (tight(x).length >= 2) set.add(tight(x));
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
    .replace(/^\s*(?:특징|장점|추천 이유|이유|포인트|팁)\s*:\s*/, '')
    .replace(/\[강조 표시 (?:시작|끝)\]/g, '')
    .replace(/(?<=[가-힣.)])\s\d{1,2}$/, '') // 줄 끝에 남은 출처 번호
    .replace(/\s+([.,])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

const cells = (line) => (/\|.*\|/.test(line) ? line.split('|').map(clean).filter(Boolean) : null);
const isRule = (line) => /^[\s|:*_-]*$/.test(line);
// 줄 전체가 출처 링크이거나, 검색 결과의 글 제목과 잘린 미리보기인 줄. AI가 한 말이 아니다.
const isSource = (line) =>
  /^\s*(?:[-*]\s+)?(?:\[\d+\]\s*)?\[.*\]\(https?:[^)]*\)\s*$/.test(line) ||
  /(?:네이버|다음|티스토리)\s*(?:블로그|카페)\s*[—-]/.test(line) ||
  /(?:\.\.\.|…)\s*$/.test(line);
const linesOf = (text) => text.split('\n').filter((l) => l.trim() && !isRule(l) && !isSource(l));

const sentences = (s) =>
  s.split(/(?<=[다요죠음함됨]\.|[!?])\s+(?=\S)/).map((x) => x.trim()).filter(Boolean);

export const cut = (s, max) => (s.length <= max ? s : s.slice(0, max).replace(/\s+\S*$/, '') + '…');

const hit = (line, list) => list.some((n) => tight(line).includes(n));

// 그 바다를 두고 한 말. 이름만 있는 줄이면 바로 아래 설명을 가져온다.
// others는 같은 답에 나온 다른 바다 이름. 아래 줄이 다른 바다 이야기면 가져오지 않는다.
export function sentenceFor(text, names, others = [], max = 110) {
  const lines = linesOf(text);
  const all = needles(names);
  const notThis = needles(others).filter((n) => !all.includes(n));
  // 이름은 화면에 따로 적으므로 "협재해수욕장: 물이 맑고…"에서 앞의 이름표를 뗀다.
  const bare = (s) => {
    const m = /^([^:—]{2,40}?)\s*[:—]\s+(.{15,})$/.exec(s);
    return m && hit(m[1], all) ? m[2] : s;
  };
  let spare = '';
  for (const needle of all) {
    for (let i = 0; i < lines.length; i++) {
      if (!tight(lines[i]).includes(needle)) continue;
      const row = cells(lines[i]);
      const own = row
        ? [row.filter((c) => !tight(c).includes(needle) || tight(c).length > needle.length + 6).join(', ')] : sentences(clean(lines[i]));
      const at = row ? 0 : Math.max(0, own.findIndex((s) => tight(s).includes(needle)));
      let said = own[at] ?? '';
      if (said.length < 25 && own[at + 1]) said += ' ' + own[at + 1];
      const rest = all.reduce((s, n) => s.replaceAll(n, ''), tight(said));
      if (rest.length >= 15) return cut(bare(said), max);
      const below = lines[i + 1];
      if (!row && below && !/^\s*#/.test(below) && !cells(below)) {
        const next = sentences(clean(below))[0] ?? '';
        if (next.length >= 15 && (hit(next, all) || !hit(next, notThis))) return cut(next, max);
      }
      if (said.length > spare.length) spare = said;
    }
  }
  return cut(spare, max);
}

const TIDE = /물때|(?<!야)간조|만조|썰물|밀물|조수\s*간만|간만의\s*차|조석/;
const CLOCK = /\d{1,2}\s*시(?!간)|\d{1,2}:\d{2}/;
// 물때를 확인하거나 맞추라는 말. 같은 문장이라도 멀리 떨어진 '확인'은 다른 이야기로 본다.
const CHECK = /(?:물때|간조|만조|조석)[^.]{0,45}(?:확인|체크|맞춰야|맞추(?!지)|알아보|살펴)/;

// 물때를 말한 문장들. seas는 어느 바다를 두고 한 말인지(문장 안의 이름, 없으면 바로 위에 나온 이름).
export function tideMentions(text, seas) {
  const known = seas.map((name) => ({ name, list: needles([name]) }));
  const found = [];
  let current = [];
  for (const line of linesOf(text)) {
    const here = known.filter((k) => hit(line, k.list)).map((k) => k.name);
    if (here.length || /^\s*#/.test(line)) current = here;
    const row = cells(line);
    for (const s of row ? [row.join(', ')] : sentences(clean(line))) {
      if (!TIDE.test(s)) continue;
      const inside = known.filter((k) => hit(s, k.list)).map((k) => k.name);
      found.push({ line: cut(s, 140), seas: inside.length || row ? inside : current, clock: CLOCK.test(s), check: CHECK.test(s) });
    }
  }
  return found;
}

// API 응답 하나를 저장소에 남길 만큼만 줄인다. 답 원문 전체는 남기지 않는다.
// 바다를 안전하다고 한 문장은 바다 설명으로 쓰지 않는다. 물때를 말한 문장 목록에는 센 근거라서 그대로 둔다.
const unclaimed = (s) => (/안전(?:합니다|하게|하고|한 (?:바다|해변|해수욕장))/.test(s) ? '' : s);

export function digest(result, find) {
  return result.responses
    .filter((r) => r.status === 'ok')
    .map((r) => {
      const seas = [...new Map((r.entities ?? []).map((e) => [e.name, e])).values()]
        .map((e) => ({ name: e.name, slug: e.slug, place: find(e.name) }))
        .filter((e) => e.place || looksLikeSea(e.name));
      return {
        q: result.question.slug,
        model: r.model_id,
        seas: seas.map(({ name, slug, place }) => ({
          name,
          slug,
          ...(place && { line: unclaimed(sentenceFor(r.response_text, [name, place.name, ...(place.aliases ?? [])], seas.map((s) => s.name))) }),
        })),
        tide: tideMentions(r.response_text, seas.filter((s) => s.place).map((s) => s.name)),
      };
    });
}
