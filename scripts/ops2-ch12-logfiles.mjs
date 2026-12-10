// 챔버12 로그 파일(기록 > 로그 파일 — 장비 프로그램(v1)이 NAS 에 남긴 공정 로그) 읽기 모듈 검사 — npm run ops2:ch12-logfiles
// lib/ops2/ch12/logfiles(core·store)를 esbuild 로 묶어(read-excel-file 은 밖) 그대로 부른다. fixture 는 scripts/fixtures/ch12-logs/root
// (정본 v1 코드로 만든 CSV·엑셀 + 상세 txt·log 표본 — make_fixture.py). 원본을 바꾸는 경우는 임시 폴더에 복사해서 한다.
//  1) 읽기: 전체 요약 CSV·성공 요약 엑셀(두 시트)·상세 폴더 3곳(점 이름 파일은 구간마다 하나)
//  2) 찾기 규칙: CH1·CH2 는 전체 요약 줄·성공 요약 Main Process 줄을 한 시간 줄에(줄마다 시각 범위 — 분 단위 줄은 [t, t+59.999초])
//     경계 시각(범위 끝+2초 포함·앞 줄 범위 끝+2초 제외)·겹치는 줄은 같은 파일·없음·점 이름 구간·Plasma Cleaning(앞 줄 < 파일 ≤ 그 줄, 같은 채널)
//     + 옛 기록(legacy/ — 분 단위 CSV·옛 상세 파일 이름) — 표로 출력
//  2b) 옛 이름 파일 3,000개 폴더: 목록을 읽을 때 파일 내용 읽기 0번(이름에 시각이 있으면 읽지 않는다)
//  2c) 줄 강조: 이름=값 은 낱말로 치지 않음·정지/stop 은 경고 아님·WARN 으로 시작하면 경고
//  3) 엑셀 날짜: 벽시계 그대로(초 반올림), 시간대(TZ) 를 바꿔 돌려도 같은 값
//  4) 머리글 이름 기준: 열 순서를 바꾸고 새 열을 끼운 CSV·엑셀(variants/)에서 같은 결과
//  5) 상세 내용: 2 MB 까지 통째·넘으면 끝 2 MB + 생략, 원본 내려받기, 앞·뒤 파일
//  6) 경로 차단(규칙 밖 이름·폴더 밖 링크)·폴더 없음·권한 없음·깨진 파일(직전 정상 값 유지)
//  7) 비고(note.ts·store — 메모리 저장소로): 후보 키(줄 키 먼저)·읽기 순서·옮겨 쓰기·먼저 고친 경우·빈 글 삭제·길이·규칙 밖 값 거부·
//     시각 글이 다른 CSV·엑셀 줄의 같은 비고·비고 검색·파일이 나중에 생긴 줄·목록 한 번에 DB 한 번·표가 없을 때 로그는 그대로,
//     주인 찾기(①앞의 요약 줄 없는 파일로 이어진 줄 ②파일만 있는 공정 ③CSV 의 초가 사라짐 ④상세 파일이 지워짐 ⑤범위에 두 공정
//     ⑥주인 없는 비고 ⑦범위로 찾은 비고를 먼저 고친 경우) — 표로 출력
// 다른 것이 하나라도 있으면 exit 1.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync, promises as fsp } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as esbuild from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIX = join(root, "scripts", "fixtures", "ch12-logs");
const cache = join(root, "node_modules", ".cache", "ops2-ch12-logfiles");
mkdirSync(cache, { recursive: true });
const OUT = join(cache, "store.mjs");

const probe = process.argv.indexOf("--tz-probe");
if (probe < 0) {
  await esbuild.build({
    stdin: { resolveDir: root, loader: "ts", contents: `export * from "./lib/ops2/ch12/logfiles/store"; export * as __core from "./lib/ops2/ch12/logfiles/core"; export * as __note from "./lib/ops2/ch12/logfiles/note";` },
    bundle: true, platform: "node", format: "esm", outfile: OUT, external: ["read-excel-file", "read-excel-file/*"], logLevel: "error",
  });
}
const S = await import(pathToFileURL(OUT).href + `?t=${Date.now()}`);

// 시간대 확인용 자식 — 엑셀·CSV 시각만 찍는다
if (probe >= 0) {
  process.env.CH12_LOG_ROOT = process.argv[probe + 1];
  const a = await S.listView("success", "ch2", {}, 1, 50), b = await S.listView("success", "pc", {}, 1, 50), c = await S.listView("all", "ch1", {}, 1, 50);
  console.log(JSON.stringify([...a.rows, ...b.rows, ...c.rows].map((r) => r.time)));
  process.exit(0);
}

const R = [];
const check = (name, cond, got) => R.push({ name, ok: !!cond, got });
const tmp = mkdtempSync(join(tmpdir(), "ch12-logs-"));
const copyRoot = (name) => { const d = join(tmp, name); cpSync(join(FIX, "root"), d, { recursive: true }); return d; };
const pointTo = (d) => { process.env.CH12_LOG_ROOT = d; S.clearCaches(); };
const ids = (r) => r.rows.map((x) => [x.time, x.name, x.file?.id ?? null]);
const byKey = (rows, time, name, i = 0) => rows.filter((r) => r.time === time && r.name === name)[i];

// ───────── 1) 읽기 ─────────
const A = copyRoot("a");
pointTo(A);
const all1 = await S.listView("all", "ch1", {}, 1, 50), all2 = await S.listView("all", "ch2", {}, 1, 50);
check("읽기: 전체 요약 CH1 8줄·CH2 3줄, 최신순, 상태 ok", all1.total === 8 && all2.total === 3 && all1.rows[0].time === "2026-11-02 14:00:00"
  && all1.rows.at(-1).time === "2026-11-02 09:00:00" && all1.sources.every((s) => s.state === "ok"), { t1: all1.total, t2: all2.total, s: all1.sources });
check("읽기: CSV 머리글 이름 그대로·파일 순서(CH2 는 히터·두께 열까지)", all1.columns[0].name === "Timestamp" && all1.columns.length === 36
  && all2.columns.some((c) => c.name === "Heater: SV") && all2.columns.some((c) => c.name === "Thickness: Factor Source"), all2.columns.length);
const suc1 = await S.listView("success", "ch1", {}, 1, 50), suc2 = await S.listView("success", "ch2", {}, 1, 50), sucPc = await S.listView("success", "pc", {}, 1, 50);
check("읽기: 성공 요약 Main Process CH1 4줄·CH2 3줄(파워 2개 공정은 같은 시각 2줄)·Plasma Cleaning 두 파일 합쳐 4줄",
  suc1.total === 4 && suc2.total === 3 && sucPc.total === 4 && suc2.rows.filter((r) => r.name === "DCP+RF mix").length === 2,
  { s1: suc1.total, s2: suc2.total, pc: sucPc.total });
check("읽기: 엑셀 머리 1~3행 — 묶음·열 이름·단위", suc1.columns[0].name === "날짜" && suc1.columns[0].group === "기본 정보"
  && suc1.columns.find((c) => c.name === "Avg Pressure")?.unit === "mTorr" && suc1.columns.find((c) => c.name === "Avg Pressure")?.group === "Main Process"
  && sucPc.columns[0].name === "챔버", suc1.columns.slice(0, 3));
const two = suc2.rows.filter((r) => r.name === "DCP+RF mix").map((r) => r.core.power).sort();
check("핵심 열: 파워 2개 줄은 줄마다 그 파워(DC Pulse·RF), 가스·타겟·시간·압력", two[0].startsWith("DC Pulse 100 W") && two[1].startsWith("RF 200 W")
  && byKey(all1.rows, "2026-11-02 09:00:00", "Ar 20").core.gas.startsWith("Ar 20.20") && byKey(all1.rows, "2026-11-02 09:00:00", "Ar 20").core.target === "Ti"
  && byKey(all1.rows, "2026-11-02 09:00:00", "Ar 20").core.dur === "10.0 min" && byKey(all1.rows, "2026-11-02 09:00:00", "Ar 20").core.pressure === "5.0200 mTorr"
  && byKey(all1.rows, "2026-11-02 09:00:00", "Ar 20").core.power === "RF Pulse 120.00 W", { two, core: byKey(all1.rows, "2026-11-02 09:00:00", "Ar 20").core });
const f1 = await S.listView("files", "ch1", {}, 1, 50), f2 = await S.listView("files", "ch2", {}, 1, 50), fpc = await S.listView("files", "pc", {}, 1, 50);
check("읽기: 상세 파일 CH1 7(점 이름 파일 1개 → 구간 2)·CH2 3·PC 5, 최신순", f1.total === 7 && f2.total === 3 && fpc.total === 5
  && f1.rows.filter((r) => r.file.id.startsWith("ch1/CH1_Ar20_O2_1.txt#")).length === 2 && f1.rows[0].time === "2026-11-02 14:00:00.700",
  ids(f1));

