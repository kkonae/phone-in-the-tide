// 국립해양조사원 조석예보(고, 저조) 받기. 실행: node src/tide.mjs [시작일] [끝일]
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const ROOT = new URL('..', import.meta.url);
const OUT = new URL('data/tide/', ROOT);
const API = 'https://apis.data.go.kr/1192136/tideFcstHghLw/GetTideFcstHghLwApiService';

// 주소, 항목명, predcDt 표기("2025-11-26 00:47"), extrSe 값의 뜻은 공공데이터포털 15156018 활용가이드(261106)로 확인함.
// JSON 응답은 2026-12-25 실제 호출로 확인함: 바깥 response 없이 { header, body: { items: { item: [...] } } }.
const unwrap = (json) => (json.response ?? json).body?.items?.item;
const DATE_TIME = /^(\d{4})\D?(\d\d)\D?(\d\d)\D*(\d\d):?(\d\d)/;
const TYPE = { 1: 'high', 2: 'low', 3: 'high', 4: 'low' }; // 오전 고조, 오전 저조, 오후 고조, 오후 저조

/** 하루치 응답(JSON 문자열)을 [{time, level, type}]로. 비었거나 읽을 수 없으면 오류. */
export function parseTide(text, date) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`JSON이 아닌 응답: ${text.slice(0, 200)}`);
  }
  const items = [unwrap(json) ?? []].flat();
  const tides = items.flatMap((it) => {
    const m = DATE_TIME.exec(it.predcDt);
    const level = Math.round(parseFloat(it.predcTdlvVl));
    const type = TYPE[it.extrSe];
    if (!m || !type || Number.isNaN(level)) throw new Error(`읽을 수 없는 항목: ${JSON.stringify(it)}`);
    return `${m[1]}-${m[2]}-${m[3]}` === date ? [{ time: `${m[4]}:${m[5]}`, level, type }] : [];
  });
  if (!tides.length) {
    const { resultCode, resultMsg } = (json.response ?? json).header ?? {};
    throw new Error(`${date} 자료 없음 (결과코드 ${resultCode}, ${resultMsg})`);
  }
  return tides.sort((a, b) => a.time.localeCompare(b.time));
}

async function main() {
  const env = await readFile(new URL('.env', ROOT), 'utf8').catch(() => '');
  const raw = env.match(/^DATA_GO_KR_KEY=(.+)$/m)?.[1].trim() || process.env.DATA_GO_KR_KEY;
  if (!raw) {
    console.error('DATA_GO_KR_KEY가 없습니다: data.go.kr/data/15156018 활용신청 후 받은 인증키를 .env에 DATA_GO_KR_KEY=... 로 넣어 주세요.');
    process.exit(1);
  }
  const key = raw.includes('%') ? decodeURIComponent(raw) : raw; // 포털의 Encoding 키도 받는다

  const [from = '2027-01-01', to = '2027-03-31'] = process.argv.slice(2);
  const dates = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86400e3) dates.push(new Date(t).toISOString().slice(0, 10));
  if (!dates.length) {
    console.error('기간이 잘못되었습니다. 예: node src/tide.mjs 2027-01-01 2027-03-31');
    process.exit(1);
  }

  const places = JSON.parse(await readFile(new URL('places.json', ROOT), 'utf8'));
  const stations = new Map(places.filter((p) => p.obsCode).map((p) => [p.obsCode, p.obsName]));
  await mkdir(OUT, { recursive: true });
  let failed = 0;
  let stop = false;

  for (const [obsCode, obsName] of stations) {
    const file = new URL(`${obsCode}.json`, OUT);
    const old = await readFile(file, 'utf8').catch((e) => {
      if (e.code !== 'ENOENT') throw e;
    });
    const days = old ? JSON.parse(old).days : {};
    let got = 0;
    for (const date of dates) {
      if (days[date]) continue;
      try {
        const q = new URLSearchParams({ serviceKey: key, obsCode, reqDate: date.replaceAll('-', ''), type: 'json' });
        const res = await fetch(`${API}?${q}`, { signal: AbortSignal.timeout(30_000) });
        const text = await res.text();
        // 키 거절과 한도 초과는 나머지도 모두 실패하므로 여기서 멈춘다.
        stop = [401, 403, 429].includes(res.status);
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
        days[date] = parseTide(text, date);
        got++;
      } catch (e) {
        failed++;
        console.error(`실패 ${obsCode} ${obsName} ${date}: ${e.message}`.replaceAll(key, '***'));
        if (stop) break;
      }
    }
    if (got) {
      const sorted = Object.fromEntries(Object.entries(days).sort(([a], [b]) => a.localeCompare(b)));
      await writeFile(file, JSON.stringify({ obsCode, obsName, sample: false, days: sorted }));
    }
    console.log(`${obsCode} ${obsName}: 새로 받음 ${got}일`);
    if (stop) {
      console.error('키가 거절되었거나 하루 한도를 넘어 멈춥니다. 다시 실행하면 이어서 받습니다.');
      break;
    }
  }
  console.log(`끝. 실패 ${failed}건`);
  if (failed) process.exitCode = 1;
}

if (import.meta.main) await main();
