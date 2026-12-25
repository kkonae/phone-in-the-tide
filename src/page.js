// 차오르는 화면. 본문은 이미 HTML에 있고, 여기서는 물을 움직이고 고른 것에 맞춰 숫자를 바꾼다.
import {
  PHONE_CM, addDays, dayLabel, duration, fastest, fromNow, ics, kstDate, kstMs, kstTime, nextLow, risen, tideEvents, weekLabel, weekday,
} from './lib.mjs';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const data = JSON.parse($('#data')?.textContent ?? 'null');
const root = document.documentElement;

// 브라우저 저장소가 막혀 있어도(비공개 창 등) 화면은 돌아가야 한다.
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* 저장된 것이 없다 */ } },
};

const state = $('#state');
let hush;
function say(text, stay = false) {
  state.textContent = text;
  state.hidden = !text;
  clearTimeout(hush);
  if (text && !stay) hush = setTimeout(() => (state.hidden = true), 6000);
}

/* ---------- 실제 크기 ---------- */

const savedCm = Number(store.get('cm'));
if (savedCm >= 25 && savedCm <= 100) root.style.setProperty('--cm', savedCm + 'px');
const slider = $('#cal');
if (slider) {
  slider.value = parseFloat(getComputedStyle(root).getPropertyValue('--cm'));
  slider.addEventListener('input', () => {
    root.style.setProperty('--cm', slider.value + 'px');
    marks();
  });
  slider.addEventListener('change', () =>
    say(store.set('cm', slider.value) ? '크기를 맞춰 뒀어요.' : '이 브라우저에는 저장이 안 돼서, 지금만 맞춰 뒀어요.'));
}

/* ---------- 물 ---------- */

const today = () => kstDate(Date.now());
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const INTRO = 9000; // 처음에 폰 높이까지 빨리 감는 시간(ms)
const FAST = 20000; // [빨리 감기]가 끝까지 가는 시간(ms)

const query = new URLSearchParams(location.search);
const asked = query.get('d') ?? '';
const view = {
  date: /^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(asked)) ? asked : today(),
  mode: query.get('m') === 'now' ? 'now' : 'fast',
  phones: [1, 2, 3].includes(+query.get('h')) ? +query.get('h') : 1,
};

let seas = (data?.seas ?? []).map((s) => ({ ...s, events: tideEvents(s.days) }));
let cols = $$('.col');
let shown = 0; // 물이 흐른 시간(ms)
// intro: 폰 높이까지 빨리 감는 중, after: 그 뒤 이어지는 실제 속도, real: 0cm부터 실제 크기와 속도, fast: 끝까지 빨리 감는 중, end: 다 감음
let phase = 'real';
let before = performance.now();
let drawn = 0;

const cm = () => PHONE_CM * view.phones;

function restart(next = still ? 'real' : 'intro') {
  shown = 0;
  phase = next;
  before = performance.now();
  say('');
  seas.forEach((sea, i) => {
    const p = (sea.plan = view.mode === 'now' ? fromNow(sea.events, Date.now(), cm()) : fastest(sea.events, view.date, cm()));
    $('.big', cols[i]).textContent = !p ? '예보 없음' : p.minutes === null ? '안 잠김' : duration(p.minutes);
    const past = p?.minutes && p.start + p.minutes * 60000 < Date.now();
    const until = `폰 ${view.phones}대(${cm()}cm)가 잠길 때까지`;
    $('.sub', cols[i]).textContent = !p
      ? '그날 물때 예보를 아직 못 받았어요.'
      : p.minutes === null
        ? `이번 밀물은 ${Math.round(p.range)}cm라, 폰 ${view.phones}대(${cm()}cm)가 다 잠기진 않아요.`
        : view.mode === 'fast'
          ? `${view.date === today() ? '오늘' : dayLabel(view.date)} 가장 빨리 ${past ? '찬' : '차는'} ${kstTime(p.start)}부터 ${until}`
          : `${p.falling ? `지금은 물이 빠지고 있어요. 다시 들어오는 ${kstTime(p.start)}` : '지금'}부터 ${until}`;
    const low = nextLow(sea.days, view.date, Date.now());
    const day = low && low.date !== today() ? `${+low.date.slice(5, 7)}/${+low.date.slice(8)} ` : '';
    $('.next', cols[i]).replaceChildren(...(low ? [alarm(sea, low.date, low.time, `${day}${low.time} 간조\u00a0알람`)] : []));
  });
  if (seas.some((s) => !s.plan)) say('그날 물때 예보는 아직 없어요. 다른 날짜를 골라 주세요.', true);
  marks();
  controls();
  draw();
}