// ───────── 2) 찾기 규칙 ─────────
const TABLE = [];
const want = (label, rule, got, exp) => { TABLE.push({ label, rule, exp: exp ?? "없음", got: got ?? "없음", ok: (got ?? null) === (exp ?? null) }); };
const fileOf = (rows, time, name, i = 0) => byKey(rows, time, name, i)?.file?.id ?? null;
want("CH1 09:00 Ar 20", "전체 요약", fileOf(all1.rows, "2026-11-02 09:00:00", "Ar 20"), "ch1/CH1_Ar_20_20261102_090001_234.txt");
want("CH1 10:00 Si 35W(파일 10:00:02.000 = 줄+2초)", "전체 요약 — 위 경계 포함", fileOf(all1.rows, "2026-11-02 10:00:00", "Si 35W"), "ch1/CH1_Si_35W_20261102_100002_000.txt");
want("CH1 10:30 Ti 100W(앞 줄+2초 = 10:00:02.000 파일 제외)", "전체 요약 — 아래 경계 제외", fileOf(all1.rows, "2026-11-02 10:30:00", "Ti 100W"), "ch1/CH1_Ti_100W_20261102_103000_800.txt");
want("CH1 10:45 No file run(STOP)", "전체 요약 — 없음", fileOf(all1.rows, "2026-11-02 10:45:00", "No file run"), null);
want("CH1 11:00 Ar20_O2_1.5", "전체 요약 — 점 이름 구간 1", fileOf(all1.rows, "2026-11-02 11:00:00", "Ar20_O2_1.5"), "ch1/CH1_Ar20_O2_1.txt#1");
want("CH1 12:00 Ar20_O2_1.5(FAIL)", "전체 요약 — 점 이름 구간 2", fileOf(all1.rows, "2026-11-02 12:00:00", "Ar20_O2_1.5"), "ch1/CH1_Ar20_O2_1.txt#2");
want("CH1 13:00 Cu 50W(실패 줄만 있는 파일)", "전체 요약", fileOf(all1.rows, "2026-11-02 13:00:00", "Cu 50W"), "ch1/CH1_Cu_50W_20261102_130000_400.txt");
want("CH2 09:00 DCP+RF mix", "전체 요약", fileOf(all2.rows, "2026-11-03 09:00:00", "DCP+RF mix"), "ch2/CH2_DCP+RF_mix_20261103_090000_300.txt");
want("CH2 10:00 한글 공정(파일 10:00:01.000)", "전체 요약", fileOf(all2.rows, "2026-11-03 10:00:00", "한글 공정"), "ch2/CH2_한글_공정_20261103_100001_000.txt");
want("성공 CH1 09:00 Ar 20", "Main Process — 같은 이름 SUCCESS", fileOf(suc1.rows, "2026-11-02 09:00:00", "Ar 20"), "ch1/CH1_Ar_20_20261102_090001_234.txt");
want("성공 CH1 14:20 Ar 20(끝 시각 줄 — 실제 0건)", "한 시간 줄 — (14:00 줄+2초, 14:20+2초] 파일 없음", fileOf(suc1.rows, "2026-11-02 14:20:00", "Ar 20"), null);
want("성공 CH1 11:00 Ar20_O2_1.5", "한 시간 줄 — 시각으로 구간 1(FAIL 구간 2 아님)", fileOf(suc1.rows, "2026-11-02 11:00:00", "Ar20_O2_1.5"), "ch1/CH1_Ar20_O2_1.txt#1");
want("성공 CH2 09:00 DCP+RF mix 1·2줄", "한 시간 줄 — 파워 2줄·CSV 줄 같은 시각 → 같은 파일", [fileOf(suc2.rows, "2026-11-03 09:00:00", "DCP+RF mix", 0), fileOf(suc2.rows, "2026-11-03 09:00:00", "DCP+RF mix", 1)].join(" "),
  "ch2/CH2_DCP+RF_mix_20261103_090000_300.txt ch2/CH2_DCP+RF_mix_20261103_090000_300.txt");
const pcOf = (ch, time) => sucPc.rows.find((r) => r.ch === ch && r.time === time)?.file?.id ?? null;
want("PC CH1 15:10(끝)", "PC — (−, 15:10] 가장 늦은 CH1 파일", pcOf(1, "2026-11-02 15:10:00"), "pc/PC_20261102_150000_CH1.log");
want("PC CH1 17:00(끝)", "PC — (15:10, 17:00] CH1 파일 없음", pcOf(1, "2026-11-02 17:00:00"), null);
want("PC CH2 13:00(끝, 파일 12:50·13:00)", "PC — 위 경계 포함·가장 늦은 것", pcOf(2, "2026-11-03 13:00:00"), "pc/PC_20261103_130000_CH2.log");
want("PC CH2 14:00(끝, 13:00 파일·CH1 13:35 파일)", "PC — 아래 경계 제외·다른 채널 제외", pcOf(2, "2026-11-03 14:00:00"), "pc/PC_20261103_133000_CH2.log");
// 합성 경계(순수 함수)
const T0 = Date.UTC(2026, 0, 1, 10, 0, 0);
const row = (key, t, name = "x", result = "SUCCESS", ch = 1, end = t) => ({ key, i: 0, ch, t, end, time: "", name, result, values: [] });
const fil = (id, t, ch = 1) => ({ id, src: ch === 1 ? "ch1" : "ch2", ch, file: id, seg: null, t, name: "" });
const m1 = S.__core.matchRows([row("r0", T0), row("r1", T0 + 1_800_000)],
  [fil("early", T0 - 3_600_000), fil("hi0", T0 + 2000), fil("beyond1", T0 + 1_800_000 + 2001)]);
want("합성 첫 줄(앞 줄 없음)", "전체 요약 — 위 경계 포함·가장 늦은 것", m1.get("r0")?.id, "hi0");
want("합성 둘째 줄(파일이 앞 줄+2초와 같음·줄+2초+1ms)", "전체 요약 — 경계 밖 둘 다 제외", m1.get("r1")?.id ?? null, null);
const m2 = S.__core.matchPc([row("p0", T0, "pc", "SUCCESS", 2), row("p1", T0 + 3_600_000, "pc", "SUCCESS", 2)],
  [fil("eq", T0, 2), fil("mid", T0 + 1_800_000, 2), fil("other", T0 + 2_000_000, 1), fil("end", T0 + 3_600_000, 2), fil("after", T0 + 3_600_001, 2)]);
want("합성 PC 첫 줄(파일 = 끝 시각)", "PC — 위 경계 포함", m2.get("p0")?.id, "eq");
want("합성 PC 둘째 줄(앞 줄과 같은 시각 파일·끝 시각 파일)", "PC — 아래 제외·위 포함", m2.get("p1")?.id, "end");
const MIN = 60_000;
const m3 = S.__core.matchRows([row("a0", T0, "A", "SUCCESS", 1, T0 + MIN - 1), row("x0", T0 + 21_000, "B"), row("b0", T0 + 10 * MIN, "C", "SUCCESS", 1, T0 + 11 * MIN - 1)],
  [fil("F0", T0 + 19_000), fil("F1", T0 + 10 * MIN + 59_000), fil("F2", T0 + 11 * MIN + 1_000)]);
want("합성 분 단위 줄 [10:00, 10:00:59.999]·초 단위 줄 10:00:21(겹침)", "한 시간 줄 — 겹치는 줄은 서로 앞 줄 아님 → 같은 파일", `${m3.get("a0")?.id} ${m3.get("x0")?.id}`, "F0 F0");
want("합성 분 단위 줄 10:10(파일 10:10:59·10:11:01)", "한 시간 줄 — 범위 끝+2초 포함", m3.get("b0")?.id, "F2");
want("합성 이름이 달라도", "한 시간 줄 — 이름은 보지 않음", S.__core.matchRows([row("n0", T0, "다른 이름")], [fil("G", T0 + 1000)]).get("n0")?.id, "G");

// 옛 기록(legacy/ — 분 단위 CSV·옛 상세 파일 이름). root 위에 덮지 않고 따로 읽는다
const L = join(tmp, "legacy");
cpSync(join(FIX, "legacy"), L, { recursive: true });
pointTo(L);
const lall = await S.listView("all", "ch1", {}, 1, 50), lsuc = await S.listView("success", "ch1", {}, 1, 50), lf = await S.listView("files", "ch1", {}, 1, 50);
const lfile = (rows, time, name, i = 0) => fileOf(rows, time, name, i)?.replace("ch1/", "") ?? null;
want("옛 '2025-10-31 9:57'(파일 083000·095712)", "분 단위 — [9:57:00, 9:58:01.999]", lfile(lall.rows, "2025-10-31 09:57", "Beta 5W"), "CH1_Beta_5W_20251031_095712.txt");
want("옛 '2025-10-31 8:30'", "분 단위 — ms 없는 이름", lfile(lall.rows, "2025-10-31 08:30", "Alpha"), "CH1_Alpha_20251031_083000.txt");
want("옛 CSV '21:07'(파일 195532·210719)", "분 단위 CSV 줄", lfile(lall.rows, "2025-11-04 21:07", "Gamma"), "CH1_Gamma_20251104_210719.txt");
want("옛 엑셀 21:07:21(같은 공정)", "엑셀 줄 — CSV 분 단위 줄과 겹침 → 같은 파일", lfile(lsuc.rows, "2025-11-04 21:07:21", "Gamma"), "CH1_Gamma_20251104_210719.txt");
want("옛 CSV '9:50'(파일 095017)", "같은 공정 분 단위 줄", lfile(lall.rows, "2025-11-05 09:50", "Eps"), "CH1_Eps_20251105_095017.txt");
want("옛 CSV '09:50:19'(같은 공정 두 번째 줄)", "같은 공정 초 단위 줄 — 겹침 → 같은 파일", lfile(lall.rows, "2025-11-05 09:50:19", "Eps"), "CH1_Eps_20251105_095017.txt");
want("옛 엑셀 이름이 CSV 와 다른 줄(10:00:05)", "엑셀 — 이름 아닌 시각", `${lfile(lall.rows, "2025-11-06 10:00:05", "Zeta 1")} ${lfile(lsuc.rows, "2025-11-06 10:00:05", "Zeta 1 (renamed)")}`,
  "CH1_Zeta_1_20251106_100003_120.txt CH1_Zeta_1_20251106_100003_120.txt");
