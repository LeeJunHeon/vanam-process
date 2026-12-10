// 챔버12 v1 로그 파일(NAS) — 순수 함수: 파일 이름 규칙·CSV 읽기·점 이름 파일 구간 나누기·요약 줄 → 상세 파일 찾기·핵심 열·거르기.
// 파일을 읽는 쪽은 store.ts(이 파일은 fs 를 쓰지 않는다 — npm run ops2:ch12-logfiles 가 그대로 시험한다).
//
// 시각은 모두 '벽시계 ms' — 장비 노트북(v1)이 시간대 없이 쓴 날짜·시각을 Date.UTC 로 숫자로만 바꾼 값(9시간 밀림 없음). 보일 때도 UTC 로 읽는다.
// 정본(Chamber.Total_program main):
//   상세 txt  runtime/chamber_runtime.py _open_run_log — (dir / f"CH{n}_{safe}_{YYYYMMDD_HHMMSS_mmm}").with_suffix(".txt"),
//             옛 이름(2025-10-29~2026-05-29)은 ms 가 없거나(CH1_Ar_20_20260305_192637), 이름이 없거나(CH1_20251216_015910), 끝에 _1~_99 가 붙는다.
//             머리 '# ==== Sputter Run ====' · '# started_at = <isoformat>' · '# process_name = …', 끝 '# ==== END ===='.
//             공정 이름에 점이 있으면 with_suffix 가 마지막 점 뒤(시각 포함)를 잘라 'CH1_Ar20_O2_1.txt' 하나에 여러 공정이 이어 쓰인다.
//   PC log    runtime/plasma_cleaning_runtime.py _open_run_log — PC_{YYYYMMDD_HHMMSS}_CH{n}.log (시작 시각)
//   전체 요약 controller/data_logger.py — Ch{n}_log.csv(utf-8-sig), Timestamp = 공정 시작 시각, Result = SUCCESS·FAIL·STOP
//   성공 요약 util/gdrive_logger.py — CH{n}.xlsx 'Main Process'(시작 시각, 파워별로 같은 시각 여러 줄)·'Plasma Cleaning'(끝 시각)

export type Src = "ch1" | "ch2" | "pc";
export const SRCS: readonly Src[] = ["ch1", "ch2", "pc"];
export type View = "all" | "success" | "files";

/** 상세 파일 하나(점 이름 파일은 구간 하나가 하나) */
export type DetailFile = {
  id: string;                 // "ch1/CH1_x_20261102_090001_234.txt" · 점 이름 구간 "ch1/CH1_Ar20_O2_1.txt#2"
  src: Src; ch: 1 | 2; file: string; seg: number | null;
  t: number;                  // 벽시계 ms(이름의 시각, 점 이름 구간은 started_at). 모르면 NaN
  name: string;               // 공정 이름(파일 이름 또는 구간 머리 process_name) — PC 는 'Plasma Cleaning'
};

/** CH{n}_[{이름}_]{YYYYMMDD}_{HHMMSS}[_{mmm}][_{k}].txt — 이름은 비어도 되고, mmm 은 3자리, k 는 1~2자리.
 *  이름은 욕심껏 잡아 시각은 맨 뒤의 날짜·시각이 된다('CH1_Ar_20_20260305_192637.txt' → 이름 Ar_20) */
export const RE_RUN = /^CH([12])_(?:(.+)_)?(\d{8})_(\d{6})(?:_(\d{3}))?(?:_(\d{1,2}))?\.txt$/;
export const RE_RUN_DOT = /^CH([12])_(.+)\.txt$/;             // 이름에 시각이 없는 파일(점 이름 등) — 머리 구간으로 나눈다

/** 파일 이름의 시각(벽시계 ms) — 규칙에 안 맞거나 날짜가 틀리면 NaN */
export function runNameTime(f: string): { ch: 1 | 2; name: string; t: number } | null {
  const m = RE_RUN.exec(f);
  if (!m) return null;
  const t = wallOf(m[3], m[4], m[5] ?? "0");
  return Number.isFinite(t) ? { ch: +m[1] as 1 | 2, name: m[2] ?? "", t } : null;
}
export const RE_PC = /^PC_(\d{8})_(\d{6})_CH([12])\.log$/;

const two = (n: number) => String(n).padStart(2, "0");

/** "20261102","090001","234" → 벽시계 ms */
export function wallOf(ymd: string, hms: string, ms = "0"): number {
  const y = +ymd.slice(0, 4), mo = +ymd.slice(4, 6), d = +ymd.slice(6, 8), h = +hms.slice(0, 2), mi = +hms.slice(2, 4), s = +hms.slice(4, 6);
  if (!(y >= 2000 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h <= 23 && mi <= 59 && s <= 59)) return NaN;
  const v = Date.UTC(y, mo - 1, d, h, mi, s, +ms);
  return new Date(v).getUTCDate() === d ? v : NaN;            // 2월 30일 같은 날짜는 시각 없음
}