// 폰 높이의 선이 화면에 들어오도록 눈금을 줄인다(style.css의 --goal). 줄였으면 얼마나 줄였는지 선 옆에 적는다.
function marks() {
  const stage = $('.stage');
  stage.style.setProperty('--goal', cm());
  stage.dataset.phones = view.phones;
  stage.classList.toggle('real', phase === 'real' && !still);
  const real = parseFloat(getComputedStyle(root).getPropertyValue('--cm'));
  const scale = Math.round(($('.water').offsetHeight / 46 / real) * 100);
  const small = scale < 99 ? `눈금은 실제의 ${scale}%` : '';
  const goal = `폰 ${view.phones}대 ${cm()}cm`;
  const text = seas.length > 1 ? [goal, small] : [[goal, small].filter(Boolean).join(', ')];
  $$('.mark').forEach((m, i) => (m.textContent = text[i]));
}
addEventListener('resize', () => seas.length && marks());

function draw() {
  const said = seas.map((sea, i) => {
    const h = sea.plan ? risen(sea.events, sea.plan.start, shown) : 0;
    cols[i].style.setProperty('--h', h.toFixed(4));
    $('.level', cols[i]).textContent = h.toFixed(1) + 'cm';
    return `${seas.length > 1 ? sea.name + ' ' : ''}${h.toFixed(1)}cm`;
  });
  const time = duration(shown / 60000);
  const clock = $('.clock');
  clock.dataset.speed = still ? '' : { intro: '빨리 감는 중', fast: '빨리 감는 중', after: '실제 속도', real: '실제 크기와 속도', end: '' }[phase];
  clock.textContent = phase === 'after' ? result() : `${time} 동안 ${said.join(', ')} 찼어요.`;
}

// 빨리 감아 폰 높이에 닿은 뒤에 적는 말.
function result() {
  const [fast, slow] = seas.filter((s) => s.plan).sort((a, b) => b.plan.cmPerMin - a.plan.cmPerMin);
  if (!fast?.plan.minutes) return `이번 밀물에는 폰 ${view.phones}대 높이까지 안 차요.`;
  if (!slow) return `폰 ${view.phones}대가 잠기는 데 실제로 ${duration(fast.plan.minutes)} 걸려요.`;
  const day = dayLabel(view.date).split(' ').slice(0, 2).join(' ');
  return `실제로는 ${duration(fast.plan.minutes)} 걸려요. ${day} 두 바다의 속도 차이는 ${(fast.plan.cmPerMin / slow.plan.cmPerMin).toFixed(1)}배예요.`;
}

// 가장 빠른 바다에서 폰이 잠기는 때. 잠기는 바다가 없으면 끝까지.
function first() {
  const minutes = Math.min(...seas.map((s) => s.plan?.minutes ?? Infinity));
  return Number.isFinite(minutes) ? minutes * 60000 : whole();
}
// 빨리 감기는 가장 늦게 잠기는 쪽까지. 잠기지 않는 바다만 있으면 여섯 시간까지.
const whole = () => (Math.max(0, ...seas.map((s) => s.plan?.minutes ?? 0)) || 360) * 60000;

function frame(now) {
  // 뒤로 간 탭은 프레임이 멈추지만, 돌아오면 흐른 시간을 한꺼번에 더하므로 실제 속도가 유지된다.
  const goal = { intro: first(), fast: whole() }[phase];
  if (goal) {
    shown = Math.min(goal, shown + (now - before) * (phase === 'intro' ? goal / INTRO : Math.max(60, goal / FAST)));
    if (shown === goal) {
      phase = phase === 'intro' ? 'after' : 'end';
      controls();
    }
  } else if (phase !== 'end') shown += now - before;
  before = now;
  if (!still || now - drawn > 5000) {
    draw();
    drawn = now;
  }
  requestAnimationFrame(frame);
}