want("옛 CSV 에 없는 엑셀 줄(11:00:10)", "엑셀 — 시각으로", lfile(lsuc.rows, "2025-11-07 11:00:10", "Eta"), "CH1_Eta_20251107_110008.txt");
want("옛 '13:40'(STOP, 자기 파일 없음 — 앞 13:20 공정 파일 132011)", "앞 공정 파일을 붙이지 않음", lfile(lall.rows, "2025-11-08 13:40", "Lambda"), null);
want("옛 '1:59'(이름 없는 파일 CH1_20251216_015910)", "이름 없는 옛 파일", lfile(lall.rows, "2025-12-16 01:59", "Mu"), "CH1_20251216_015910.txt");
want("초 단위 15:35:43·15:43:30(파일 153540_790·154328_328)", "차례로 하나씩", `${lfile(lall.rows, "2026-03-05 15:35:43", "Theta")} ${lfile(lall.rows, "2026-03-05 15:43:30", "Iota")}`,
  "CH1_Theta_20260305_153540_790.txt CH1_Iota_20260305_154328_328.txt");
want("19:26:37(초까지만 있는 이름)", "옛 이름 — ms 없음", lfile(lall.rows, "2026-03-05 19:26:37", "Omicron"), "CH1_Omicron_20260305_192637.txt");
want("11:26:10 FAIL(끝에 _1)", "옛 이름 — 끝 _k", lfile(lall.rows, "2026-03-06 11:26:10", "Pi"), "CH1_Pi_20260306_112610_1.txt");
const lname = (f) => lf.rows.find((r) => r.file.file === f);
check("옛 기록: 분 단위 줄은 초 없이 보임('2025-10-31 09:57')·초 단위 줄은 초까지", lall.rows.some((r) => r.time === "2025-10-31 09:57")
  && lall.rows.some((r) => r.time === "2025-11-05 09:50:19") && lall.total === 14 && lsuc.total === 3, lall.rows.map((r) => r.time));
check("옛 이름 파일: 이름 시각으로 한 줄(구간 아님)·이름 없는 파일은 공정 이름 빈칸·초까지·끝 _k",
  lf.total === 14 && lname("CH1_20251216_015910.txt")?.name === "" && lname("CH1_20251216_015910.txt")?.time === "2025-12-16 01:59:10"
  && lname("CH1_Omicron_20260305_192637.txt")?.name === "Omicron" && lname("CH1_Pi_20260306_112610_1.txt")?.time === "2026-03-06 11:26:10"
  && lname("CH1_Theta_20260305_153540_790.txt")?.time === "2026-03-05 15:35:40.790" && lf.rows.every((r) => r.file.seg === null)
  && lname("CH1_Zeta_1_20251106_100003_120.txt")?.result === "SUCCESS" && lname("CH1_Pi_20260306_112610_1.txt")?.result === "FAIL",
  lf.rows.map((r) => [r.time, r.name, r.file.file]));
check("시각 없는 파일(이름·머리 모두 시각 없음): 상세 파일 목록 맨 뒤 '시각 없음'·내용 열림", lf.rows.at(-1).file.file === "CH1_Nu_0.5.txt"
  && lf.rows.at(-1).time === "시각 없음" && (await S.readDetail("ch1/CH1_Nu_0.5.txt")).text.startsWith("머리 없이"), lf.rows.at(-1));
const NAMES = [["CH1_20251216_015910.txt", "", "2025-12-16 01:59:10"], ["CH1_Omicron_20260305_192637.txt", "Omicron", "2026-03-05 19:26:37"],
  ["CH1_Pi_20260306_112610_1.txt", "Pi", "2026-03-06 11:26:10"], ["CH1_x_20261102_090001_234.txt", "x", "2026-11-02 09:00:01.234"],
  ["CH1_x_20261102_090001_234_12.txt", "x", "2026-11-02 09:00:01.234"], ["CH1_a_b_20251231_235959.txt", "a_b", "2025-12-31 23:59:59"],
  ["CH1_x_20260230_120000.txt", null, ""], ["CH1_x_20260101_120000_123_123.txt", null, ""], ["CH1_Ar20_O2_1.txt", null, ""]];
const nm = NAMES.map(([f]) => { const x = S.__core.runNameTime(f); return x ? [x.name, S.__core.wallText(x.t, true)] : [null, ""]; });
check("이름 규칙 CH{n}_[{이름}_]{YYYYMMDD}_{HHMMSS}[_{mmm}][_{k}].txt — 틀린 날짜·규칙 밖은 시각 없음(머리 구간으로)",
  NAMES.every(([, n, t], k) => nm[k][0] === n && nm[k][1] === t), nm);
check(`찾기 규칙 ${TABLE.length}경우`, TABLE.every((t) => t.ok), TABLE.filter((t) => !t.ok));

// ───────── 2b) 옛 이름 파일 3,000개 — 내용 읽기 0번 ─────────
const M = join(tmp, "many");
const MD = join(M, "Sputter/Logs/CH1&2/CH1");
mkdirSync(MD, { recursive: true });
const t3 = Date.UTC(2025, 9, 29, 0, 0, 0);
for (let k = 0; k < 3000; k++) {
  const d = new Date(t3 + k * 7 * 60_000 + (k % 60) * 1000), z = (n, w = 2) => String(n).padStart(w, "0");
  const stamp = `${d.getUTCFullYear()}${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())}_${z(d.getUTCHours())}${z(d.getUTCMinutes())}${z(d.getUTCSeconds())}`;
  const name = k % 3 === 0 ? `CH1_${stamp}.txt` : k % 3 === 1 ? `CH1_Run_${k}_${stamp}.txt` : `CH1_Run_${k}_${stamp}_${(k % 99) + 1}.txt`;
  writeFileSync(join(MD, name), "[CH1:Logger] 새 로그 파일 시작\n");
}
let reads = 0, statFiles = 0;
const counting = {
  readdir: (p) => fsp.readdir(p),
  stat: async (p) => { if (p.endsWith(".txt")) statFiles++; return fsp.stat(p); },
  readFile: async (p) => { if (p.endsWith(".txt")) reads++; return fsp.readFile(p); },
  readRange: async (p, s, e) => { if (p.endsWith(".txt")) reads++; return (await fsp.readFile(p)).subarray(s, e); },
  realpath: (p) => fsp.realpath(p),
};
process.env.CH12_LOG_ROOT = M;
S.setIoForTest(counting);
const many = await S.listView("files", "ch1", {}, 1, 50), manyAll = await S.listView("all", "ch1", {}, 1, 50);
const READS = { reads, statFiles, total: many.total };
check(`옛 이름 파일 3,000개: 목록(상세 파일·전체 요약) 읽을 때 파일 내용 읽기 ${reads}번·파일 stat ${statFiles}번, 3,000줄 모두 시각 있음`,
  reads === 0 && statFiles === 0 && many.total === 3000 && many.rows.every((r) => r.time !== "시각 없음" && r.file.seg === null) && manyAll.total === 0, READS);
S.setIoForTest(null);

// ───────── 2c) 줄 강조 ─────────
pointTo(L);
const gam = await S.readDetail("ch1/CH1_Gamma_20251104_210719.txt");
const lv = Object.fromEntries(gam.text.trimEnd().split("\n").map((x) => [x.replace(/^\[[^\]]*\] /, ""), S.__core.lineLevel(x)]));
const LV = { "[CH1:Logger] 새 로그 파일 시작": "", "[CH1:PLC] poll ok plc_error=0, write_fail=0": "", "[CH1:Process] state stopped=False": "",
  "[CH1:Process] WARN: MFC 응답 오류 — 다시 시도": "warn", "[CH1:Process] ⚠ Reflected 경고: 12.0 W": "warn", "[CH1:Process] 압력 주의 구간": "warn",
  "[CH1:Process] [ERROR] RF 연결 실패": "alarm", "[CH1:Camera] 카메라 녹화 정지": "", "[CH1:Process] 정지 신호 수신됨": "", "[CH1:Process] 공정 완료": "" };
check("줄 강조: 이름=값(plc_error=0·write_fail=0·stopped=False)·정지 낱말은 강조 없음, WARN 으로 시작하면 오류 낱말이 있어도 경고, [ERROR] 는 오류",
  JSON.stringify(lv) === JSON.stringify(LV) && S.__core.lineLevel("# process_name = Fail_test") === "head" && S.__core.lineLevel("사용자 STOP — 정리 순서 시작") === ""
  && S.__core.lineLevel("[12:00:00] MAIN: WARNING 압력 높음") === "warn" && S.__core.lineLevel("Traceback (most recent call last):") === "alarm", lv);

// ───────── 3) 엑셀 날짜 ─────────
check("엑셀 날짜: 벽시계 그대로(10:00:00 — 부동소수 09:59:59.999 를 초로 반올림)", byKey(suc2.rows, "2026-11-03 10:00:00", "한글 공정")
  && sucPc.rows.some((r) => r.time === "2026-11-03 13:00:00"), suc2.rows.map((r) => r.time));
check("엑셀 날짜: 일련번호도 같은 규칙(46329.41666… → 2026-11-03 10:00:00)", S.__core.wallText(S.__core.excelWall(46329.4166666667)) === "2026-11-03 10:00:00",
  S.__core.wallText(S.__core.excelWall(46329.4166666667)));
const tzRun = (tz) => execFileSync(process.execPath, [fileURLToPath(import.meta.url), "--tz-probe", A], { env: { ...process.env, TZ: tz }, encoding: "utf8" }).trim();
const tzs = ["UTC", "Asia/Seoul", "America/Los_Angeles"].map(tzRun);
check("엑셀·CSV 날짜: 서버 시간대(TZ=UTC·Asia/Seoul·America/Los_Angeles)와 무관하게 같은 값(9시간 밀림 없음)", tzs.every((t) => t === tzs[0])
  && JSON.parse(tzs[0]).includes("2026-11-03 09:00:00"), tzs.map((t) => t.slice(0, 80)));