/** "2026-11-02 09:00:00" · "2026-11-02T09:00:00.123456" · "2025-10-31 9:57" · "2026-11-02" → 벽시계 ms(소수 초는 ms 까지, 넘는 자리는 버림) */
export function parseWall(text: string): number {
  return wallRange(text).t;
}

/** 글 시각 → 시각 범위 [t, end]. 초가 있으면 [t, t], 분까지면 [t, t+59.999초], 날짜만이면 그날 하루.
 *  prec 는 화면에 보일 자리('s' 초까지 · 'm' 분까지 · 'd' 날짜만) */
export function wallRange(text: string): { t: number; end: number; prec: "s" | "m" | "d" } {
  const m = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?\s*$/.exec(text ?? "");
  if (!m) return { t: NaN, end: NaN, prec: "s" };
  const ms = m[7] ? +(m[7] + "00").slice(0, 3) : 0;
  const v = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0), ms);
  if (!Number.isFinite(v)) return { t: NaN, end: NaN, prec: "s" };
  const prec = m[6] !== undefined ? "s" : m[4] !== undefined ? "m" : "d";
  return { t: v, end: v + (prec === "s" ? 0 : prec === "m" ? 59_999 : 86_399_999), prec };
}

/** 벽시계 ms → "YYYY-MM-DD HH:MM:SS"(ms 가 있으면 .mmm 까지 — withMs). prec 'm' 은 분까지, 'd' 는 날짜만 */
export function wallText(t: number, withMs = false, prec: "s" | "m" | "d" = "s"): string {
  if (!Number.isFinite(t)) return "";
  const d = new Date(t);
  const day = `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
  if (prec === "d") return day;
  const hm = `${day} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
  if (prec === "m") return hm;
  const s = `${hm}:${two(d.getUTCSeconds())}`;
  return withMs && d.getUTCMilliseconds() ? `${s}.${String(d.getUTCMilliseconds()).padStart(3, "0")}` : s;
}

/** 엑셀 날짜(read-excel-file — 벽시계를 UTC 로 담은 Date)·일련번호 → 벽시계 ms. v1 은 초 단위로 쓰므로 가장 가까운 초로 */
export function excelWall(v: unknown): number {
  let ms = NaN;
  if (v instanceof Date) ms = v.getTime();
  else if (typeof v === "number" && v > 20000 && v < 120000) ms = (v - 25569) * 86_400_000;   // 1900 체계 일련번호
  else if (typeof v === "string") return parseWall(v);
  return Number.isFinite(ms) ? Math.round(ms / 1000) * 1000 : NaN;
}

/** 폴더 하나의 파일 이름들 → 상세 파일. 이름에 맞는 시각이 있으면 그 시각으로 한 줄(내용은 읽지 않는다).
 *  이름에 시각이 없는 파일은 dotted 로 돌려준다 — store 가 머리 구간을 읽어 붙인다 */
export function parseNames(src: Src, names: readonly string[]): { files: DetailFile[]; dotted: string[] } {
  const files: DetailFile[] = [], dotted: string[] = [];
  for (const f of names) {
    if (f.startsWith(".") || f.includes("/") || f.includes("\\")) continue;
    if (src === "pc") {
      const m = RE_PC.exec(f);
      if (m) files.push({ id: `pc/${f}`, src, ch: +m[3] as 1 | 2, file: f, seg: null, t: wallOf(m[1], m[2]), name: "Plasma Cleaning" });
      continue;
    }
    const want = src === "ch1" ? "1" : "2";
    const m = runNameTime(f);
    if (m) {
      if (String(m.ch) === want) files.push({ id: `${src}/${f}`, src, ch: m.ch, file: f, seg: null, t: m.t, name: m.name });
      continue;
    }
    const d = RE_RUN_DOT.exec(f);
    if (d && d[1] === want) dotted.push(f);
  }
  return { files, dotted };
}

export type Segment = { seg: number; start: number; end: number; t: number; name: string };
const RUN_HEAD = "# ==== Sputter Run ====";

/** 점 이름 파일 내용(바이트) → 구간(머리 '# ==== Sputter Run ====' 마다 하나). 머리 앞 글은 첫 구간에 붙인다 */
export function segmentsOf(buf: Uint8Array): Segment[] {
  const head = new TextEncoder().encode(RUN_HEAD);
  const starts: number[] = [];
  for (let i = 0; i + head.length <= buf.length; i++) {
    if (i > 0 && buf[i - 1] !== 0x0a) continue;
    let ok = true;
    for (let k = 0; k < head.length; k++) if (buf[i + k] !== head[k]) { ok = false; break; }
    if (ok) starts.push(i);
  }
  if (!starts.length) return [];
  starts[0] = 0;
  const dec = new TextDecoder("utf-8");
  return starts.map((s, k) => {
    const end = k + 1 < starts.length ? starts[k + 1] : buf.length;
    const top = dec.decode(buf.subarray(s, Math.min(end, s + 4096)));
    const at = /^# started_at = (.+)$/m.exec(top)?.[1]?.trim() ?? "";
    const nm = /^# process_name = (.*)$/m.exec(top)?.[1]?.trim() ?? "";
    return { seg: k + 1, start: s, end, t: parseWall(at), name: nm };
  });
}

