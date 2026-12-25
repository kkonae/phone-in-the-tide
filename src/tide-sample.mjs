// 화면 개발용 물때 표본 만들기. 실제 예보가 아니다. 실행: node src/tide-sample.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const ROOT = new URL('..', import.meta.url);
const OUT = new URL('data/tide-sample/', ROOT);
const MIN = 60e3;
const HALF = (12 * 60 + 25) / 2; // 고조에서 저조까지 분
const START = Date.UTC(2026, 11, 25); // KST 시각을 UTC 칸에 넣어 계산한다
const END = Date.UTC(2027, 1, 1);

// 지점: [대조 반조차 = M2+S2 진폭 cm, 평균해수면 cm]
// 출처: 국립해양조사원 예측조위 기준항 조화상수(data.go.kr 15145395). 표에 없는 지점은 가장 가까운 기준항 값.
const TIDES = {
  DT_0004: [93, 133],
  DT_0005: [56, 62],
  DT_0006: [8, 17],
  DT_0007: [194, 247],
  DT_0008: [378, 446],
  DT_0011: [5, 13], // 후포: DT_0039 값 (25km)
  DT_0016: [133, 165],
  DT_0022: [91, 128],
  DT_0023: [100, 142],
  DT_0025: [317, 378],
  DT_0027: [145, 191],
  DT_0029: [86, 102],
  DT_0043: [367, 433],
  DT_0048: [9, 19],
  DT_0051: [299, 360],
  DT_0052: [391, 458],
  DT_0057: [8, 17],
  DT_0065: [322, 387], // 덕적도: DT_0038 값 (15km)
  DT_0066: [278, 336], // 향화도: DT_0003 값 (29km)
  DT_0067: [292, 354], // 안흥: DT_0034 값 (0km)
  DT_0091: [23, 29], // 포항: DT_0020 값 (61km)
  DT_0093: [391, 458], // 소무의도: DT_0052 값 (13km)
  SO_0326: [130, 159], // 미조항: DT_0061 값 (24km)
  SO_0540: [8, 17], // 호산항: DT_0057 값 (40km)
  SO_0547: [299, 359], // 말도: DT_0018 값 (26km)
  SO_0550: [145, 187], // 나로도: DT_0026 값 (10km)
  SO_0553: [56, 62], // 해운대: DT_0005 값 (16km)
  SO_0554: [399, 467], // 영종왕산: DT_0001 값 (21km)
  SO_0562: [367, 433], // 승봉도: DT_0043 값 (14km)
  SO_0564: [378, 446], // 국화도: DT_0008 값 (17km)
  SO_0568: [133, 165], // 백야도: DT_0016 값 (18km)
  SO_0571: [78, 90], // 거제외포: DT_0019 값 (13km)
  SO_0573: [23, 29], // 양포항: DT_0020 값 (44km)
  SO_0574: [292, 354], // 백사장항: DT_0034 값 (19km)
  SO_0581: [23, 29], // 강양항: DT_0020 값 (13km)
  SO_0631: [194, 247], // 암태도: DT_0007 값 (29km)
  SO_0699: [292, 354], // 천리포항: DT_0034 값 (15km)
  SO_0703: [145, 191], // 땅끝항: DT_0027 값 (21km)
  SO_0706: [145, 191], // 청산도: DT_0027 값 (17km)
  SO_0709: [133, 165], // 두문포: DT_0016 값 (12km)
  SO_0712: [107, 131], // 능양항: DT_0014 값 (17km)
  SO_0731: [9, 19], // 대진항: DT_0012 값 (36km)
  SO_0732: [9, 19], // 남애항: DT_0048 값 (32km)
  SO_0733: [8, 17], // 강릉항: DT_0006 값 (29km)
  SO_0734: [8, 17], // 궁촌항: DT_0057 값 (22km)
  SO_0735: [5, 13], // 죽변항: DT_0039 값 (46km)
  SO_0736: [5, 13], // 축산항: DT_0039 값 (34km)
  SO_0740: [119, 165], // 보옥항: DT_0021 값 (27km)
  SO_0752: [194, 247], // 검산항: DT_0007 값 (35km)
  SO_0760: [5, 13], // 오산항: DT_0039 값 (34km)
  SO_0761: [145, 187], // 녹동항: DT_0026 값 (20km)
  SO_1256: [283, 334], // 어류정항: DT_0032 값 (19km)
  SO_1260: [317, 378], // 방포항: DT_0025 값 (18km)
  SO_1261: [299, 360], // 무창포항: DT_0051 값 (14km)
  SO_1262: [271, 329], // 격포항: DT_0030 값 (15km)
  SO_1263: [278, 336], // 구시포항: DT_0003 값 (2km)
  SO_1264: [278, 336], // 계마항: DT_0003 값 (4km)
  SO_1266: [145, 187], // 남열항: DT_0026 값 (17km)
  SO_1268: [378, 446], // 궁평항: DT_0008 값 (9km)
  SO_1270: [350, 417], // 삼길포항: DT_0017 값 (9km)
  SO_1271: [292, 354], // 어은돌항: DT_0034 값 (8km)
  SO_1272: [56, 62], // 다대포항: DT_0005 값 (7km)
  SO_1273: [8, 17], // 장호항: DT_0057 값 (28km)
  SO_1274: [9, 19], // 거진항: DT_0012 값 (29km)
  SO_1275: [9, 19], // 공현진항: DT_0012 값 (18km)
  SO_1276: [9, 19], // 아야진항: DT_0012 값 (8km)
  SO_1277: [100, 142], // 화순항: DT_0023 값 (8km)
  SO_1280: [8, 17], // 덕산항: DT_0057 값 (16km)
  SO_1283: [8, 17], // 사천진항: DT_0006 값 (42km)
  SO_1284: [5, 13], // 월포리: DT_0039 값 (65km)
  SO_1285: [5, 13], // 구계항: DT_0039 값 (55km)
  SO_1286: [5, 13], // 영덕대진항: DT_0039 값 (32km)
  SO_1287: [5, 13], // 구산항: DT_0039 값 (24km)
  SO_1288: [9, 19], // 기사문항: DT_0048 값 (24km)
  SO_1289: [8, 17], // 삼척항: DT_0057 값 (8km)
};

const places = JSON.parse(await readFile(new URL('places.json', ROOT), 'utf8'));
const stations = new Map(places.filter((p) => p.obsCode).map((p) => [p.obsCode, p.obsName]));
await mkdir(OUT, { recursive: true });

for (const [obsCode, obsName] of stations) {
  if (!TIDES[obsCode]) throw new Error(`TIDES에 ${obsCode} ${obsName} 값이 없습니다`);
  const [amp, msl] = TIDES[obsCode];
  const days = {};
  for (let i = 0; ; i++) {
    const t = START + Math.round((90 + i * HALF)) * MIN;
    if (t >= END) break;
    const [date, clock] = new Date(t).toISOString().split('T');
    const high = i % 2 === 0;
    (days[date] ??= []).push({ time: clock.slice(0, 5), level: high ? msl + amp : msl - amp, type: high ? 'high' : 'low' });
  }
  await writeFile(new URL(`${obsCode}.json`, OUT), JSON.stringify({ obsCode, obsName, sample: true, days }));
}
console.log(`표본 ${stations.size}곳`);