// ───────── 4) 머리글 이름 기준 ─────────
const V = copyRoot("v");
cpSync(join(FIX, "variants"), V, { recursive: true });
pointTo(V);
const vall = await S.listView("all", "ch1", {}, 1, 50), vsuc = await S.listView("success", "ch1", {}, 1, 50);
check("머리글 이름 기준: 열 순서가 바뀌고 새 열이 끼어도 같은 시각·결과·찾은 파일·핵심 열", JSON.stringify(ids(vall)) === JSON.stringify(ids(all1))
  && JSON.stringify(vall.rows.map((r) => [r.result, r.core])) === JSON.stringify(all1.rows.map((r) => [r.result, r.core]))
  && vall.columns[0].name === "Result" && vall.columns[3].name === "Operator Note", { v: ids(vall).slice(0, 3), cols: vall.columns.slice(0, 4).map((c) => c.name) });
check("머리글 이름 기준: 따옴표 안 쉼표·\"\" 그대로", vall.rows.some((r) => r.values[3].startsWith('메모, 쉼표 "따옴표"')), vall.rows[0].values.slice(0, 4));
check("머리글 이름 기준: 엑셀 열 순서를 바꾸고 새 열을 끼워도 같은 시각·찾은 파일(모든 열은 파일 순서 그대로)",
  JSON.stringify(ids(vsuc)) === JSON.stringify(ids(suc1)) && vsuc.columns[0].name === "Process Name" && vsuc.columns[2].name === "Extra Col"
  && vsuc.columns[2].group === "추가 묶음", { v: ids(vsuc), cols: vsuc.columns.slice(0, 4) });

// ───────── 5) 상세 내용 ─────────
pointTo(A);
const plainId = "ch1/CH1_Ti_100W_20261102_103000_800.txt";
const d1 = await S.readDetail(plainId);
const raw1 = readFileSync(join(A, "Sputter/Logs/CH1&2/CH1/CH1_Ti_100W_20261102_103000_800.txt"), "utf8");
check("상세: 2 MB 아래는 통째(생략 0)·수정 시각·앞·뒤 파일", d1.text === raw1 && d1.omitted === 0 && d1.size === Buffer.byteLength(raw1)
  && !!d1.mtime && d1.prev?.id === "ch1/CH1_Si_35W_20261102_100002_000.txt" && d1.next?.id === "ch1/CH1_Ar20_O2_1.txt#1", { prev: d1.prev, next: d1.next });
const seg2 = await S.readDetail("ch1/CH1_Ar20_O2_1.txt#2");
check("상세: 점 이름 파일 구간 2 는 그 공정만(머리 started_at 12:00:01)", seg2.text.startsWith("# ==== Sputter Run ====") && seg2.text.includes("started_at = 2026-11-02T12:00:01.103")
  && !seg2.text.includes("2026-11-02T11:00:00") && seg2.seg === 2 && seg2.time === "2026-11-02 12:00:01.103", seg2.text.slice(0, 120));
const bigName = "CH2_Big_run_20261103_120000_000.txt";
const line = "[2026-11-03 12:00:00] [CH2:MFC] [poll] Ar 20.0 sccm, P 5.00 mTorr — 한글 포함 줄\n";
writeFileSync(join(A, "Sputter/Logs/CH1&2/CH2", bigName), "# ==== Sputter Run ====\n" + line.repeat(Math.ceil((3 * 1024 * 1024) / Buffer.byteLength(line))) + "LAST LINE\n");
S.clearCaches();
const big = await S.readDetail(`ch2/${bigName}`);
check("상세: 2 MB 넘으면 끝 2 MB(줄 경계부터)+생략 바이트", big.omitted > 1024 * 1024 && Buffer.byteLength(big.text) <= 2 * 1024 * 1024
  && big.text.startsWith("[2026-11-03") && big.text.endsWith("LAST LINE\n") && big.omitted + Buffer.byteLength(big.text) === big.length && !big.text.includes("�"),
  { omitted: big.omitted, len: Buffer.byteLength(big.text), size: big.size });
const dl = await S.openRaw("ch1/CH1_Ar20_O2_1.txt#2");
const chunks = [];
for await (const c of dl.stream) chunks.push(c);
check("원본 내려받기: 점 이름 구간도 원본 파일 그대로(바이트 같음)", Buffer.concat(chunks).equals(readFileSync(join(A, "Sputter/Logs/CH1&2/CH1/CH1_Ar20_O2_1.txt")))
  && dl.file === "CH1_Ar20_O2_1.txt", dl.file);

// 거르기·쪽
const fail = await S.listView("all", "ch1", { result: "FAIL" }, 1, 50), q = await S.listView("all", "ch1", { q: "ar 20" }, 1, 50);
const day = await S.listView("all", "ch1", { from: "2026-11-03", to: "2026-11-03" }, 1, 50), p3 = await S.listView("all", "ch1", {}, 3, 3);
const fq = await S.listView("files", "ch1", { q: "Ar20_O2" }, 1, 50), fres = await S.listView("files", "ch1", { result: "FAIL" }, 1, 50);
check("거르기: 결과·이름(공백·밑줄 같게)·날짜 범위(to 포함)·쪽 넘김·상세 파일의 결과는 찾은 요약 줄에서", fail.total === 3 && q.total === 2 && day.total === 0
  && p3.pages === 3 && p3.page === 3 && p3.rows.length === 2 && fq.total === 2 && fres.total === 3
  && (await S.listView("all", "ch1", { from: "2026-11-02", to: "2026-11-02" }, 1, 50)).total === 8,
  { fail: fail.total, q: q.total, day: day.total, p3: [p3.page, p3.pages, p3.rows.length], fq: fq.total, fres: fres.total });
check("거르기: 잘못된 값은 거부", "error" in (await S.listView("all", "ch1", { from: "2026/11/02" }, 1, 50)) && "error" in (await S.listView("all", "ch1", { result: "done" }, 1, 50))
  && "error" in (await S.listView("all", "pc", {}, 1, 50)), null);

// ───────── 6) 경로 차단·폴더 없음·권한 없음·깨짐 ─────────
const outside = join(tmp, "outside-secret.txt");                    // 폴더 밖의 실제 파일(어느 OS 에서나 있는 대상 — /etc/hostname 은 Windows 에 없다)
writeFileSync(outside, "secret\n");
symlinkSync(outside, join(A, "Sputter/Logs/CH1&2/CH1/CH1_Evil_20261102_235959_000.txt"));
S.clearCaches();
const bad = {};
for (const id of ["ch1/../../etc/passwd", "ch1/CH1_Ti_100W_20261102_103000_800.txt/../x", "ch1/%2e%2e%2fetc", "/etc/passwd", "ch3/CH1_a_20261102_090000_000.txt",
  "ch1/CH2_한글_공정_20261103_100001_000.txt", "ch1/", "ch1//etc/passwd", "ch1/CH1_Ti_100W_20261102_103000_800.txt#1", "pc/../CH1/x.log",
  "ch1/CH1_Fake_20261102_090000_000.txt", "ch1/CH1_Evil_20261102_235959_000.txt"]) {
  const r = await S.readDetail(id), o = await S.openRaw(id);
  bad[id] = [r.error ?? "열림", o.error ?? "열림"];
}
check("경로 차단: 규칙 밖 이름·폴더 밖으로 가는 이름·다른 챔버 이름·목록에 없는 이름·폴더 밖을 가리키는 링크는 열지 않음",
  Object.values(bad).every(([a, b]) => a !== "열림" && b !== "열림") && bad["ch1/CH1_Evil_20261102_235959_000.txt"][0] === "bad_id"
  && bad["ch1/CH1_Fake_20261102_090000_000.txt"][0] === "not_found", bad);

pointTo(join(tmp, "nope"));
const miss = await S.listView("all", "ch1", {}, 1, 50), missSt = await S.allStatus();
check("폴더 없음: 줄 없음·상태 missing('폴더 없음'/'파일 없음')", miss.total === 0 && missSt.every((s) => s.state === "missing")
  && missSt[0].message.startsWith("폴더 없음") && missSt.find((s) => s.key === "csv1").message === "파일 없음", missSt.map((s) => [s.key, s.state, s.message]));

const D = copyRoot("d");
pointTo(D);
const eacces = (p) => Object.assign(new Error(`EACCES: permission denied, open '${p}'`), { code: "EACCES" });
const denyIf = (p) => p.includes("Ch1_log.csv") || p.endsWith(join("CH1&2", "CH1"));
S.setIoForTest({
  readdir: async (p) => { if (denyIf(p)) throw eacces(p); return fsp.readdir(p); },
  stat: async (p) => fsp.stat(p),
  readFile: async (p) => { if (denyIf(p)) throw eacces(p); return fsp.readFile(p); },
  readRange: async (p, s, e) => { if (denyIf(p)) throw eacces(p); const b = await fsp.readFile(p); return b.subarray(s, e); },
  realpath: (p) => fsp.realpath(p),
});
const den = await S.listView("all", "ch1", {}, 1, 50);
check("권한 없음(읽기 함수가 EACCES — 이 검사는 root 로 돌 수 있어 대역으로): 상태 denied '권한 없음', 다른 원본은 그대로",
  den.sources.filter((s) => s.state === "denied").length === 2 && den.sources.every((s) => s.state !== "denied" || s.message.startsWith("권한 없음"))
  && (await S.listView("all", "ch2", {}, 1, 50)).total === 3, den.sources.map((s) => [s.key, s.state]));