/** 이름에 시각이 없는 파일의 구간 → 상세 파일. 머리가 없으면 파일 하나를 시각 없이(t NaN) 한 줄로 */
export function segmentFiles(src: Src, file: string, segs: Segment[]): DetailFile[] {
  const ch = (src === "ch2" ? 2 : 1) as 1 | 2;
  const base = RE_RUN_DOT.exec(file)?.[2] ?? file;
  if (!segs.length) return [{ id: `${src}/${file}`, src, ch, file, seg: null, t: NaN, name: base }];
  return segs.map((g) => ({ id: `${src}/${file}#${g.seg}`, src, ch, file, seg: g.seg, t: g.t, name: g.name || base }));
}

// ───────── CSV(RFC 4180 — 따옴표 안 쉼표·줄바꿈·"" , BOM, CRLF) ─────────
export function parseCsv(text: string): string[][] {
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"' && cell === "") q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); if (row.length > 1 || row[0] !== "") rows.push(row); }
  return rows;
}

// ───────── 요약 표 ─────────
export type Column = { name: string; unit?: string; group?: string };
export type Core = { time: string; name: string; result: string; dur: string; pressure: string; gas: string; target: string; power: string };
/** 요약 줄. t·end = 시각 범위(초까지 쓴 줄은 end = t, 분까지만 쓴 줄은 end = t+59.999초) */
export type SumRow = { key: string; i: number; ch: 1 | 2; t: number; end: number; time: string; name: string; result: string; values: string[] };
export type Table = { columns: Column[]; rows: SumRow[] };

const idx = (cols: readonly Column[], ...names: string[]) => {
  for (const n of names) {
    const i = cols.findIndex((c) => c.name.trim().toLowerCase() === n.toLowerCase());
    if (i >= 0) return i;
  }
  return -1;
};
const val = (r: SumRow, i: number) => (i >= 0 ? (r.values[i] ?? "").trim() : "");

/** 머리 줄 이름이 겹치면 뒤의 것에 ' (2)' — 열은 파일 순서 그대로 */
function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((n, i) => {
    const b = (n ?? "").trim() || `열 ${i + 1}`;
    const k = (seen.get(b) ?? 0) + 1;
    seen.set(b, k);
    return k > 1 ? `${b} (${k})` : b;
  });
}

/** Ch{n}_log.csv → 표(머리글 이름 기준 — 열이 늘거나 순서가 바뀌어도 그대로). Timestamp 머리가 없으면 깨진 파일 */
export function csvTable(text: string, ch: 1 | 2): Table {
  const rows = parseCsv(text);
  if (!rows.length) return { columns: [], rows: [] };
  const width = Math.max(...rows.map((r) => r.length));
  const names = uniqueNames(Array.from({ length: width }, (_, i) => rows[0][i] ?? ""));
  const columns = names.map((name) => ({ name }));
  const iT = idx(columns, "Timestamp"), iN = idx(columns, "Process Name"), iR = idx(columns, "Result");
  if (iT < 0) throw new Error("머리 줄에 Timestamp 열이 없음");
  const out: SumRow[] = rows.slice(1).map((r, k) => {
    const values = Array.from({ length: width }, (_, i) => r[i] ?? "");
    const w = wallRange(values[iT]);
    return { key: `c${ch}-${k}`, i: k, ch, t: w.t, end: w.end, time: wallText(w.t, false, w.prec) || values[iT], name: iN >= 0 ? values[iN] : "",
      result: iR >= 0 ? values[iR].trim().toUpperCase() : "", values };
  });
  return { columns, rows: out };
}

/** 엑셀 값 → 글(날짜는 벽시계, 아주 작은 수는 지수) */
export function cellText(v: unknown, dateCol: boolean): string {
  if (v === null || v === undefined) return "";
  if (dateCol && typeof v === "string") {
    const w = wallRange(v);
    if (Number.isFinite(w.t)) return wallText(w.t, false, w.prec);
  }
  if (dateCol || v instanceof Date) {
    const t = excelWall(v);
    if (Number.isFinite(t)) return wallText(t);
  }
  if (typeof v === "number") return Math.abs(v) > 0 && Math.abs(v) < 1e-3 ? v.toExponential(2) : String(Math.round(v * 1e6) / 1e6);
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  return String(v);
}

