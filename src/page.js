// 차오르는 화면. 본문은 이미 HTML에 있고, 여기서는 물을 움직이고 고른 것에 맞춰 숫자를 바꾼다.
import {
  PHONE_CM, addDays, dayLabel, duration, fastest, fromNow, ics, kstDate, kstTime, risen, tideEvents, weekLabel, weekday,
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
  slider.addEventListener('input', () => root.style.setProperty('--cm', slider.value + 'px'));
  slider.addEventListener('change', () =>
    say(store.set('cm', slider.value) ? '이 화면의 크기로 저장했습니다.' : '이 브라우저에서는 저장할 수 없어 지금 화면에만 맞췄습니다.'));
}

/* ---------- 물 ---------- */

const today = () => kstDate(Date.now());
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const FAST = 60;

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
let speed = 1;
let sped = false; // 빨리 보기를 눌러 실제 시계와 어긋난 상태
let before = performance.now();
let drawn = 0;

const cm = () => PHONE_CM * view.phones;

function restart() {
  shown = 0;
  speed = 1;
  sped = false;
  before = performance.now();
  say('');
  seas.forEach((sea, i) => {
    const p = (sea.plan = view.mode === 'now' ? fromNow(sea.events, Date.now(), cm()) : fastest(sea.events, view.date, cm()));
    $('.big', cols[i]).textContent = !p ? '예보 없음' : p.minutes === null ? '잠기지 않음' : duration(p.minutes);
    $('.sub', cols[i]).textContent = !p
      ? '이 날짜의 조석예보를 받지 못했습니다.'
      : p.minutes === null
        ? `이번 밀물은 ${Math.round(p.range)}cm. 폰 ${view.phones}대 ${cm()}cm에 못 미칩니다.`
        : view.mode === 'fast'
          ? `${view.date === today() ? '오늘' : dayLabel(view.date)} 가장 빨리 차는 ${kstTime(p.start)}부터 폰 ${view.phones}대 ${cm()}cm까지`
          : `${p.falling ? `지금은 물이 빠지는 중. 다음 저조 ${kstTime(p.start)}` : '지금'}부터 폰 ${view.phones}대 ${cm()}cm까지`;
  });
  $$('.mark').forEach((m) => {
    m.style.setProperty('--n', cm());
    m.textContent = `폰 ${view.phones}대 ${cm()}cm`;
  });
  if (seas.some((s) => !s.plan)) say('이 날짜의 조석예보가 아직 없습니다. 예보를 새로 받아야 합니다. 다른 날짜를 골라 주세요.', true);
  controls();
  draw();
}

function draw() {
  const said = seas.map((sea, i) => {
    const h = sea.plan ? risen(sea.events, sea.plan.start, shown) : 0;
    cols[i].style.setProperty('--h', h.toFixed(4));
    $('.level', cols[i]).textContent = h.toFixed(1) + 'cm';
    return `${seas.length > 1 ? sea.name + ' ' : ''}${h.toFixed(1)}cm`;
  });
  const time = duration(shown / 60000);
  $('.clock').textContent = sped ? `물이 ${time} 동안 찬 높이: ${said.join(', ')}` : `이 화면을 연 지 ${time}. ${said.join(', ')} 찼습니다.`;
}

// 빨리 보기는 가장 늦게 잠기는 쪽까지. 잠기지 않는 바다만 있으면 여섯 시간까지.
const whole = () => (Math.max(0, ...seas.map((s) => s.plan?.minutes ?? 0)) || 360) * 60000;

function frame(now) {
  // 뒤로 간 탭은 프레임이 멈추지만, 돌아오면 흐른 시간을 한꺼번에 더하므로 실제 속도가 유지된다.
  shown += (now - before) * speed;
  before = now;
  if (speed > 1 && shown >= whole()) {
    shown = whole();
    speed = 0;
    controls();
  }
  if (!still || now - drawn > 5000) {
    draw();
    drawn = now;
  }
  requestAnimationFrame(frame);
}

function controls() {
  $$('[data-date]').forEach((b) => b.setAttribute('aria-pressed', view.mode === 'fast' && b.dataset.date === view.date));
  $$('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === view.mode));
  $$('[data-phones]').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.phones === view.phones));
  const fast = $('#fast');
  if (fast) fast.textContent = still ? '다음 높이 보기' : speed === 1 ? '끝까지 빨리 보기' : '실제 속도로';
  const pick = $('#pick');
  if (pick) pick.value = view.date;
  const own = $('#own');
  if (own) own.textContent = store.get('sea') === seas[0]?.id ? '첫 화면에서 빼기' : '첫 화면으로 저장';
}