S.setIoForTest(null);
if (typeof process.getuid === "function" && process.getuid() !== 0) {
  execFileSync("chmod", ["000", join(D, "Sputter/Calib/Database/Ch2_log.csv")]);
  pointTo(D);
  const real = await S.listView("all", "ch2", {}, 1, 50);
  check("권한 없음(실제 chmod 000 — root 가 아닐 때)", real.sources.some((s) => s.key === "csv2" && s.state === "denied"), real.sources);
  execFileSync("chmod", ["644", join(D, "Sputter/Calib/Database/Ch2_log.csv")]);
}

const B = copyRoot("b");
pointTo(B);
const good = await S.listView("all", "ch1", {}, 1, 50), goodX = await S.listView("success", "ch1", {}, 1, 50);
const csvP = join(B, "Sputter/Calib/Database/Ch1_log.csv"), xP = join(B, "Process_log/CH1.xlsx");
writeFileSync(csvP, Buffer.concat([Buffer.from("Timestamp,Process Name\n2026-11-02 09:00:00,"), Buffer.from([0xff, 0xfe, 0xc3, 0x28]), Buffer.from("\n")]));
writeFileSync(xP, readFileSync(xP).subarray(0, 1000));             // 복사가 끊긴 엑셀
const later = new Date(Date.now() + 5000);
utimesSync(csvP, later, later); utimesSync(xP, later, later);
const br = await S.listView("all", "ch1", {}, 1, 50), brX = await S.listView("success", "ch1", {}, 1, 50);
const st = (r, k) => r.sources.find((s) => s.key === k);
check("깨진 파일: 읽는 중 깨지면 직전 정상 값 유지(stale)·상태 broken '읽는 중 깨짐'", br.total === good.total && brX.total === goodX.total
  && st(br, "csv1").state === "broken" && st(br, "csv1").stale && st(brX, "xlsx1").state === "broken" && st(brX, "xlsx1").stale
  && st(br, "csv1").message.startsWith("읽는 중 깨짐"), { csv: st(br, "csv1"), x: st(brX, "xlsx1") });
S.clearCaches();
const br2 = await S.listView("all", "ch1", {}, 1, 50);
check("깨진 파일: 직전 정상 값이 없으면 줄 없이 broken", br2.total === 0 && st(br2, "csv1").state === "broken" && !st(br2, "csv1").stale, st(br2, "csv1"));

// ───────── 7) 비고 ─────────
const NT = [];
const nt = (label, rule, got, exp) => { const g = JSON.stringify(got ?? null), e = JSON.stringify(exp ?? null); NT.push({ label, rule, exp: e, got: g, ok: g === e }); };
const N = copyRoot("note");
pointTo(N);
const mem = S.__note.memoryNoteStore();
const at = (rows, time, name, i = 0) => byKey(rows, time, name, i);
const tgt = async (key) => (await S.noteTarget(key))?.cands ?? null;
let nAll = await S.listView("all", "ch1", {}, 1, 50, mem), nSuc = await S.listView("success", "ch1", {}, 1, 50, mem), nF = await S.listView("files", "ch1", {}, 1, 50, mem);
const AR = "f:ch1/CH1_Ar_20_20261102_090001_234.txt", RK = "r:ch1@2026-11-02T09:00:00.000";
nt("CH1 09:00 Ar 20 — 전체 요약·성공 요약·상세 파일 줄", "세 보기의 noteKey = 줄 키(요약 줄이 있는 공정)",
  [at(nAll.rows, "2026-11-02 09:00:00", "Ar 20").noteKey, at(nSuc.rows, "2026-11-02 09:00:00", "Ar 20").noteKey, nF.rows.find((r) => r.key === "ch1/CH1_Ar_20_20261102_090001_234.txt").noteKey],
  [RK, RK, RK]);
nt("CH1 09:00 Ar 20 후보", "[줄 키, 파일 키] — CSV·엑셀 줄이 같은 시각이면 줄 키 하나", [await tgt(AR), await tgt(RK)], [[RK, AR], [RK, AR]]);
nt("점 이름 구간 2(12:00 FAIL)", "줄 키 먼저·파일 키는 #구간까지", await tgt(at(nAll.rows, "2026-11-02 12:00:00", "Ar20_O2_1.5").noteKey),
  ["r:ch1@2026-11-02T12:00:00.000", "f:ch1/CH1_Ar20_O2_1.txt#2"]);
nt("CH1 10:45 파일 없는 줄", "줄 키만", await tgt(at(nAll.rows, "2026-11-02 10:45:00", "No file run").noteKey), ["r:ch1@2026-11-02T10:45:00.000"]);
const nPc = await S.listView("success", "pc", {}, 1, 50, mem), nPcF = await S.listView("files", "pc", {}, 1, 50, mem);
const pcRow = nPc.rows.find((r) => r.file?.id === "pc/PC_20261102_150000_CH1.log");
const PK = `r:pc1@${pcRow?.t ? new Date(pcRow.t).toISOString().slice(0, 23) : ""}`;
nt("Plasma Cleaning 15:10 CH1", "성공 요약·상세 파일 같은 키(줄 키 pc1), 다음 후보 파일 키",
  [pcRow?.noteKey, nPcF.rows.find((r) => r.key === "pc/PC_20261102_150000_CH1.log")?.noteKey, await tgt(pcRow?.noteKey)],
  [PK, PK, [PK, "f:pc/PC_20261102_150000_CH1.log"]]);
// 순수 함수 — 파일 없는 줄끼리 겹치면 한 공정, 안 겹치면 따로, 파일 있는 공정 하나와만 겹치면 그 공정에
const g1 = S.__core.noteGroups([row("m", T0, "A", "STOP", 1, T0 + MIN - 1), row("s", T0 + 30_000, "A", "STOP"), row("z", T0 + 5 * MIN, "B", "STOP")], new Map(), [], () => "ch1");
const g2 = S.__core.noteGroups([row("a", T0, "A", "SUCCESS", 1, T0 + MIN - 1), row("b", T0 + 45_000, "A")], new Map([["a", fil("F", T0 + 1000)], ["b", null]]), [fil("F", T0 + 1000), fil("lone", T0 + 9 * MIN)], () => "ch1");
nt("합성 파일 없는 분 단위 줄 10:00·초 단위 줄 10:00:30(겹침)·10:05", "겹치면 한 공정·안 겹치면 따로", [g1.byRow.get("m").cands, g1.byRow.get("s").cands, g1.byRow.get("z").cands],
  [["r:ch1@2026-01-01T10:00:00.000", "r:ch1@2026-01-01T10:00:30.000"], ["r:ch1@2026-01-01T10:00:00.000", "r:ch1@2026-01-01T10:00:30.000"], ["r:ch1@2026-01-01T10:05:00.000"]]);
nt("합성 파일 없는 줄이 파일 있는 공정 하나와 겹침·줄 없는 파일", "그 공정에 든다(줄 키 먼저)·파일만 있으면 파일 키만", [g2.byRow.get("b").cands, g2.byFile.get("lone").cands],
  [["r:ch1@2026-01-01T10:00:00.000", "r:ch1@2026-01-01T10:00:45.000", "f:F"], ["f:lone"]]);

// 읽기 순서·옮겨 쓰기·먼저 고친 경우·빈 글·길이
const who = "시험 사용자";
const W = (body, w = who) => S.writeNote(body, w, mem);
const NF = "r:ch1@2026-11-02T10:45:00.000";
let w1 = await W({ key: NF, text: "첫 비고\r\n둘째 줄", prev: null });
nt("파일 없는 줄에 쓰기", "첫 후보(줄 키)에·CRLF → LF", [w1.ok, w1.note?.key, w1.note?.text, w1.note?.createdBy, w1.note?.updatedBy], [true, NF, "첫 비고\n둘째 줄", who, who]);
const stale1 = await W({ key: NF, text: "덮어쓰기", prev: null });
nt("먼저 고친 경우(화면은 비고 없음으로 읽음)", "409 stale + 최신 비고, 저장소 그대로", [stale1.status, stale1.error, stale1.note?.text, mem.all().length], [409, "stale", "첫 비고\n둘째 줄", 1]);
const stale2 = await W({ key: NF, text: "덮어쓰기", prev: { key: NF, updatedAt: "2000-01-01T00:00:00.000Z" } });
nt("먼저 고친 경우(고친 시각이 다름)", "409 stale", [stale2.status, stale2.note?.updatedAt === w1.note.updatedAt], [409, true]);
const w2 = await W({ key: NF, text: "고친 비고", prev: { key: NF, updatedAt: w1.note.updatedAt } }, "다른 사용자");
nt("고치기", "처음 쓴 사람 그대로·고친 사람 바뀜·고친 시각 늘어남", [w2.ok, w2.note.createdBy, w2.note.updatedBy, Date.parse(w2.note.updatedAt) > Date.parse(w1.note.updatedAt)], [true, who, "다른 사용자", true]);
// 같은 후보의 두 키에 비고가 있으면 후보 순서대로 처음 것
const two0 = S.__note.memoryNoteStore([
  { key: "r:ch1@2026-11-02T09:00:00.000", text: "줄 키 비고", createdBy: "a", createdAt: "2026-01-01T00:00:00.000Z", updatedBy: "a", updatedAt: "2026-01-01T00:00:00.000Z" },
  { key: AR, text: "파일 키 비고", createdBy: "b", createdAt: "2026-01-02T00:00:00.000Z", updatedBy: "b", updatedAt: "2026-01-02T00:00:00.000Z" }]);