/** 엑셀 시트(read-excel-file 의 2차원 배열) → 표. 머리 줄 = 앞 10줄 중 '날짜'와 'Process Name' 이 있는 줄, 그 위 줄은 묶음, 아래 줄이
 *  날짜가 아니면 단위. 값은 그다음부터. 열은 머리 줄 이름 기준(파일 순서 그대로) */
export function sheetTable(data: unknown[][], ch: 1 | 2, keyPrefix: string): Table {
  const str = (v: unknown) => (v === null || v === undefined ? "" : String(v)).trim();
  const h = data.slice(0, 10).findIndex((r) => r.some((v) => str(v) === "날짜") && r.some((v) => str(v) === "Process Name"));
  if (h < 0) throw new Error("머리 줄(날짜·Process Name)을 찾을 수 없음");
  const width = Math.max(...data.map((r) => r.length));
  const names = uniqueNames(Array.from({ length: width }, (_, i) => str(data[h][i])));
  const iDate = names.indexOf("날짜");
  const unitRow = data[h + 1] && !Number.isFinite(excelWall(data[h + 1][iDate])) ? data[h + 1] : null;
  let g = "";
  const columns: Column[] = names.map((name, i) => {
    const gv = h > 0 ? str(data[h - 1][i]) : "";
    if (gv) g = gv;
    return { name, unit: unitRow ? str(unitRow[i]) || undefined : undefined, group: g || undefined };
  });
  const iN = idx(columns, "Process Name");
  const body = data.slice(h + (unitRow ? 2 : 1));
  const rows: SumRow[] = [];
  body.forEach((r, k) => {
    if (!r.some((v) => str(v) !== "")) return;
    const values = Array.from({ length: width }, (_, i) => cellText(r[i], i === iDate));
    const w = typeof r[iDate] === "string" ? wallRange(r[iDate] as string) : null;     // 글로 쓴 날짜는 분 단위일 수 있다
    const t = w ? w.t : excelWall(r[iDate]);
    rows.push({ key: `${keyPrefix}-${k}`, i: k, ch, t, end: w ? w.end : t, time: wallText(t, false, w?.prec) || values[iDate], name: iN >= 0 ? values[iN] : "",
      result: "SUCCESS", values });
  });
  return { columns, rows };
}

// ───────── 찾기 규칙(요약 줄 → 상세 파일, 같은 챔버) ─────────
const SLACK = 2000;

/** 오름차순 파일에서 hi 이하인 마지막 위치 */
function lastAtOrBefore(files: readonly { t: number }[], hi: number): number {
  let lo = 0, up = files.length - 1, ans = -1;
  while (lo <= up) {
    const m = (lo + up) >> 1;
    if (files[m].t <= hi) { ans = m; lo = m + 1; } else up = m - 1;
  }
  return ans;
}
const byTime = <T extends { t: number }>(a: readonly T[]) =>
  a.map((x, k) => ({ x, k })).filter(({ x }) => Number.isFinite(x.t)).sort((p, q) => p.x.t - q.x.t || p.k - q.k).map(({ x }) => x);

/** CH1·CH2 요약 줄(전체 요약 CSV 줄과 성공 요약 Main Process 줄을 한 시간 줄에 — 같은 챔버) → 상세 파일. 이름은 보지 않는다.
 *  줄 r: hi = r 범위 끝 + 2초, lo = (범위 끝이 r 시작보다 앞인 줄들의 범위 끝 중 가장 늦은 것) + 2초(그런 줄이 없으면 제한 없음).
 *  상세 파일 = lo < 파일 시각 ≤ hi 중 가장 늦은 것, 없으면 null.
 *  범위가 겹치는 줄(같은 공정이 CSV·엑셀에, 또는 CSV 에 분 단위·초 단위로 두 번)은 서로를 앞 줄로 보지 않아 같은 파일을 얻는다. */
export function matchRows(rows: readonly SumRow[], files: readonly DetailFile[]): Map<string, DetailFile | null> {
  const fs = byTime(files), out = new Map<string, DetailFile | null>();
  const ends = rows.map((r) => r.end).filter((e) => Number.isFinite(e)).sort((a, b) => a - b);
  for (const r of rows) {
    if (!Number.isFinite(r.t) || !Number.isFinite(r.end)) { out.set(r.key, null); continue; }
    let lo = 0, up = ends.length - 1, k = -1;                      // r.t 보다 앞인 범위 끝 중 마지막
    while (lo <= up) { const m = (lo + up) >> 1; if (ends[m] < r.t) { k = m; lo = m + 1; } else up = m - 1; }
    const low = k >= 0 ? ends[k] + SLACK : -Infinity, hi = r.end + SLACK;
    const j = lastAtOrBefore(fs, hi);
    out.set(r.key, j >= 0 && fs[j].t > low ? fs[j] : null);
  }
  return out;
}

