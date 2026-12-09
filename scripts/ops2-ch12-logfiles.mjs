// 챔버12 로그 파일(기록 > 로그 파일 — 장비 프로그램(v1)이 NAS 에 남긴 공정 로그) 읽기 모듈 검사 — npm run ops2:ch12-logfiles
// lib/ops2/ch12/logfiles(core·store)를 esbuild 로 묶어(read-excel-file 은 밖) 그대로 부른다. fixture 는 scripts/fixtures/ch12-logs/root
// (정본 v1 코드로 만든 CSV·엑셀 + 상세 txt·log 표본 — make_fixture.py). 원본을 바꾸는 경우는 임시 폴더에 복사해서 한다.
//  1) 읽기: 전체 요약 CSV·성공 요약 엑셀(두 시트)·상세 폴더 3곳(점 이름 파일은 구간마다 하나)
//  2) 찾기 규칙: 경계 시각(+2초 포함·앞 줄+2초 제외)·없음·점 이름 구간·끝 시각 줄·Plasma Cleaning(앞 줄 < 파일 ≤ 그 줄, 같은 채널) — 표로 출력
//  3) 엑셀 날짜: 벽시계 그대로(초 반올림), 시간대(TZ) 를 바꿔 돌려도 같은 값
//  4) 머리글 이름 기준: 열 순서를 바꾸고 새 열을 끼운 CSV·엑셀(variants/)에서 같은 결과
//  5) 상세 내용: 2 MB 까지 통째·넘으면 끝 2 MB + 생략, 원본 내려받기, 앞·뒤 파일
//  6) 경로 차단(규칙 밖 이름·폴더 밖 링크)·폴더 없음·권한 없음·깨진 파일(직전 정상 값 유지)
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
    stdin: { resolveDir: root, loader: "ts", contents: `export * from "./lib/ops2/ch12/logfiles/store"; export * as __core from "./lib/ops2/ch12/logfiles/core";` },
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
want("성공 CH1 14:20 Ar 20(끝 시각 줄)", "Main Process — 14:00 SUCCESS 줄의 파일(09:00 아님)", fileOf(suc1.rows, "2026-11-02 14:20:00", "Ar 20"), "ch1/CH1_Ar_20_20261102_140000_700.txt");
want("성공 CH1 11:00 Ar20_O2_1.5", "Main Process — FAIL 구간 2 아님", fileOf(suc1.rows, "2026-11-02 11:00:00", "Ar20_O2_1.5"), "ch1/CH1_Ar20_O2_1.txt#1");
want("성공 CH2 09:00 DCP+RF mix 1·2줄", "Main Process — 파워 2줄 같은 파일", [fileOf(suc2.rows, "2026-11-03 09:00:00", "DCP+RF mix", 0), fileOf(suc2.rows, "2026-11-03 09:00:00", "DCP+RF mix", 1)].join(" "),
  "ch2/CH2_DCP+RF_mix_20261103_090000_300.txt ch2/CH2_DCP+RF_mix_20261103_090000_300.txt");
const pcOf = (ch, time) => sucPc.rows.find((r) => r.ch === ch && r.time === time)?.file?.id ?? null;
want("PC CH1 15:10(끝)", "PC — (−, 15:10] 가장 늦은 CH1 파일", pcOf(1, "2026-11-02 15:10:00"), "pc/PC_20261102_150000_CH1.log");
want("PC CH1 17:00(끝)", "PC — (15:10, 17:00] CH1 파일 없음", pcOf(1, "2026-11-02 17:00:00"), null);
want("PC CH2 13:00(끝, 파일 12:50·13:00)", "PC — 위 경계 포함·가장 늦은 것", pcOf(2, "2026-11-03 13:00:00"), "pc/PC_20261103_130000_CH2.log");
want("PC CH2 14:00(끝, 13:00 파일·CH1 13:35 파일)", "PC — 아래 경계 제외·다른 채널 제외", pcOf(2, "2026-11-03 14:00:00"), "pc/PC_20261103_133000_CH2.log");
// 합성 경계(순수 함수)
const T0 = Date.UTC(2026, 0, 1, 10, 0, 0);
const row = (key, t, name = "x", result = "SUCCESS", ch = 1) => ({ key, i: 0, ch, t, time: "", name, result, values: [] });
const fil = (id, t, ch = 1) => ({ id, src: ch === 1 ? "ch1" : "ch2", ch, file: id, seg: null, t, name: "" });
const m1 = S.__core.matchSummary([row("r0", T0), row("r1", T0 + 1_800_000)],
  [fil("early", T0 - 3_600_000), fil("hi0", T0 + 2000), fil("beyond1", T0 + 1_800_000 + 2001)]);