const rd = await S.readNote(AR, two0);
nt("읽기 순서(파일 키·줄 키 둘 다 있음)", "후보 순서대로 처음 것(줄 키) — 파일 키로 물어도 같음", [rd.key, rd.note?.text], [RK, "줄 키 비고"]);
const mvStale = await S.writeNote({ key: RK, text: "합친 비고", prev: { key: AR, updatedAt: "2026-01-02T00:00:00.000Z" } }, who, two0);
const mv = await S.writeNote({ key: RK, text: "합친 비고", prev: { key: RK, updatedAt: "2026-01-01T00:00:00.000Z" } }, who, two0);
nt("쓰기(나머지 후보에 비고가 있음)", "보이는 비고(줄 키)와 다른 prev 는 409, 맞으면 첫 후보에 저장·나머지는 지움",
  [mvStale.status, mvStale.note?.key, mv.ok, two0.all().map((n) => [n.key, n.text, n.createdBy])], [409, RK, true, [[RK, "합친 비고", "a"]]]);
const two1 = S.__note.memoryNoteStore([
  { key: AR, text: "파일 키만", createdBy: "a", createdAt: "2026-01-01T00:00:00.000Z", updatedBy: "a", updatedAt: "2026-01-01T00:00:00.000Z" }]);
const mv2 = await S.writeNote({ key: AR, text: "옮긴 비고", prev: { key: AR, updatedAt: "2026-01-01T00:00:00.000Z" } }, who, two1);
nt("옮겨 쓰기(파일 키에만 있던 비고)", "줄 키로 옮김·응답 key 는 줄 키·처음 쓴 사람·시각 그대로", [mv2.ok, mv2.key, two1.all().map((n) => [n.key, n.createdBy, n.createdAt])],
  [true, RK, [[RK, "a", "2026-01-01T00:00:00.000Z"]]]);
const longText = "가".repeat(2000);
const l1 = await W({ key: NF, text: longText, prev: { key: NF, updatedAt: w2.note.updatedAt } }), l2 = await W({ key: NF, text: longText + "나", prev: { key: NF, updatedAt: l1.note?.updatedAt } });
nt("길이", "2,000자 저장·2,001자 거부(400, 저장소 그대로)", [l1.ok, l2.status, l2.error, mem.all()[0].text.length], [true, 400, "bad_text", 2000]);
const del = await W({ key: NF, text: "  \n\t ", prev: { key: NF, updatedAt: l1.note.updatedAt } });
nt("빈 글(공백만)", "비고를 지움", [del.ok, del.note, mem.all().length], [true, null, 0]);
const BAD = [
  [{ key: "f:ch1/../../etc/passwd", text: "x", prev: null }, "bad_key"], [{ key: "r:ch1@2026-11-02 10:45", text: "x", prev: null }, "bad_key"],
  [{ key: "f:ch1/CH1_none_20260101_000000_000.txt", text: "x", prev: null }, "bad_key"], [{ key: "r:ch1@2026-11-02T10:44:00.000", text: "x", prev: null }, "bad_key"],
  [{ key: "f:ch2/CH1_Ar_20_20261102_090001_234.txt", text: "x", prev: null }, "bad_key"], [{ key: NF, text: 3, prev: null }, "bad_text"],
  [{ key: NF, text: "x", prev: { key: NF } }, "bad_prev"], [{ key: NF, text: "x" }, "bad_prev"], [null, "bad_prev"],
];
const badR = [];
for (const [b] of BAD) badR.push((await W(b)).error);
nt("규칙 밖 값(경로·시각 모양·목록에 없는 파일·없는 시각·다른 챔버·글 아님·prev 모양)", "400 거부·저장소 그대로", [badR, mem.all().length], [BAD.map(([, e]) => e), 0]);

// 시각 글이 다른 CSV·엑셀 줄(옛 기록) — 분 단위 CSV '21:07' 과 엑셀 21:07:21 은 같은 비고, 비고 검색
const LN = join(tmp, "legacy-note");
cpSync(join(FIX, "legacy"), LN, { recursive: true });
pointTo(LN);
const lmem = S.__note.memoryNoteStore();
let la = await S.listView("all", "ch1", {}, 1, 50, lmem);
const gk = at(la.rows, "2025-11-04 21:07", "Gamma").noteKey;
nt("옛 Gamma 후보", "분 단위 CSV 줄 키 + 초 단위 엑셀 줄 키 + 파일 키", await tgt(gk),
  ["r:ch1@2025-11-04T21:07:00.000", "r:ch1@2025-11-04T21:07:21.000", "f:ch1/CH1_Gamma_20251104_210719.txt"]);
await S.writeNote({ key: gk, text: "타겟 교체 직후 공정", prev: null }, who, lmem);
la = await S.listView("all", "ch1", {}, 1, 50, lmem);
const ls = await S.listView("success", "ch1", {}, 1, 50, lmem), lfl = await S.listView("files", "ch1", {}, 1, 50, lmem);
nt("옛 Gamma — CSV '21:07' 줄·엑셀 21:07:21 줄·상세 파일 줄", "같은 비고", [at(la.rows, "2025-11-04 21:07", "Gamma").note?.text,
  at(ls.rows, "2025-11-04 21:07:21", "Gamma").note?.text, lfl.rows.find((r) => r.key === "ch1/CH1_Gamma_20251104_210719.txt").note?.text],
  ["타겟 교체 직후 공정", "타겟 교체 직후 공정", "타겟 교체 직후 공정"]);
const epsK = la.rows.filter((r) => r.name === "Eps").map((r) => r.noteKey), zk = at(la.rows, "2025-11-06 10:00:05", "Zeta 1").noteKey;
nt("옛 Eps '9:50'·'09:50:19' 두 줄 / 이름 고친 엑셀 Zeta 줄", "같은 공정은 같은 키", [epsK, ls.rows.find((r) => r.name === "Zeta 1 (renamed)").noteKey],
  [["r:ch1@2025-11-05T09:50:00.000", "r:ch1@2025-11-05T09:50:00.000"], zk]);
const q1 = await S.listView("all", "ch1", { q: "교체 직후" }, 1, 50, lmem), q2 = await S.listView("success", "ch1", { q: "타겟 교체" }, 1, 50, lmem);
const q3 = await S.listView("files", "ch1", { q: "교체" }, 1, 50, lmem), q4 = await S.listView("all", "ch1", { q: "교체", result: "STOP" }, 1, 50, lmem);
const q5 = await S.listView("all", "ch1", { q: "교체", from: "2025-11-05" }, 1, 50, lmem), q6 = await S.listView("all", "ch1", { q: "교체" }, 2, 50, lmem);
nt("비고 검색('교체')", "세 보기에서 찾음·결과·기간 거르기와 같이·쪽 나눔",
  [q1.rows.map((r) => r.name), q2.rows.map((r) => r.name), q3.rows.map((r) => r.key), q4.total, q5.total, [q6.page, q6.pages, q6.rows.length]],
  [["Gamma"], ["Gamma"], ["ch1/CH1_Gamma_20251104_210719.txt"], 0, 0, [1, 1, 1]]);
const lk = at(la.rows, "2025-11-08 13:40", "Lambda");
nt("옛 Lambda(STOP, 자기 파일 없음)", "자기 줄 키(앞 공정 Kappa 의 키가 아님)", [lk.noteKey, at(la.rows, "2025-11-08 13:20", "Kappa").noteKey, await tgt(lk.noteKey)],
  ["r:ch1@2025-11-08T13:40:00.000", "r:ch1@2025-11-08T13:20:00.000", ["r:ch1@2025-11-08T13:40:00.000"]]);

// 파일이 나중에 생긴 줄(상세 로그는 최대 10분 늦게 복사) — 비고 그대로, 고치면 하나로
pointTo(N);
const lmem2 = S.__note.memoryNoteStore();
const w3 = await S.writeNote({ key: NF, text: "파일 오기 전 비고", prev: null }, who, lmem2);
writeFileSync(join(N, "Sputter/Logs/CH1&2/CH1/CH1_No_file_run_20261102_104500_100.txt"), "[CH1:Logger] 새 로그 파일 시작\n");
pointTo(N);
const late = await S.listView("all", "ch1", {}, 1, 50, lmem2), lateF = await S.listView("files", "ch1", {}, 1, 50, lmem2);
const lr = at(late.rows, "2026-11-02 10:45:00", "No file run"), FK = "f:ch1/CH1_No_file_run_20261102_104500_100.txt";
nt("파일이 나중에 생김 — 읽기", "noteKey 는 줄 키 그대로, 비고 그대로(목록·상세 파일 줄)",
  [lr.file?.id, lr.noteKey, lr.note?.text, lateF.rows.find((r) => r.key === "ch1/CH1_No_file_run_20261102_104500_100.txt")?.note?.text, await tgt(lr.noteKey)],
  ["ch1/CH1_No_file_run_20261102_104500_100.txt", NF, "파일 오기 전 비고", "파일 오기 전 비고", [NF, FK]]);
const w4 = await S.writeNote({ key: lr.noteKey, text: "파일 온 뒤 고침", prev: { key: lr.note.key, updatedAt: lr.note.updatedAt } }, who, lmem2);
nt("파일이 나중에 생김 — 고치기", "줄 키 하나로 남음", [w4.ok, w4.key, lmem2.all().map((n) => [n.key, n.text, n.createdAt === w3.note.createdAt])], [true, NF, [[NF, "파일 온 뒤 고침", true]]]);

