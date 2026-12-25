// GenRank API 읽기. 받은 응답은 cache/에 저장하고 다시 부르지 않는다(문서: "Keep what you read").
// 직접 실행하면(node src/genrank.mjs) 새로 끝난 측정 주를 받아 data/weeks/에 저장한다.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { digest, looksLikeSea, nameTable, weekday, kstDate } from './lib.mjs';

const BASE = 'https://www.genrank.com/api/v2';
const ROOT = new URL('..', import.meta.url);
const CACHE = new URL('cache/', ROOT);
const WEEKS = new URL('data/weeks/', ROOT);

const env = await readFile(new URL('.env', ROOT), 'utf8').catch(() => '');
const KEY = process.env.GENRANK_API_KEY ?? env.match(/^GENRANK_API_KEY=(.+)$/m)?.[1].trim();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;
export let calls = 0;

export async function get(path, { fresh = false, retry = true } = {}) {
  const file = new URL(path.replace(/[^\w.-]+/g, '_') + '.json', CACHE);
  if (!fresh) {
    const hit = await readFile(file, 'utf8').catch(() => null);
    if (hit) return JSON.parse(hit);
  }
  if (!KEY) throw new Error('GENRANK_API_KEY가 없습니다 (.env 또는 환경 변수)');
  // 참가 한도는 분당 30건, 일요일(한국 시각)은 분당 10건.
  const gap = weekday(kstDate(Date.now())) === 0 ? 7000 : 2500;
  await sleep(Math.max(0, last + gap - Date.now()));
  last = Date.now();
  calls++;
  const res = await fetch(BASE + path, { headers: { Authorization: `Bearer ${KEY}` } });
  const text = await res.text();
  if (!res.ok) {
    // 분당 한도나 잠깐의 장애면 알려 준 시간만큼 한 번만 기다린다. 하루·한 달 한도는 기다리지 않고 멈춘다.
    const wait = Number(res.headers.get('retry-after'));
    if (retry && wait > 0 && wait <= 120 && [429, 503].includes(res.status)) {
      await sleep(wait * 1000);
      return get(path, { fresh, retry: false });
    }
    throw Object.assign(new Error(`${res.status} ${path}: ${text.slice(0, 300)}`), { status: res.status });
  }
  await mkdir(CACHE, { recursive: true });
  await writeFile(file, text);
  return JSON.parse(text);
}

const CATEGORIES = ['places-travel-beaches', 'places-travel-islands', 'places-travel-attractions'];
const QUESTIONS = [
  'beaches-families-ko',
  'travel-beaches-best-general',
  'travel-beaches-best-general-2',
  'travel-islands-best-general',
  'islands-visit-ko',
  'travel-attractions-best-general',
  'attractions-families-ko',
  'travel-attractions-best-general-4',
];

export async function collect(week, find, load = get) {
  const out = { week, questions: [], models: {}, answers: [] };
  for (const slug of QUESTIONS) {
    let d;
    try {
      d = await load(`/questions/${slug}/results?language=ko&week=${week}`);
    } catch (e) {
      if (e.status !== 404) throw e; // 그 주에 재지 않은 질문만 건너뛴다
      console.log(`${week} ${slug}: 재지 않은 주`);
      continue;
    }
    // 질문이 교체되면 다른 질문의 답이 온다. 이미 받는 질문일 수 있어 두 번 세지 않도록 건너뛴다.
    if (d.question.slug !== slug) {
      console.log(`${week} ${slug}: ${d.question.slug} 질문의 답이 와서 건너뜀`);
      continue;
    }
    out.questions.push({ slug, text: d.question.text });
    for (const m of d.models) out.models[m.model_id] = m.name;
    out.answers.push(...digest(d, find));
  }
  if (!out.answers.length) throw new Error(`${week}: 받은 답이 없습니다`);
  return out;
}

async function saveWeek(week, find) {
  const out = await collect(week, find);
  await mkdir(WEEKS, { recursive: true });
  await writeFile(new URL(`${week}.json`, WEEKS), JSON.stringify(out, null, 1) + '\n');
  const unknown = new Set(out.answers.flatMap((a) => a.seas.map((s) => s.name)).filter((n) => !find(n) && looksLikeSea(n)));
  console.log(`${week}: 질문 ${out.questions.length}개, 답 ${out.answers.length}개. 표에 없는 이름 ${unknown.size}개`);
  if (unknown.size) console.log('  ' + [...unknown].join(', '));
}

// --all: 캐시에 있는 주를 모두 다시 정리한다(places.json이나 lib를 고친 뒤). --from=날짜: 그 주부터 받는다.
async function main(args) {
  const places = JSON.parse(await readFile(new URL('places.json', ROOT), 'utf8'));
  const find = nameTable(places);
  const have = new Set((await readdir(WEEKS).catch(() => [])).map((f) => f.slice(0, 10)));
  const from = args.find((a) => a.startsWith('--from='))?.slice(7);
  let weeks;
  if (args.includes('--all')) weeks = [...have];
  else {
    const { runs } = await get(`/runs?language=ko${from ? '&weeks=26' : ''}`, { fresh: true });
    weeks = runs
      .filter((r) => r.scope === 'national' && r.status === 'completed' && r.week_start >= (from ?? [...have].sort().at(-1) ?? ''))
      .map((r) => r.week_start)
      .filter((w) => !have.has(w));
    if (weeks.length) {
      for (const key of CATEGORIES) {
        const { questions } = await get(`/categories/${key}/questions?language=ko`, { fresh: true });
        for (const q of questions)
          if (QUESTIONS.includes(q.slug) && q.status !== 'active')
            console.log(`주의: ${q.slug} 질문이 ${q.status} 상태입니다. 바뀐 질문: ${q.replaced_by ?? '없음'}`);
      }
    }
  }
  for (const week of weeks.sort()) await saveWeek(week, find);
  console.log(`받은 주 ${weeks.length}개, API 호출 ${calls}건`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