want("합성 첫 줄(앞 줄 없음)", "전체 요약 — 위 경계 포함·가장 늦은 것", m1.get("r0")?.id, "hi0");
want("합성 둘째 줄(파일이 앞 줄+2초와 같음·줄+2초+1ms)", "전체 요약 — 경계 밖 둘 다 제외", m1.get("r1")?.id ?? null, null);
const m2 = S.__core.matchPc([row("p0", T0, "pc", "SUCCESS", 2), row("p1", T0 + 3_600_000, "pc", "SUCCESS", 2)],
  [fil("eq", T0, 2), fil("mid", T0 + 1_800_000, 2), fil("other", T0 + 2_000_000, 1), fil("end", T0 + 3_600_000, 2), fil("after", T0 + 3_600_001, 2)]);
want("합성 PC 첫 줄(파일 = 끝 시각)", "PC — 위 경계 포함", m2.get("p0")?.id, "eq");
want("합성 PC 둘째 줄(앞 줄과 같은 시각 파일·끝 시각 파일)", "PC — 아래 제외·위 포함", m2.get("p1")?.id, "end");
const csvRows = [row("c0", T0, "Ar 20"), row("c1", T0 + 3_600_000, "Ar 20"), row("c2", T0 + 3_700_000, "Ar 20", "FAIL"), row("c3", T0 + 100, "Other")];
const csvMatch = new Map([["c0", fil("F0", T0 + 1000)], ["c1", fil("F1", T0 + 3_601_000)], ["c2", fil("F2", T0 + 3_701_000)], ["c3", null]]);
const m3 = S.__core.matchMain([row("x0", T0 + 3_800_000, "Ar 20"), row("x1", T0, "Ar 20"), row("x2", T0, "Unknown")], csvRows, csvMatch);
want("합성 Main 끝 시각 줄", "Main — 시각 이하 같은 이름 SUCCESS 가장 늦은 줄(FAIL 건너뜀)", m3.get("x0")?.file?.id, "F1");
want("합성 Main 시작 시각 줄", "Main — 같은 시각 줄", m3.get("x1")?.file?.id, "F0");
want("합성 Main 이름 없음", "Main — 없음", m3.get("x2")?.file?.id ?? null, null);
check(`찾기 규칙 ${TABLE.length}경우`, TABLE.every((t) => t.ok), TABLE.filter((t) => !t.ok));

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
symlinkSync("/etc/hostname", join(A, "Sputter/Logs/CH1&2/CH1/CH1_Evil_20261102_235959_000.txt"));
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

// ───────── 결과 ─────────
rmSync(tmp, { recursive: true, force: true });
console.log("챔버12 로그 파일(v1 NAS) 읽기 검사");
console.log("  찾기 규칙 시험 표");
for (const t of TABLE) console.log(`   ${t.ok ? "✓" : "✗"} ${t.label} | ${t.rule} | 기대 ${t.exp} | 결과 ${t.got}`);
for (const r of R) {
  console.log(`  ${r.ok ? "✓" : "✗"} ${r.name}`);
  if (!r.ok) console.log(`      ${JSON.stringify(r.got)?.slice(0, 1500)}`);
}
const bad2 = R.filter((r) => !r.ok).length;
console.log(`  확인 ${R.length} · 맞음 ${R.length - bad2} · 틀림 ${bad2}`);
if (!existsSync(join(FIX, "root", "SOURCE.txt"))) console.log("  (fixture 출처 SOURCE.txt 없음)");
else console.log(`  fixture: ${readFileSync(join(FIX, "root", "SOURCE.txt"), "utf8").trim()}`);
process.exit(bad2 ? 1 : 0);