// 가려진 탭에서 열렸으면 처음 볼 때부터 빨리 감는다.
document.addEventListener('visibilitychange', () => {
  if (phase === 'intro' || phase === 'fast') before = performance.now();
});

function controls() {
  $$('[data-date]').forEach((b) => b.setAttribute('aria-pressed', view.mode === 'fast' && b.dataset.date === view.date));
  $$('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === view.mode));
  $$('[data-phones]').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.phones === view.phones));
  const fast = $('#fast');
  if (fast) fast.textContent = still ? '다음 높이 보기' : phase === 'real' ? '빨리 감기' : '처음부터 다시';
  const pick = $('#pick');
  if (pick) pick.value = view.date;
  const own = $('#own');
  if (own) own.textContent = store.get('sea') === seas[0]?.id ? '먼저 보기 끄기' : '이 바다 먼저 보기';
}

$('#fast')?.addEventListener('click', () => {
  if (still) {
    // 움직임 줄이기 설정: 움직이지 않고 네 단계의 높이로 나눠 보여 준다.
    const step = whole() / 4;
    shown = phase !== 'end' || shown >= step * 4 ? step : (Math.round(shown / step) + 1) * step;
    phase = 'end';
    return draw();
  }
  if (phase !== 'real') return restart('real');
  phase = 'fast';
  marks();
  controls();
});

$$('[data-day]').forEach((b) => {
  const now = today();
  const ahead = { today: 0, tomorrow: 1, sat: (6 - weekday(now) + 7) % 7 }[b.dataset.day];
  b.dataset.date = addDays(now, ahead);
});
$$('[data-date]').forEach((b) => b.addEventListener('click', () => choose({ date: b.dataset.date, mode: 'fast' })));
$$('[data-mode]').forEach((b) => b.addEventListener('click', () => choose({ mode: b.dataset.mode })));
$$('[data-phones]').forEach((b) => b.addEventListener('click', () => choose({ phones: +b.dataset.phones })));
$('#pick')?.addEventListener('change', (e) => e.target.value && choose({ date: e.target.value, mode: 'fast' }));

const settings = () => new URLSearchParams({ d: view.date, h: view.phones, ...(view.mode === 'now' && { m: 'now' }) });

function choose(next) {
  if (next.mode === 'now') next.date = today();
  Object.assign(view, next);
  history.replaceState(null, '', '?' + settings());
  restart();
  day();
}

/* ---------- 바다 페이지: 그날의 간조·만조, 알람, 보내기 ---------- */

function day() {
  const box = $('#day');
  if (!box) return;
  const sea = seas[0];
  const list = sea.days[view.date] ?? [];
  $('#dayname').textContent = dayLabel(view.date);
  box.replaceChildren(
    ...list.map((e) => {
      const tr = document.createElement('tr');
      for (const text of [e.type === 'low' ? '간조' : '만조', e.time, e.level + 'cm', '']) tr.insertCell().textContent = text;
      if (e.type === 'low' && ahead(view.date, e.time)) tr.lastChild.append(alarm(sea, view.date, e.time));
      return tr;
    }),
  );
  if (!list.length) box.insertRow().insertCell().textContent = '그날 물때 예보는 아직 없어요.';
}

// 지난 간조에는 알람을 권하지 않는다.
const ahead = (date, time) => kstMs(date, time) > Date.now();