/** Plasma Cleaning 줄(끝 시각): (앞 줄 시각) < 파일 시각 ≤ (그 줄 시각) 중 가장 늦은 파일(같은 채널) */
export function matchPc(rows: readonly SumRow[], files: readonly DetailFile[]): Map<string, DetailFile | null> {
  const out = new Map<string, DetailFile | null>();
  for (const ch of [1, 2] as const) {
    const fs = byTime(files.filter((f) => f.ch === ch)), rs = byTime(rows.filter((r) => r.ch === ch));
    rs.forEach((r, k) => {
      const lo = k > 0 ? rs[k - 1].t : -Infinity;
      const j = lastAtOrBefore(fs, r.t);
      out.set(r.key, j >= 0 && fs[j].t > lo ? fs[j] : null);
    });
  }
  for (const r of rows) if (!out.has(r.key)) out.set(r.key, null);
  return out;
}

// ───────── 비고 — 공정 하나에 비고 하나(키 규칙·주인 찾기) ─────────
// 파일 키 'f:{상세 파일 id}'(구간이면 #구간까지, Plasma Cleaning 포함) · 줄 키 'r:{챔버}@{줄 시작 시각 YYYY-MM-DDTHH:MM:SS.mmm}'
// (챔버 = ch1·ch2, Plasma Cleaning 줄은 pc1·pc2). 줄 번호·목록 순서는 쓰지 않는다(시간이 지나도 같은 키).
// 한 공정 = 찾기 규칙(matchRows·matchPc)으로 같은 상세 파일에 이어진 줄들. 파일이 없는 줄은 시각 범위가 겹치는 줄들(서로를 앞 줄로
// 보지 않는 줄들 — 이어서 겹치면 한 공정)이고, 그 줄들이 겹치는 파일 있는 공정이 하나뿐이면 그 공정에 든다.
// 후보 = [줄 키(오름차순), 파일 키] — 요약 줄이 있는 공정은 줄 키에, 파일만 있는 공정은 파일 키에 저장한다(첫 후보 = noteKey).
//   줄 키 먼저인 까닭: 자기 상세 파일이 아직 복사되지 않은 줄(최대 10분)은 찾기 규칙상 앞의 '요약 줄 없는 파일'로 이어질 수 있고,
//   NAS 의 옛 상세 파일을 정리하면 파일 키는 사라진다. 줄 키는 파일과 무관하게 그대로다.
// 비고의 주인(noteOwner — 목록·비고 읽기·쓰기가 같이 쓴다):
//   ① 비고 키가 어떤 공정의 후보와 정확히 같으면 그 공정
//   ② 줄 키(r:{챔버}@T)인데 같은 키가 없으면 같은 챔버 줄 가운데 시작 ≤ T ≤ 범위 끝인 줄의 공정 — 여러 공정에 걸리면 시작이 T 에 가장
//      가까운 줄, 같으면 줄 키 순, 그래도 같으면 공정 후보 순(늘 같은 답 — 줄 입력 순서와 무관). 전체 요약 CSV 를 엑셀로 저장해 초가 사라져도
//      (분 단위 줄 — 범위 1분) 그 공정의 비고가 남는다
//   ③ 그래도 없으면 주인 없음 — 어디에도 보이지 않고 DB 에서 지우지도 않는다
// 한 공정에 비고가 여럿이면(pickNote) 후보 순서대로 정확히 같은 키 먼저, 다음은 범위로 찾은 것 가운데 고친 시각이 최신인 것.
export const NOTE_KEY = /^(?:f:(?:ch1|ch2|pc)\/[^/\\]{1,255}|r:(?:ch1|ch2|pc1|pc2)@\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3})$/;
export const fileNoteKey = (id: string) => `f:${id}`;
export function rowNoteKey(tag: string, t: number): string | null {
  return Number.isFinite(t) ? `r:${tag}@${new Date(t).toISOString().slice(0, 23)}` : null;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** 공정 줄 하나의 범위(주인 찾기용) */
export type NoteSpan = { tag: string; t: number; end: number; key: string };
/** 비고를 붙이는 공정 하나 — cands = [줄 키(오름차순), 파일 키(오름차순)], spans = 그 공정 줄들의 범위 */
export type NoteProc = { cands: string[]; spans: NoteSpan[] };
export type NoteGroups = {
  procs: NoteProc[];
  byRow: Map<string, NoteProc>;                                   // 요약 줄 key → 공정
  byFile: Map<string, NoteProc>;                                  // 상세 파일 id → 공정
  exact: Map<string, NoteProc>;                                   // 후보 키 → 공정
  spansByTag: Map<string, (NoteSpan & { proc: NoteProc })[]>;     // 챔버 태그 → 줄 범위(시작 오름차순)
};

/** 요약 줄(한 시간 줄 — 같은 챔버, 또는 Plasma Cleaning 두 채널)과 찾은 파일 → 공정(비고 후보·줄 범위)과 주인 찾기 색인 */
export function noteGroups(rows: readonly SumRow[], match: ReadonlyMap<string, DetailFile | null>, files: readonly DetailFile[],
  tag: (r: SumRow) => string): NoteGroups {
  const n = rows.length, up = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  const fileOf = rows.map((r) => match.get(r.key)?.id ?? null);
  // 파일 있는 줄은 파일로 묶는다
  const firstOfFile = new Map<string, number>();
  fileOf.forEach((f, i) => { if (!f) return; const j = firstOfFile.get(f); if (j === undefined) firstOfFile.set(f, i); else up[find(i)] = find(j); });
  // 겹치는 줄(같은 태그 — r1.t ≤ r2.end 이고 r2.t ≤ r1.end)
  const ord = rows.map((_, i) => i).filter((i) => Number.isFinite(rows[i].t) && Number.isFinite(rows[i].end)).sort((a, b) => rows[a].t - rows[b].t || a - b);
  const touch = new Map<number, Set<string>>();          // 파일 없는 줄 → 겹친 파일 있는 공정의 파일
  for (let x = 0; x < ord.length; x++) {
    const a = ord[x];
    for (let y = x + 1; y < ord.length && rows[ord[y]].t <= rows[a].end; y++) {
      const b = ord[y];
      if (tag(rows[a]) !== tag(rows[b])) continue;
      const fa = fileOf[a], fb = fileOf[b];
      if (!fa && !fb) up[find(a)] = find(b);
      else if (!fa || !fb) {
        const [lone, f] = fa ? [b, fa] : [a, fb!];
        if (!touch.has(lone)) touch.set(lone, new Set());
        touch.get(lone)!.add(f);
      }
    }
  }
  // 파일 없는 묶음이 겹친 파일 공정이 하나뿐이면 그 공정에
  const touchOfRoot = new Map<number, Set<string>>();
  for (const [i, fs] of touch) {
    const r = find(i);
    if (fileOf[r]) continue;
    if (!touchOfRoot.has(r)) touchOfRoot.set(r, new Set());
    for (const f of fs) touchOfRoot.get(r)!.add(f);
  }
  for (const [r, fs] of touchOfRoot) if (fs.size === 1) up[find(r)] = find(firstOfFile.get([...fs][0])!);
  // 묶음마다 공정
  const members = new Map<number, number[]>();
  for (let i = 0; i < n; i++) { const r = find(i); if (!members.has(r)) members.set(r, []); members.get(r)!.push(i); }
  const g: NoteGroups = { procs: [], byRow: new Map(), byFile: new Map(), exact: new Map(), spansByTag: new Map() };
  const order = (p: NoteProc) => p.cands.join("\n");               // 같은 키가 두 공정의 후보면 늘 같은 쪽(줄 입력 순서와 무관)
  const add = (proc: NoteProc) => {
    g.procs.push(proc);
    for (const k of proc.cands) { const o = g.exact.get(k); if (!o || order(proc) < order(o)) g.exact.set(k, proc); }
    for (const s of proc.spans) {
      if (!g.spansByTag.has(s.tag)) g.spansByTag.set(s.tag, []);
      g.spansByTag.get(s.tag)!.push({ ...s, proc });
    }
  };
  for (const ms of members.values()) {
    const fs = [...new Set(ms.map((i) => fileOf[i]).filter((f): f is string => !!f))].sort();
    const spans: NoteSpan[] = [];
    for (const i of ms) {
      const key = rowNoteKey(tag(rows[i]), rows[i].t);
      if (key && Number.isFinite(rows[i].end)) spans.push({ tag: tag(rows[i]), t: rows[i].t, end: rows[i].end, key });
    }
    const rk = [...new Set(spans.map((s) => s.key))].sort();
    const proc: NoteProc = { cands: [...rk, ...fs.map(fileNoteKey)], spans };
    for (const i of ms) g.byRow.set(rows[i].key, proc);
    for (const f of fs) g.byFile.set(f, proc);
    add(proc);
  }
  for (const f of files) if (!g.byFile.has(f.id)) { const proc: NoteProc = { cands: [fileNoteKey(f.id)], spans: [] }; g.byFile.set(f.id, proc); add(proc); }
  for (const l of g.spansByTag.values()) l.sort((a, b) => a.t - b.t || cmp(a.key, b.key) || cmp(order(a.proc), order(b.proc)));
  return g;
}

const ROW_KEY = /^r:([a-z0-9]+)@(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3})$/;