// 목록 한 번에 DB 한 번 · 표가 없을 때 로그는 그대로
let calls = { byPrefix: 0, find: 0, write: 0 };
const spy = { byPrefix: (p) => { calls.byPrefix++; return lmem2.byPrefix(p); }, find: (k) => { calls.find++; return lmem2.find(k); }, write: (f) => { calls.write++; return lmem2.write(f); } };
const sp = await S.listView("all", "ch1", {}, 1, 50, spy), sp2 = await S.listView("files", "ch1", { q: "고침" }, 1, 50, spy);
nt("목록 한 번에 비고 읽기", "줄 수와 무관하게 DB 한 번(두 목록 → 두 번, 비고 검색 포함)", [sp.total, sp2.total, calls], [8, 1, { byPrefix: 2, find: 0, write: 0 }]);
const plain = await S.listView("all", "ch1", {}, 1, 50);
const sig = (r) => JSON.stringify([r.total, r.rows.map((x) => [x.key, x.time, x.file?.id ?? null, x.noteKey]), r.sources.map((x) => x.state)]);
const noTable = { byPrefix: async () => { throw new S.__note.NoteUnavailable("비고 표가 아직 없음(운영 DB 에 prisma/sql/ops2-ch12-note.sql 을 실행해야 함)"); },
  find: async () => { throw new S.__note.NoteUnavailable("비고 표가 아직 없음"); }, write: async () => { throw new S.__note.NoteUnavailable("비고 표가 아직 없음"); } };
const broken = { byPrefix: async () => { throw new Error("ECONNREFUSED"); }, find: async () => { throw new Error("ECONNREFUSED"); }, write: async () => { throw new Error("ECONNREFUSED"); } };
const hang = { byPrefix: () => new Promise(() => {}), find: () => new Promise(() => {}), write: () => new Promise(() => {}) };
const t0 = Date.now();
const [o1, o2, o3] = [await S.listView("all", "ch1", {}, 1, 50, noTable), await S.listView("all", "ch1", {}, 1, 50, broken), await S.listView("all", "ch1", {}, 1, 50, hang)];
const hangMs = Date.now() - t0;
const wNo = await S.writeNote({ key: NF, text: "x", prev: null }, who, noTable), rNo = await S.readNote(NF, noTable);
const dNo = await S.readDetail("ch1/CH1_Ar_20_20261102_090001_234.txt");
nt("표가 없음·DB 연결 안 됨·DB 응답 없음", "로그 목록 그대로(줄·파일·상태), 비고만 사용할 수 없음(까닭)",
  [sig(o1) === sig(plain), sig(o2) === sig(plain), sig(o3) === sig(plain), o1.noteState, o2.noteState.available, o3.noteState.reason, o1.rows.every((r) => r.note === null), hangMs < 6000],
  [true, true, true, { available: false, reason: "비고 표가 아직 없음(운영 DB 에 prisma/sql/ops2-ch12-note.sql 을 실행해야 함)" }, false, "DB 응답 없음", true, true]);
nt("표가 없음 — 쓰기·읽기·상세", "쓰기는 503 과 까닭, 읽기는 사용할 수 없음, 상세 내용은 그대로", [wNo.status, wNo.detail, rNo.noteState.available, typeof dNo.text === "string" && dNo.text.length > 0],
  [503, "비고를 사용할 수 없음(비고 표가 아직 없음)", false, true]);

// ───────── 비고 주인 찾기(줄 키 먼저 — 실제 NAS 자료에서 나온 약점) ─────────
const CH1D = "Sputter/Logs/CH1&2/CH1", CSV1 = "Sputter/Calib/Database/Ch1_log.csv";
const mstore = (init) => S.__note.memoryNoteStore(init);
const views3 = async (st) => [await S.listView("all", "ch1", {}, 1, 50, st), await S.listView("success", "ch1", {}, 1, 50, st), await S.listView("files", "ch1", {}, 1, 50, st)];
/** CSV 에 줄 하나 더하기(머리글 이름 기준 — Timestamp·Process Name·Result 만 채움) */
const appendCsv = (rootDir, ts, name, result) => {
  const f = join(rootDir, CSV1), txt = readFileSync(f, "utf8");
  const head = txt.replace(/^﻿/, "").split(/\r?\n/)[0].split(",");
  const cells = head.map((h) => (h === "Timestamp" ? ts : h === "Process Name" ? name : h === "Result" ? result : ""));
  writeFileSync(f, `${txt.replace(/\r?\n$/, "")}\r\n${cells.join(",")}\r\n`);
};
// ① 앞에 요약 줄 없는 파일이 있고 자기 파일이 아직 없는 줄(상세 로그는 최대 10분 늦게 복사)
const P1 = copyRoot("p1"), TI = `${CH1D}/CH1_Ti_100W_20261102_103000_800.txt`, ORPH = `${CH1D}/CH1_Aborted_try_20261102_102000_000.txt`;
const tiBytes = readFileSync(join(P1, TI));
rmSync(join(P1, TI));
writeFileSync(join(P1, ORPH), "# ==== Sputter Run ====\n# started_at = 2026-11-02T10:20:00.003\n[2026-11-02 10:20:00] [CH1:Process] 시작하다 멈춤\n");
pointTo(P1);
const m1s = mstore();
const tiBefore = at((await S.listView("all", "ch1", {}, 1, 50, m1s)).rows, "2026-11-02 10:30:00", "Ti 100W");
const w5 = await S.writeNote({ key: tiBefore.noteKey, text: "자기 파일 오기 전 비고", prev: null }, who, m1s);
nt("① 앞의 요약 줄 없는 파일로 이어진 줄에 쓰기", "줄 키에 저장(앞 파일의 파일 키가 아님)", [tiBefore.file?.id, tiBefore.noteKey, w5.ok, w5.key, await tgt(tiBefore.noteKey)],
  ["ch1/CH1_Aborted_try_20261102_102000_000.txt", "r:ch1@2026-11-02T10:30:00.000", true, "r:ch1@2026-11-02T10:30:00.000",
    ["r:ch1@2026-11-02T10:30:00.000", "f:ch1/CH1_Aborted_try_20261102_102000_000.txt"]]);
writeFileSync(join(P1, TI), tiBytes);
pointTo(P1);
const [a1, s1, f1v] = await views3(m1s);
const tiFileRow = f1v.rows.find((r) => r.key === "ch1/CH1_Ti_100W_20261102_103000_800.txt"), orphRow = f1v.rows.find((r) => r.key === "ch1/CH1_Aborted_try_20261102_102000_000.txt");
nt("① 자기 파일이 온 뒤", "그 줄(전체 요약·성공 요약·상세 파일)에 그대로·앞 파일 줄에는 없음·DB 한 줄",
  [at(a1.rows, "2026-11-02 10:30:00", "Ti 100W").file?.id, at(a1.rows, "2026-11-02 10:30:00", "Ti 100W").note?.text, at(s1.rows, "2026-11-02 10:30:00", "Ti 100W").note?.text,
    tiFileRow?.note?.text, orphRow?.note, orphRow?.noteKey, m1s.all().map((n) => n.key)],
  ["ch1/CH1_Ti_100W_20261102_103000_800.txt", "자기 파일 오기 전 비고", "자기 파일 오기 전 비고", "자기 파일 오기 전 비고", null,
    "f:ch1/CH1_Aborted_try_20261102_102000_000.txt", ["r:ch1@2026-11-02T10:30:00.000"]]);
// ② 파일만 있는 공정(요약 줄 없음)에 쓰기 → 요약 줄이 생긴 뒤
const P2 = copyRoot("p2"), LATE = "ch1/CH1_Later_row_20261102_150000_000.txt", RK15 = "r:ch1@2026-11-02T15:00:00.000";
writeFileSync(join(P2, `${CH1D}/CH1_Later_row_20261102_150000_000.txt`), "# ==== Sputter Run ====\n# started_at = 2026-11-02T15:00:00.004\n");
pointTo(P2);
const m2s = mstore();
const lateRow = (await S.listView("files", "ch1", {}, 1, 50, m2s)).rows.find((r) => r.key === LATE);
const w6 = await S.writeNote({ key: lateRow.noteKey, text: "파일만 있을 때 비고", prev: null }, who, m2s);
nt("② 파일만 있는 공정에 쓰기", "파일 키에 저장", [lateRow.noteKey, w6.key, m2s.all().map((n) => n.key)], [`f:${LATE}`, `f:${LATE}`, [`f:${LATE}`]]);
appendCsv(P2, "2026-11-02 15:00:00", "Later row", "FAIL");
pointTo(P2);
const [a2, , f2v] = await views3(m2s);
const r2 = at(a2.rows, "2026-11-02 15:00:00", "Later row");
nt("② 요약 줄이 생긴 뒤", "그 줄에 보임(noteKey 는 줄 키)·상세 파일 줄도 같은 비고", [r2.file?.id, r2.noteKey, r2.note?.text, f2v.rows.find((r) => r.key === LATE)?.note?.text],
  [LATE, RK15, "파일만 있을 때 비고", "파일만 있을 때 비고"]);
const w7 = await S.writeNote({ key: r2.noteKey, text: "줄 생긴 뒤 고침", prev: { key: r2.note.key, updatedAt: r2.note.updatedAt } }, who, m2s);
nt("② 고치기", "줄 키 하나로(파일 키 비고는 지움)·처음 쓴 시각 그대로", [w7.ok, w7.key, m2s.all().map((n) => [n.key, n.text, n.createdAt === w6.note.createdAt])],
  [true, RK15, [[RK15, "줄 생긴 뒤 고침", true]]]);