$('#fast')?.addEventListener('click', () => {
  if (still) {
    // 움직임 줄이기 설정: 움직이지 않고 네 단계의 높이로 나눠 보여 준다.
    const step = whole() / 4;
    shown = sped && shown >= step * 4 ? step : (sped ? Math.round(shown / step) + 1 : 1) * step;
    speed = 0;
    sped = true;
    return draw();
  }
  if (speed !== 1) return restart();
  speed = FAST;
  sped = true;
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

/* ---------- 바다 페이지: 그날의 저조·고조, 알람, 보내기 ---------- */

function day() {
  const box = $('#day');
  if (!box) return;
  const sea = seas[0];
  const list = sea.days[view.date] ?? [];
  $('#dayname').textContent = dayLabel(view.date);
  box.replaceChildren(
    ...list.map((e) => {
      const tr = document.createElement('tr');
      for (const text of [e.type === 'low' ? '저조' : '고조', e.time, e.level + 'cm', '']) tr.insertCell().textContent = text;
      if (e.type === 'low') tr.lastChild.append(alarm(sea, view.date, e.time));
      return tr;
    }),
  );
  if (!list.length) box.insertRow().insertCell().textContent = '이 날짜의 조석예보가 아직 없습니다.';
}

function alarm(sea, date, time) {
  const b = Object.assign(document.createElement('button'), { type: 'button', textContent: '알람 저장' });
  b.setAttribute('aria-label', `${dayLabel(date)} ${time} 저조 알람 저장`);
  b.addEventListener('click', () => {
    const text = ics({
      id: sea.id,
      date,
      time,
      title: `${data.sample ? '[표본 자료] ' : ''}${sea.name} 저조 ${time}`,
      note: `저조 시각입니다. 이때부터 물이 다시 찹니다.\n예보지점 ${sea.obsName}. 예보로 계산한 값이며 현장 안내와 출입 통제를 먼저 따르세요.\n${location.origin}${location.pathname}`,
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }));
    a.download = `${sea.id}-${date}.ics`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    say(`${dayLabel(date)} ${time} 저조 알람 파일을 만들었습니다. 열어서 달력에 넣으세요.`);
  });
  return b;
}
$$('[data-alarm]').forEach((slot) => seas[0] && slot.append(alarm(seas[0], slot.dataset.alarm, slot.dataset.time)));

$('#send')?.addEventListener('click', async () => {
  const sea = seas[0];
  const url = `${location.origin}${location.pathname}?${settings()}`;
  const text =
    `${data.sample ? '[표본 자료] ' : ''}${dayLabel(view.date)} ${sea.name}, 폰 ${view.phones}대 높이까지 ` +
    (sea.plan?.minutes ? duration(sea.plan.minutes) : '차지 않음');
  try {
    if (navigator.share) return await navigator.share({ title: document.title, text, url });
    await navigator.clipboard.writeText(`${text}\n${url}`);
    say('바다, 날짜, 높이가 든 링크를 복사했습니다.');
  } catch (e) {
    if (e.name !== 'AbortError') say(`복사하지 못했습니다. 이 주소를 보내세요: ${url}`, true);
  }
});

$('#own')?.addEventListener('click', () => {
  const { id } = seas[0];
  const had = store.get('sea') === id;
  if (had) store.del('sea');
  else if (!store.set('sea', id)) return say('이 브라우저에서는 저장할 수 없습니다.');
  say(had ? '첫 화면을 원래대로 돌렸습니다.' : '다음에 열 때 이 바다가 첫 화면이 됩니다.');
  controls();
});

/* ---------- 첫 화면: 저장한 바다 ---------- */

async function openSaved(id) {
  const slow = setTimeout(() => say('저장한 바다의 물때를 받는 중입니다. 연결이 느립니다.', true), 3000);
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
    $('blockquote', col).textContent = sea.line;
    $('.from', col).innerHTML = sea.from;
    $('#from').hidden = true;
    seas = [{ ...sea, events: tideEvents(sea.days) }];
    $('#both').hidden = false;
    restart();
  } catch {
    say(
      (navigator.onLine ? '저장한 바다를 받지 못했습니다.' : '연결이 끊겨 저장한 바다를 받지 못했습니다.') +
        ' 대신 이번 주 답에 나온 두 바다를 보여 줍니다.',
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
    (late ? `새 측정 주를 아직 받지 못해 ${weekLabel(data.week)} 자료를 보여 줍니다. ` : '') +
    (stale ? `아래 글의 물때는 ${dayLabel(data.built)} 기준입니다.` : '');
}
addEventListener('offline', () => say('연결이 끊겼습니다. 지금 화면의 물은 계속 볼 수 있습니다.', true));
addEventListener('online', () => say('다시 연결됐습니다.'));

if (seas.length) {
  restart();
  day();
  requestAnimationFrame(frame);
  const saved = document.body.dataset.page === 'home' && store.get('sea');
  if (saved) openSaved(saved);
}