/** 비고 키 → 주인 공정(위 규칙 ①②③). 목록·비고 읽기·쓰기가 같이 쓴다 */
export function noteOwner(key: string, g: NoteGroups): NoteProc | null {
  const ex = g.exact.get(key);
  if (ex) return ex;
  const m = ROW_KEY.exec(key);
  if (!m) return null;
  const T = Date.parse(`${m[2]}Z`);
  if (!Number.isFinite(T)) return null;
  let best: (NoteSpan & { proc: NoteProc }) | null = null;
  for (const s of g.spansByTag.get(m[1]) ?? []) {
    if (s.t > T) break;                                          // 시작 오름차순
    if (T > s.end) continue;
    if (!best || s.t > best.t || (s.t === best.t && (cmp(s.key, best.key) || cmp(s.proc.cands.join("\n"), best.proc.cands.join("\n"))) < 0)) best = s;
  }
  return best?.proc ?? null;
}

/** 이 공정의 범위로 찾을 줄 키 비고의 머리 글(범위가 한 시각보다 넓은 줄만 — 시작·끝 키의 같은 앞부분). 쓰기·읽기가 DB 에서 모을 때 */
export function spanPrefixes(proc: NoteProc): string[] {
  const out = new Set<string>();
  for (const s of proc.spans) {
    if (!(s.end > s.t)) continue;
    const a = s.key, b = rowNoteKey(s.tag, s.end) ?? a;
    let k = 0;
    while (k < a.length && a[k] === b[k]) k++;
    out.add(a.slice(0, k));
  }
  return [...out].sort();
}