// ③ 전체 요약 CSV 의 초가 사라짐(엑셀로 저장 — 같은 내용의 분 단위 CSV) + ⑦ 범위로 찾은 비고를 먼저 고친 경우
const P3 = copyRoot("p3");
writeFileSync(join(P3, CSV1), readFileSync(join(P3, CSV1), "utf8").replace(/^2026-11-02 10:45:00,/m, "2026-11-02 10:45:17,").replace(/^2026-11-02 13:00:00,/m, "2026-11-02 13:00:40,"));
pointTo(P3);
const m3s = mstore();
let a3 = await S.listView("all", "ch1", {}, 1, 50, m3s);
for (const [tm, nm, tx] of [["2026-11-02 10:45:17", "No file run", "정지 줄 비고"], ["2026-11-02 13:00:40", "Cu 50W", "실패 줄 비고"], ["2026-11-02 09:00:00", "Ar 20", "성공 줄 비고"]]) {
  await S.writeNote({ key: at(a3.rows, tm, nm).noteKey, text: tx, prev: null }, who, m3s);
}
const keys3 = m3s.all().map((n) => n.key).sort();
writeFileSync(join(P3, CSV1), readFileSync(join(P3, CSV1), "utf8").replace(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}):\d{2},/gm, "$1,"));
pointTo(P3);
const [a3b, s3b, f3b] = await views3(m3s);
nt("③ CSV 의 초가 사라짐(분 단위 CSV)", "실패·정지·성공 줄 비고 그대로(범위로 주인 찾기)·상세 파일 줄도",
  [keys3, at(a3b.rows, "2026-11-02 10:45", "No file run")?.note?.text, at(a3b.rows, "2026-11-02 13:00", "Cu 50W")?.note?.text, at(a3b.rows, "2026-11-02 09:00", "Ar 20")?.note?.text,
    at(s3b.rows, "2026-11-02 09:00:00", "Ar 20")?.note?.text, f3b.rows.find((r) => r.key === "ch1/CH1_Cu_50W_20261102_130000_400.txt")?.note?.text],
  [["r:ch1@2026-11-02T09:00:00.000", "r:ch1@2026-11-02T10:45:17.000", "r:ch1@2026-11-02T13:00:40.000"], "정지 줄 비고", "실패 줄 비고", "성공 줄 비고", "성공 줄 비고", "실패 줄 비고"]);
const sb = at(a3b.rows, "2026-11-02 10:45", "No file run"), prevA = { key: sb.note.key, updatedAt: sb.note.updatedAt };
const w8 = await S.writeNote({ key: sb.noteKey, text: "분 단위 뒤 고침", prev: prevA }, "다른 사용자", m3s);
const w9 = await S.writeNote({ key: sb.noteKey, text: "늦게 고침", prev: prevA }, who, m3s);
nt("③ 고치기(범위로 찾은 비고)", "새 줄 키 하나로(범위로 찾은 비고는 지움)·처음 쓴 사람 그대로·다른 공정 비고는 그대로",
  [sb.noteKey, w8.ok, w8.key, w8.note.createdBy, m3s.all().map((n) => n.key).sort()],
  ["r:ch1@2026-11-02T10:45:00.000", true, "r:ch1@2026-11-02T10:45:00.000", who, ["r:ch1@2026-11-02T09:00:00.000", "r:ch1@2026-11-02T10:45:00.000", "r:ch1@2026-11-02T13:00:40.000"]]);
nt("⑦ 범위로 찾은 비고를 먼저 고친 경우", "409 stale·최신 비고(새 줄 키)·저장소 그대로", [w9.status, w9.error, w9.note?.key, w9.note?.text, m3s.all().length],
  [409, "stale", "r:ch1@2026-11-02T10:45:00.000", "분 단위 뒤 고침", 3]);
// ④ 상세 파일이 지워짐(NAS 의 옛 상세 파일 정리)
const P4 = copyRoot("p4");
pointTo(P4);
const m4s = mstore();
await S.writeNote({ key: at((await S.listView("all", "ch1", {}, 1, 50, m4s)).rows, "2026-11-02 09:00:00", "Ar 20").noteKey, text: "파일 지우기 전 비고", prev: null }, who, m4s);
rmSync(join(P4, `${CH1D}/CH1_Ar_20_20261102_090001_234.txt`));
pointTo(P4);
const [a4, s4] = await views3(m4s);
nt("④ 상세 파일이 지워짐", "요약 줄(전체·성공 요약)에 그대로", [at(a4.rows, "2026-11-02 09:00:00", "Ar 20").file, at(a4.rows, "2026-11-02 09:00:00", "Ar 20").note?.text,
  at(s4.rows, "2026-11-02 09:00:00", "Ar 20").note?.text, m4s.all().map((n) => n.key)], [null, "파일 지우기 전 비고", "파일 지우기 전 비고", [RK]]);
// ⑤ 범위에 두 공정이 걸림(순수 함수) — 늘 같은 하나, 정확히 같은 키가 범위보다 먼저
const rk = (ms) => `r:ch1@${new Date(T0 + ms).toISOString().slice(0, 23)}`;
const R5 = [row("A", T0, "a", "FAIL", 1, T0 + MIN - 1), row("B", T0 + 20_000, "b", "FAIL", 1, T0 + MIN - 1), row("C", T0 + 20_000, "c", "FAIL", 1, T0 + MIN - 1)];
const F5 = [fil("FA", T0 + 1000), fil("FB", T0 + 21_000), fil("FC", T0 + 22_000)];
const M5 = new Map([["A", F5[0]], ["B", F5[1]], ["C", F5[2]]]);
const own5 = (rows) => { const g = S.__core.noteGroups(rows, M5, F5, () => "ch1"); return [rk(10_000), rk(30_000), rk(20_000), rk(59_000)].map((k) => S.__core.noteOwner(k, g)?.cands.at(-1) ?? null); };
const nn = (key, at) => ({ key, text: key, createdBy: "a", createdAt: at, updatedBy: "a", updatedAt: at });
const candsB = [rk(20_000), "f:FB"];
nt("⑤ 범위에 두 공정이 걸림", "시작이 가장 가까운 줄·같으면 줄 키·공정 후보 순(줄 순서를 바꿔도 같은 답)",
  [own5(R5), own5([R5[2], R5[1], R5[0]]), own5([R5[1], R5[0], R5[2]])], [["f:FA", "f:FB", "f:FB", "f:FB"], ["f:FA", "f:FB", "f:FB", "f:FB"], ["f:FA", "f:FB", "f:FB", "f:FB"]]);
nt("⑤ 한 공정에 비고가 여럿", "정확히 같은 키가 범위보다 먼저(더 늦게 고쳤어도)·범위끼리는 고친 시각 최신",
  [S.__core.pickNote(candsB, [nn(rk(30_000), "2026-02-01T00:00:00.000Z"), nn(rk(20_000), "2026-01-01T00:00:00.000Z")])?.key,
    S.__core.pickNote(candsB, [nn(rk(30_000), "2026-01-01T00:00:00.000Z"), nn(rk(50_000), "2026-03-01T00:00:00.000Z"), nn(rk(40_000), "2026-02-01T00:00:00.000Z")])?.key],
  [rk(20_000), rk(50_000)]);
// ⑥ 주인 없는 비고 — 안 보이고 지워지지 않음
pointTo(N);
const lost = [nn("r:ch1@2020-01-01T00:00:00.000", "2026-01-01T00:00:00.000Z"), nn("r:ch1@2026-11-02T10:44:00.000", "2026-01-01T00:00:00.000Z"),
  nn("f:ch1/CH1_Gone_20200101_000000_000.txt", "2026-01-01T00:00:00.000Z")];
const m6s = mstore(lost);
const v6 = await views3(m6s);
const w10 = await S.writeNote({ key: NF, text: "다른 줄 비고", prev: null }, who, m6s), rd6 = await S.readNote(lost[0].key, m6s);
nt("⑥ 주인 없는 비고", "어느 보기에도 안 보임·다른 줄을 고쳐도 지워지지 않음·그 키로 읽기·쓰기는 주인 없음(400)",
  [v6.flatMap((v) => v.rows.filter((r) => r.note)).length, w10.ok, m6s.all().map((n) => n.key).sort(), rd6.error, (await S.writeNote({ key: lost[1].key, text: "x", prev: null }, who, m6s)).error],
  [0, true, [...lost.map((n) => n.key), NF].sort(), "bad_key", "bad_key"]);
check(`비고 ${NT.length}경우`, NT.every((t) => t.ok), NT.filter((t) => !t.ok));

// ───────── 결과 ─────────
rmSync(tmp, { recursive: true, force: true });
console.log("챔버12 로그 파일(v1 NAS) 읽기 검사");
console.log("  찾기 규칙 시험 표");
console.log(`  옛 이름 파일 3,000개 목록 — 파일 내용 읽기 ${READS.reads}번 · 파일 stat ${READS.statFiles}번 · 줄 ${READS.total}`);
for (const t of TABLE) console.log(`   ${t.ok ? "✓" : "✗"} ${t.label} | ${t.rule} | 기대 ${t.exp} | 결과 ${t.got}`);
console.log("  비고 시험 표");
for (const t of NT) console.log(`   ${t.ok ? "✓" : "✗"} ${t.label} | ${t.rule}${t.ok ? "" : ` | 기대 ${t.exp} | 결과 ${t.got}`}`);
for (const r of R) {
  console.log(`  ${r.ok ? "✓" : "✗"} ${r.name}`);
  if (!r.ok) console.log(`      ${JSON.stringify(r.got)?.slice(0, 1500)}`);
}
const bad2 = R.filter((r) => !r.ok).length;
console.log(`  확인 ${R.length} · 맞음 ${R.length - bad2} · 틀림 ${bad2}`);
if (!existsSync(join(FIX, "root", "SOURCE.txt"))) console.log("  (fixture 출처 SOURCE.txt 없음)");
else console.log(`  fixture: ${readFileSync(join(FIX, "root", "SOURCE.txt"), "utf8").trim()}`);
process.exit(bad2 ? 1 : 0);