function alarm(sea, date, time, label = '알람 받기') {
  const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label });
  b.setAttribute('aria-label', `${sea.name} ${dayLabel(date)} ${time} 간조 알람 받기`);
  b.addEventListener('click', () => {
    const text = ics({
      id: sea.id,
      date,
      time,
      title: `${data.sample ? '[시험용] ' : ''}${sea.name} 간조 ${time}`,
      note: `간조예요. 이때부터 물이 다시 들어와요.\n${sea.obsName} 예보라 실제와 다를 수 있어요. 현장 안내와 출입 통제를 먼저 따르세요.\n${location.origin}${location.pathname}`,
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }));
    a.download = `${sea.id}-${date}.ics`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    say(`${dayLabel(date)} ${time} 간조 알람 파일이에요. 열어서 달력에 넣으세요.`);
  });
  return b;
}
$$('[data-alarm]').forEach((slot) => seas[0] && ahead(slot.dataset.alarm, slot.dataset.time) && slot.append(alarm(seas[0], slot.dataset.alarm, slot.dataset.time)));

$('#send')?.addEventListener('click', async () => {
  const sea = seas[0];
  const url = `${location.origin}${location.pathname}?${settings()}`;
  const text =
    `${data.sample ? '[시험용] ' : ''}${dayLabel(view.date)} ${sea.name}, 폰 ${view.phones}대 ` +
    (sea.plan?.minutes ? `높이까지 물이 차는 데 ${duration(sea.plan.minutes)}` : '높이까지는 안 참');
  try {
    if (navigator.share) return await navigator.share({ title: document.title, text, url });
    await navigator.clipboard.writeText(`${text}\n${url}`);
    say('링크를 복사했어요. 고른 날짜와 높이 그대로 열려요.');
  } catch (e) {
    if (e.name !== 'AbortError') say(`복사가 안 됐어요. 이 주소를 보내 주세요: ${url}`, true);
  }
});

$('#own')?.addEventListener('click', () => {
  const { id } = seas[0];
  const had = store.get('sea') === id;
  if (had) store.del('sea');
  else if (!store.set('sea', id)) return say('이 브라우저에는 저장이 안 돼요.');
  say(had ? '원래대로 돌려놨어요.' : '다음에 열면 이 바다부터 나와요.');
  controls();
});

/* ---------- 첫 화면: 저장한 바다 ---------- */

async function openSaved(id) {
  const slow = setTimeout(() => say('저장한 바다 물때를 받고 있어요. 인터넷이 좀 느리네요.', true), 3000);
  try {
    const res = await fetch(`sea/${encodeURIComponent(id)}/data.json`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(res.status);
    const sea = await res.json();
    const [col, other] = cols;
    other?.remove();
    cols = [col];
    col.className = `col ${sea.coast}`;
    $('.stage').classList.add('one');
    Object.assign($('h2 a', col), { textContent: sea.name, href: `sea/${sea.id}/` });
    $('.said', col).innerHTML = sea.said;
    $('.from', col).innerHTML = sea.from;
    $('#from').hidden = true;
    seas = [{ ...sea, events: tideEvents(sea.days) }];
    $('#both').hidden = false;
    restart();
  } catch {
    say(
      (navigator.onLine ? '저장한 바다를 못 불러왔어요.' : '인터넷이 끊겨서 저장한 바다를 못 불러왔어요.') +
        ' 대신 이번 주 두 바다를 보여 드려요.',
      true,
    );
  } finally {
    clearTimeout(slow);
  }
}
$('#both')?.addEventListener('click', () => {
  store.del('sea');
  location.reload();
});

/* ---------- 자료가 오래됐을 때 ---------- */

const old = $('#old');
if (data && old) {
  // 새 측정 주는 일요일 새벽에 끝난다. 이틀이 더 지나도 새 주가 없으면 알린다.
  const late = today() >= addDays(data.week, 9);
  const stale = data.built !== today();
  old.hidden = !late && !stale;
  old.textContent =
    (late ? `새로 나온 답을 아직 못 받아서 ${weekLabel(data.week)} 답을 보여 드려요. ` : '') +
    (stale ? `아래 물때는 ${dayLabel(data.built)} 기준이에요.` : '');
}
addEventListener('offline', () => say('인터넷이 끊겼어요. 보던 물은 계속 볼 수 있어요.', true));
addEventListener('online', () => say('다시 연결됐어요.'));

if (seas.length) {
  restart();
  day();
  requestAnimationFrame(frame);
  const saved = document.body.dataset.page === 'home' && store.get('sea');
  if (saved) openSaved(saved);
}