/** 한 공정에 걸린 비고 가운데 보이는 것 — 후보 순서대로 정확히 같은 키 먼저, 다음은 범위로 찾은 것 가운데 고친 시각이 최신인 것 */
export function pickNote<N extends { key: string; updatedAt: string }>(cands: readonly string[], owned: readonly N[]): N | null {
  for (const k of cands) { const n = owned.find((x) => x.key === k); if (n) return n; }
  let best: N | null = null;
  for (const n of owned) {
    const t = Date.parse(n.updatedAt), bt = best ? Date.parse(best.updatedAt) : -Infinity;
    if (!best || t > bt || (t === bt && n.key < best.key)) best = n;
  }
  return best;
}

// ───────── 핵심 열 ─────────
const num = (s: string) => (s !== "" && Number.isFinite(+s) ? +s : NaN);
const nz = (s: string) => s !== "" && !(Number.isFinite(+s) && +s === 0);
const join = (a: string[]) => a.filter(Boolean).join(" · ");

/** 표 종류별 핵심 열 — 시각·공정 이름·결과·시간·압력·가스·타겟·파워(값 없는 칸은 빈 글) */
export function coreOf(kind: "csv" | "main" | "pc", cols: readonly Column[], r: SumRow): Core {
  const g = (...n: string[]) => val(r, idx(cols, ...n));
  const unit = (v: string, u: string) => (v ? `${v} ${u}` : "");
  if (kind === "csv") {
    const gas = ([["Ar", "Ar flow"], ["O2", "O2 flow"], ["N2", "N2 flow"]] as const).map(([n, c]) => (nz(g(c)) ? `${n} ${g(c)}` : ""));
    const pw = ([["RF", "RF: For.P"], ["DC", "DC: P"], ["DC2", "DC2: P"], ["RF Pulse", "RF Pulse: P"], ["DC Pulse", "DC Pulse: P"]] as const)
      .map(([n, c]) => (g(c) ? `${n} ${g(c)} W` : ""));
    return { time: r.time, name: r.name, result: r.result, dur: unit(g("Process Time"), "min"), pressure: unit(g("Working Pressure"), "mTorr"),
      gas: gas.some(Boolean) ? `${join(gas)} sccm` : "", target: join([g("G1 Target"), g("G2 Target"), g("G3 Target")]), power: join(pw) };
  }
  if (kind === "main") {
    const gas = ([["Ar", "Avg Ar", "SP Ar"], ["O2", "Avg O2", "SP O2"], ["N2", "Avg N2", "SP N2"]] as const)
      .map(([n, a, s]) => { const v = nz(g(a)) ? g(a) : nz(g(s)) ? g(s) : ""; return v ? `${n} ${v}` : ""; });
    const sp = g("SP Power"), avg = g("Avg Power") || g("Avg For.p");
    const pw = join([[g("Power Source"), sp ? `${sp} W` : ""].filter(Boolean).join(" "), avg && num(avg) !== num(sp) ? `평균 ${avg} W` : ""]);
    return { time: r.time, name: r.name, result: "SUCCESS", dur: unit(g("Process Time"), "min"), pressure: unit(g("Avg Pressure") || g("SP Pressure"), "mTorr"),
      gas: gas.some(Boolean) ? `${join(gas)} sccm` : "", target: join([g("G1 Target"), g("G2 Target"), g("G3 Target")]), power: pw };
  }
  const ar = g("Avg Ar") || g("SP Ar");
  const sp = g("SP Power"), fw = g("Avg For.p");
  return { time: r.time, name: r.name, result: "SUCCESS", dur: unit(g("Time"), "min"), pressure: unit(g("Avg Pressure") || g("SP Pressure"), "mTorr"),
    gas: ar ? `Ar ${ar} sccm` : "", target: "", power: join([sp ? `RF ${sp} W` : "", fw && num(fw) !== num(sp) ? `평균 ${fw} W` : ""]) };
}

// ───────── 거르기·쪽 ─────────
export type Filter = { from?: string | null; to?: string | null; result?: string | null; q?: string | null };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const RESULTS = ["SUCCESS", "FAIL", "STOP"] as const;

export function filterCheck(f: Filter): string | null {
  if (f.from && !DAY.test(f.from)) return "from 은 YYYY-MM-DD";
  if (f.to && !DAY.test(f.to)) return "to 는 YYYY-MM-DD";
  if (f.result && !(RESULTS as readonly string[]).includes(f.result)) return `result 는 ${RESULTS.join("·")}`;
  if (f.q && f.q.length > 100) return "q 는 100자까지";
  return null;
}

/** 날짜(벽시계 하루 단위, to 포함)·결과·이름(대소문자 무시 부분 일치 — extra 도 같이 본다) */
export function passes(f: Filter, t: number, result: string, name: string, extra = ""): boolean {
  if (f.from && !(t >= parseWall(f.from))) return false;
  if (f.to && !(t < parseWall(f.to) + 86_400_000)) return false;
  if (f.result && result !== f.result) return false;
  if (f.q) {
    const norm = (s: string) => s.toLowerCase().replace(/[_\s]+/g, " ");     // 파일 이름은 공백이 '_' (v1 safe_name)
    const q = norm(f.q.trim());
    if (q && !norm(`${name}\n${extra}`).includes(q)) return false;
  }
  return true;
}

/** 최신순(시각 내림차순, 같은 시각은 파일 순서 뒤가 먼저) — 시각을 모르는 줄은 맨 뒤 */
export function newestFirst<T extends { t: number; i?: number }>(a: readonly T[]): T[] {
  return a.map((x, k) => ({ x, k })).sort((p, q) => {
    const at = Number.isFinite(p.x.t) ? p.x.t : -Infinity, bt = Number.isFinite(q.x.t) ? q.x.t : -Infinity;
    return bt - at || q.k - p.k;
  }).map(({ x }) => x);
}

export function pageOf<T>(a: readonly T[], page: number, size: number): { items: T[]; total: number; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(a.length / size));
  const p = Math.min(Math.max(1, page), pages);
  return { items: a.slice((p - 1) * size, p * size), total: a.length, page: p, pages };
}

/** 상세 파일 id → (src, 파일 이름, 구간) — 모양만 본다(실제 있는지는 store 가 폴더 목록으로 확인) */
export function parseId(id: string): { src: Src; file: string; seg: number | null } | null {
  const m = /^(ch1|ch2|pc)\/([^/\\]+?)(?:#(\d{1,4}))?$/.exec(id ?? "");
  if (!m) return null;
  const [, src, file, seg] = m;
  if (file.startsWith(".") || file.includes("..")) return null;
  const okName = src === "pc" ? RE_PC.test(file) : runNameTime(file) ? !seg : RE_RUN_DOT.test(file);
  if (!okName) return null;
  if (src !== "pc" && file.slice(2, 3) !== src.slice(2)) return null;
  return { src: src as Src, file, seg: seg ? +seg : null };
}

/** 줄 강조 — 오류·실패(alarm)·경고(warn)·머리(head). 화면(Ch12LogFiles)이 그대로 쓴다.
 *  - 'plc_error=0'·'write_fail=0'·'stopped=False' 같은 이름=값 은 낱말로 치지 않는다(지운 뒤 본다).
 *  - 경고는 WARN·경고·주의만(정지·stop 은 정상 끝 줄에도 나온다 — '카메라 녹화 정지'·'정지 신호 수신됨').
 *  - 시각·[CH1:…] 머리 뒤 글이 WARN 으로 시작하면 오류 낱말이 있어도 경고. */
export const LINE_ALARM = /error|fail|exception|traceback|실패|오류|에러|❌|중단/i;
export const LINE_WARN = /warn|경고|주의/i;
const KV = /[A-Za-z_][\w.]*\s*=\s*[^\s,;)\]]*/g;
const LEAD = /^(?:\s*\[(?:[\d\-:. T,]+|CH\d[^\]]*)\]\s*)*/;
const WARN_START = /^(?:\w+:\s*)?\[?\s*warn(?:ing)?\b/i;
export function lineLevel(text: string): "alarm" | "warn" | "head" | "" {
  const body = text.replace(KV, " ");
  if (WARN_START.test(text.replace(LEAD, ""))) return "warn";
  if (LINE_ALARM.test(body)) return "alarm";
  if (LINE_WARN.test(body)) return "warn";
  return text.startsWith("#") ? "head" : "";
}
