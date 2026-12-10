// 챔버12 v1 로그 파일(NAS) 읽기 — 폴더·파일 읽기, 캐시, 상태(폴더 없음·권한 없음·읽는 중 깨짐), 목록·상세 내용.
// 뿌리: 환경 변수 CH12_LOG_ROOT(기본 /data/vanam_sputter — 배포는 NAS /volume1/VanaM_Sputter 를 읽기 전용으로 붙인다).
//   상세   Sputter/Logs/CH1&2/CH1 · CH2 (*.txt) · Plasma_Cleaning (PC_*.log)
//   전체 요약 Sputter/Calib/Database/Ch{n}_log.csv
//   성공 요약 Process_log/CH{n}.xlsx('Main Process'·'Plasma Cleaning')
// 캐시: 폴더 목록은 폴더 수정 시각이 같고 60 s 안이면 그대로(파일마다 stat 하지 않는다 — 이름의 시각으로 정렬).
//   상세 파일은 이름에 시각이 있으면 내용을 읽지 않는다(옛 이름 — ms 없음·이름 없음·끝 _k — 포함). 이름에 시각이 없는 파일만 머리 구간을 읽는다.
//   CSV·엑셀·점 이름 파일 구간은 파일 수정 시각·크기가 같으면 그대로. 읽다가 깨지면(복사 중 등) 직전 정상 값을 쓰고 상태에 '깨짐'을 남긴다.
// 경로: 상세 파일은 id 모양(core.parseId)을 보고, 그 폴더 목록에 실제로 있는 이름만 연다(경로 탈출 차단).
import { createReadStream, promises as fsp } from "node:fs";
import path from "node:path";
import readExcelFile from "read-excel-file/node";
import {
  coreOf, csvTable, filterCheck, matchPc, matchRows, newestFirst, pageOf, parseId, parseNames, passes, segmentFiles,
  segmentsOf, sheetTable, wallText, NOTE_KEY, noteGroups, noteOwner, pickNote, spanPrefixes, type Column, type Core, type DetailFile, type Filter, type NoteProc, type Segment, type Src, type SumRow,
  type Table, type View,
} from "./core";
import { checkText, NoteUnavailable, ownedNotes, saveNote, type Note, type NoteStore, type NoteTarget, type SaveResult } from "./note";

export const DEFAULT_ROOT = "/data/vanam_sputter";
export const MAX_TEXT = 2 * 1024 * 1024;
const LIST_TTL_MS = 60_000;

export function rootDir(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.env.CH12_LOG_ROOT || DEFAULT_ROOT);   // 실행 때 정해지는 NAS 경로 — 빌드 추적 밖
}
const DETAIL_DIR: Record<Src, string[]> = {
  ch1: ["Sputter", "Logs", "CH1&2", "CH1"], ch2: ["Sputter", "Logs", "CH1&2", "CH2"], pc: ["Sputter", "Logs", "CH1&2", "Plasma_Cleaning"],
};
export const relCsv = (ch: 1 | 2) => path.join("Sputter", "Calib", "Database", `Ch${ch}_log.csv`);
export const relXlsx = (ch: 1 | 2) => path.join("Process_log", `CH${ch}.xlsx`);
export const relDir = (src: Src) => path.join(...DETAIL_DIR[src]);

// ───────── 파일 읽기(시험에서 바꿔 끼운다 — 권한 없음 등) ─────────
export type Io = {
  readdir(p: string): Promise<string[]>;
  stat(p: string): Promise<{ mtimeMs: number; size: number; isDirectory(): boolean }>;
  readFile(p: string): Promise<Buffer>;
  readRange(p: string, start: number, end: number): Promise<Buffer>;
  realpath(p: string): Promise<string>;
};
const realIo: Io = {
  readdir: (p) => fsp.readdir(p),
  stat: (p) => fsp.stat(p),
  readFile: (p) => fsp.readFile(p),
  realpath: (p) => fsp.realpath(p),
  async readRange(p, start, end) {
    const fh = await fsp.open(p, "r");
    try {
      const buf = Buffer.alloc(Math.max(0, end - start));
      let off = 0;
      while (off < buf.length) {
        const { bytesRead } = await fh.read(buf, off, buf.length - off, start + off);
        if (!bytesRead) break;
        off += bytesRead;
      }
      return buf.subarray(0, off);
    } finally { await fh.close(); }
  },
};
let io: Io = realIo;
/** 시험용 — null 이면 실제 파일 읽기. 캐시도 비운다 */
export function setIoForTest(x: Io | null): void { io = x ?? realIo; clearCaches(); }
export function clearCaches(): void { fileCache.clear(); dirCache.clear(); inflight.clear(); segCache.clear(); }

// ───────── 상태 ─────────
export type State = "ok" | "missing" | "denied" | "broken" | "io";
export type SourceStatus = {
  key: string; label: string; path: string; state: State; message: string;
  mtime: string | null; size: number | null; stale: boolean;
};
const errCode = (e: unknown) => (e && typeof e === "object" && "code" in e ? String((e as { code: unknown }).code) : "");
function classify(e: unknown, isDir: boolean): { state: State; message: string } {
  const c = errCode(e);
  if (c === "ENOENT" || c === "ENOTDIR") return { state: "missing", message: isDir ? "폴더 없음. NAS 연결과 경로를 확인하세요" : "파일 없음" };
  if (c === "EACCES" || c === "EPERM") return { state: "denied", message: "권한 없음. 웹 서버가 NAS 폴더를 읽을 수 없습니다" };
  return { state: "io", message: `읽기 실패${c ? `(${c})` : ""}` };
}
const okStatus = (key: string, label: string, rel: string, st?: { mtimeMs: number; size: number }): SourceStatus =>
  ({ key, label, path: rel, state: "ok", message: "", mtime: st ? new Date(st.mtimeMs).toISOString() : null, size: st?.size ?? null, stale: false });

// ───────── 캐시 ─────────
type Cached = { mtimeMs: number; size: number; value: unknown; status: SourceStatus };
const fileCache = new Map<string, Cached>();
const dirCache = new Map<string, { mtimeMs: number; at: number; names: string[] }>();
const inflight = new Map<string, Promise<unknown>>();

function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const p = inflight.get(key) as Promise<T> | undefined;
  if (p) return p;
  const q = fn().finally(() => inflight.delete(key));
  inflight.set(key, q);
  return q;
}

/** 파일 하나를 읽어 parse — 수정 시각·크기가 같으면 캐시. 깨지면 직전 정상 값(stale) */
async function cachedFile<T>(key: string, label: string, rel: string, parse: (buf: Buffer) => Promise<T> | T): Promise<{ value: T | null; status: SourceStatus }> {
  const abs = path.join(/*turbopackIgnore: true*/ rootDir(), rel);
  return once(`f:${abs}`, async () => {
    let st: { mtimeMs: number; size: number; isDirectory(): boolean };
    try { st = await io.stat(abs); } catch (e) {
      fileCache.delete(abs);
      return { value: null, status: { ...okStatus(key, label, rel), ...classify(e, false) } };
    }
    const prev = fileCache.get(abs);
    if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) return { value: prev.value as T | null, status: prev.status };
    let buf: Buffer;
    try { buf = await io.readFile(abs); } catch (e) {
      return { value: null, status: { ...okStatus(key, label, rel, st), ...classify(e, false) } };
    }
    try {
      const value = await parse(buf);
      const status = okStatus(key, label, rel, st);
      fileCache.set(abs, { mtimeMs: st.mtimeMs, size: st.size, value, status });
      return { value, status };
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      const good = prev && prev.status.state === "ok" ? prev : prev?.status.stale ? prev : null;
      const status: SourceStatus = { ...okStatus(key, label, rel, st), state: "broken", stale: !!good,
        message: `읽는 중 깨짐(${why.slice(0, 120)})${good ? ". 직전 정상 값을 보입니다" : ""}` };
      if (good) fileCache.set(abs, { mtimeMs: st.mtimeMs, size: st.size, value: good.value, status });
      return { value: (good?.value as T) ?? null, status };
    }
  });
}

const utf8 = (buf: Buffer) => new TextDecoder("utf-8", { fatal: true }).decode(buf);

/** 전체 요약 CSV */
export function csvOf(ch: 1 | 2) {
  return cachedFile(`csv${ch}`, `전체 요약 CH${ch}`, relCsv(ch), (b) => csvTable(utf8(b), ch));
}

type Book = { main: Table; pc: Table };
/** 성공 요약 엑셀(두 시트) */
export function xlsxOf(ch: 1 | 2) {
  return cachedFile(`xlsx${ch}`, `성공 요약 CH${ch}`, relXlsx(ch), async (b): Promise<Book> => {
    const sheets = await readExcelFile(b);
    const pick = (name: string) => sheets.find((s) => s.sheet.trim() === name)?.data as unknown[][] | undefined;
    const m = pick("Main Process"), p = pick("Plasma Cleaning");
    if (!m && !p) throw new Error("'Main Process'·'Plasma Cleaning' 시트가 없음");
    const empty: Table = { columns: [], rows: [] };
    return { main: m ? sheetTable(m, ch, `m${ch}`) : empty, pc: p ? sheetTable(p, ch, `p${ch}`) : empty };
  });
}

// ───────── 상세 파일 목록 ─────────
async function listNames(src: Src): Promise<{ names: string[]; status: SourceStatus }> {
  const rel = relDir(src), abs = path.join(/*turbopackIgnore: true*/ rootDir(), rel);
  const label = src === "pc" ? "상세 Plasma Cleaning" : `상세 ${src.toUpperCase()}`;
  return once(`d:${abs}`, async () => {
    let st: { mtimeMs: number; size: number; isDirectory(): boolean };
    try {
      st = await io.stat(abs);
      if (!st.isDirectory()) return { names: [], status: { ...okStatus(`dir-${src}`, label, rel), state: "missing" as State, message: "폴더가 아님" } };
    } catch (e) {
      dirCache.delete(abs);
      return { names: [], status: { ...okStatus(`dir-${src}`, label, rel), ...classify(e, true) } };
    }
    const c = dirCache.get(abs);
    if (c && c.mtimeMs === st.mtimeMs && Date.now() - c.at < LIST_TTL_MS) return { names: c.names, status: okStatus(`dir-${src}`, label, rel, st) };
    try {
      const names = await io.readdir(abs);
      dirCache.set(abs, { mtimeMs: st.mtimeMs, at: Date.now(), names });
      return { names, status: okStatus(`dir-${src}`, label, rel, st) };
    } catch (e) {
      return { names: c?.names ?? [], status: { ...okStatus(`dir-${src}`, label, rel, st), ...classify(e, true), stale: !!c } };
    }
  });
}

type SegCache = { mtimeMs: number; size: number; segs: Segment[] };
const segCache = new Map<string, SegCache>();

/** 점 이름 파일 → 구간(수정 시각·크기 기준 캐시 — 이 파일만 stat) */
async function segmentsFor(src: Src, file: string): Promise<{ segs: Segment[]; error: string | null }> {
  const abs = path.join(/*turbopackIgnore: true*/ rootDir(), relDir(src), file);
  try {
    const st = await io.stat(abs);
    const c = segCache.get(abs);
    if (c && c.mtimeMs === st.mtimeMs && c.size === st.size) return { segs: c.segs, error: null };
    const segs = segmentsOf(await io.readFile(abs));
    segCache.set(abs, { mtimeMs: st.mtimeMs, size: st.size, segs });
    return { segs, error: null };
  } catch (e) {
    return { segs: segCache.get(abs)?.segs ?? [], error: classify(e, false).message };
  }
}

/** 상세 파일(점 이름 구간 포함) — 시각 오름차순, 시각 없는 파일은 맨 뒤 */
export async function detailFiles(src: Src): Promise<{ files: DetailFile[]; dotted: string[]; status: SourceStatus; notes: string[] }> {
  const { names, status } = await listNames(src);
  const { files, dotted } = parseNames(src, names);
  const notes: string[] = [];
  for (const f of dotted) {
    const { segs, error } = await segmentsFor(src, f);
    if (error) notes.push(`${f}: ${error}`);
    files.push(...segmentFiles(src, f, segs));
  }
  const at = (x: DetailFile) => (Number.isFinite(x.t) ? x.t : Infinity);
  files.sort((a, b) => (at(a) === at(b) ? 0 : at(a) < at(b) ? -1 : 1) || a.id.localeCompare(b.id));
  return { files, dotted, status, notes };
}

// ───────── 목록 ─────────
export type FileRef = { id: string; file: string; seg: number | null; time: string };
/** noteKey = 비고 후보의 첫 키(쓸 때 보내는 값 — 그 공정을 가리킨다, 없으면 비고를 붙일 수 없는 줄 — 요약 줄이 있는 공정은 줄 키,
 *  파일만 있는 공정은 파일 키). note = 그 공정에 보이는 비고(core.noteOwner·pickNote) */
export type OutRow = {
  key: string; t: number; time: string; name: string; result: string; ch: 1 | 2; core: Core; values: string[]; file: FileRef | null;
  noteKey: string | null; note: Note | null;
};
/** 비고 상태 — 표가 없거나 DB 가 안 되면 available false(로그는 그대로, 비고만 '사용할 수 없음') */
export type NoteState = { available: boolean; reason: string };
export type ListResult = {
  view: View; src: Src; columns: Column[]; rows: OutRow[]; total: number; page: number; pages: number; size: number;
  sources: SourceStatus[]; notes: string[]; root: string; noteState: NoteState;
};
export const NO_TIME = "시각 없음";
const ref = (f: DetailFile | null | undefined): FileRef | null => (f ? { id: f.id, file: f.file, seg: f.seg, time: wallText(f.t, true) || NO_TIME } : null);

/** 두 엑셀의 같은 시트를 열 이름으로 합친다(앞에 '챔버' 열) */
function mergeTables(parts: Table[]): Table {
  const names: string[] = ["챔버"], meta = new Map<string, Column>([["챔버", { name: "챔버" }]]);
  for (const t of parts) for (const c of t.columns) if (!meta.has(c.name)) { meta.set(c.name, c); names.push(c.name); }
  const rows = parts.flatMap((t) => t.rows.map((r) => {
    const byName = new Map(t.columns.map((c, i) => [c.name, r.values[i] ?? ""]));
    return { ...r, values: names.map((n) => (n === "챔버" ? `CH${r.ch}` : byName.get(n) ?? "")) };
  }));
  return { columns: names.map((n) => meta.get(n)!), rows };
}

/** 한 원본의 시간 줄 — CH1·CH2 는 전체 요약 줄 + 성공 요약 Main Process 줄(matchRows), Plasma Cleaning 은 두 엑셀의 PC 줄(matchPc).
 *  세 보기·비고 읽기·쓰기가 모두 이것을 쓴다(같은 공정 = 같은 후보) */
async function timeline(src: Src) {
  const det = await detailFiles(src);
  const ch = (src === "ch2" ? 2 : 1) as 1 | 2;
  if (src !== "pc") {
    const [c, x] = await Promise.all([csvOf(ch), xlsxOf(ch)]);
    const csvRows = c.value?.rows ?? [], mainRows = x.value?.main.rows ?? [];
    const match = matchRows([...csvRows, ...mainRows], det.files);
    const groups = noteGroups([...csvRows, ...mainRows], match, det.files, () => src);
    return { det, ch, c, x, xs: null, csvRows, mainRows, pc: null, match, groups };
  }
  const xs = await Promise.all([xlsxOf(1), xlsxOf(2)]);
  const pc = mergeTables(xs.map((x) => x.value?.pc).filter((t): t is Table => !!t && t.columns.length > 0));
  const match = matchPc(pc.rows, det.files);
  const groups = noteGroups(pc.rows, match, det.files, (r) => `pc${r.ch}`);
  return { det, ch, c: null, x: null, xs, csvRows: [] as SumRow[], mainRows: [] as SumRow[], pc, match, groups };
}

const NOTE_TIMEOUT_MS = 4000;
const notePrefixes = (src: Src) => (src === "pc" ? ["f:pc/", "r:pc1@", "r:pc2@"] : [`f:${src}/`, `r:${src}@`]);
const whyNot = (e: unknown) => (e instanceof NoteUnavailable ? e.message : "비고 읽기 실패");
function timeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((ok, no) => {
    const t = setTimeout(() => no(new NoteUnavailable("DB 응답 없음")), ms);
    p.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); no(e); });
  });
}

/** 이 원본의 비고 모두(DB 한 번) — 안 되면 빈 목록과 까닭 */
async function loadNotes(store: NoteStore | null | undefined, src: Src): Promise<{ list: Note[]; state: NoteState }> {
  if (!store) return { list: [], state: { available: false, reason: "비고 저장소가 연결되지 않음" } };
  try {
    return { list: await timeout(store.byPrefix(notePrefixes(src)), NOTE_TIMEOUT_MS), state: { available: true, reason: "" } };
  } catch (e) {
    return { list: [], state: { available: false, reason: whyNot(e) } };
  }
}

export async function listView(view: View, src: Src, f: Filter, page = 1, size = 50, store?: NoteStore | null): Promise<ListResult | { error: string }> {
  const bad = filterCheck(f);
  if (bad) return { error: bad };
  if (view === "all" && src === "pc") return { error: "전체 요약은 CH1·CH2 만" };
  size = Math.min(200, Math.max(1, Math.floor(size) || 50));
  const [tl, nt] = await Promise.all([timeline(src), loadNotes(store, src)]);
  const { det, groups, match } = tl;
  const sources: SourceStatus[] = [det.status];
  const notes: string[] = [...det.notes];
  if (tl.c && tl.x) {
    if (view === "success") sources.push(tl.x.status, tl.c.status);
    else if (view === "all" || view === "files") sources.push(tl.c.status, tl.x.status);
  } else if (tl.xs && view !== "all") sources.push(...tl.xs.map((x) => x.status));
  // 비고마다 주인 공정(정확히 같은 키, 없으면 줄 범위) — 주인 없는 비고는 어디에도 보이지 않는다
  const owned = new Map<NoteProc, Note[]>();
  for (const n of nt.list) {
    const p = noteOwner(n.key, groups);
    if (!p) continue;
    if (!owned.has(p)) owned.set(p, []);
    owned.get(p)!.push(n);
  }
  const noteOf = (p: NoteProc | undefined) => ({ noteKey: p?.cands[0] ?? null, note: p ? pickNote(p.cands, owned.get(p) ?? []) : null });
  const keep = (rows: OutRow[], extra: (r: OutRow) => string) => {
    const kept = newestFirst(rows.filter((r) => passes(f, r.t, r.result, r.name, `${extra(r)}\n${r.note?.text ?? ""}`)));
    const pg = pageOf(kept, page, size);
    return { rows: pg.items, total: pg.total, page: pg.page, pages: pg.pages };
  };

  if (view === "files") {
    // 상세 파일 목록 — 결과는 그 파일을 찾은 요약 줄에서(전체 요약 줄 먼저, 없으면 성공 요약 줄, 둘 다 없으면 빈칸)
    const back = new Map<string, SumRow>();
    const sum = src === "pc" ? tl.pc!.rows : [...tl.csvRows, ...tl.mainRows];
    for (const r of sum) {
      const fl = match.get(r.key);
      if (fl && !back.has(fl.id)) back.set(fl.id, r);
    }
    const columns: Column[] = [{ name: "시각" }, { name: "공정 이름" }, { name: "결과" }, { name: "파일" }, ...(src === "pc" ? [{ name: "챔버" }] : [])];
    const rows: OutRow[] = det.files.map((d) => {
      const s = back.get(d.id);
      const result = s?.result ?? "";
      const time = wallText(d.t, true) || NO_TIME;
      const file = d.seg ? `${d.file} · 구간 ${d.seg}` : d.file;
      return { key: d.id, t: d.t, time, name: d.name, result, ch: d.ch,
        core: { time, name: d.name, result, dur: "", pressure: "", gas: "", target: "", power: "" },
        values: [time, d.name, result, file, ...(src === "pc" ? [`CH${d.ch}`] : [])], file: ref(d), ...noteOf(groups.byFile.get(d.id)) };
    });
    return { view, src, columns, ...keep(rows, (r) => r.file?.file ?? ""), size, sources, notes, root: rootDir(), noteState: nt.state };
  }

  let table: Table = { columns: [], rows: [] };
  let kind: "csv" | "main" | "pc" = "csv";
  if (src === "pc") { table = tl.pc!; kind = "pc"; }
  else if (view === "all") table = tl.c?.value ?? table;
  else { table = tl.x?.value?.main ?? table; kind = "main"; }
  const rows: OutRow[] = table.rows.map((r) => ({
    key: r.key, t: r.t, time: r.time, name: r.name, result: r.result, ch: r.ch, core: coreOf(kind, table.columns, r), values: r.values,
    file: ref(match.get(r.key) ?? null), ...noteOf(groups.byRow.get(r.key)),
  }));
  return { view, src, columns: table.columns, ...keep(rows, () => ""), size, sources, notes, root: rootDir(), noteState: nt.state };
}

// ───────── 비고 읽기·쓰기(그 공정을 가리키는 키 하나 → 후보는 목록과 같은 규칙으로 서버가 구한다) ─────────
const srcOfKey = (key: string): Src | null => {
  const m = /^(?:f:(ch1|ch2|pc)\/|r:(ch1|ch2|pc)[12]?@)/.exec(key);
  return m ? ((m[1] ?? m[2]) as Src) : null;
};

/** 키 하나 → 그 키의 주인 공정(core.noteOwner — 목록과 같은 규칙). 규칙 밖 키·주인 없는 키는 null */
export async function noteTarget(key: unknown): Promise<(NoteTarget & { src: Src; cands: string[] }) | null> {
  if (typeof key !== "string" || !NOTE_KEY.test(key)) return null;
  const src = srcOfKey(key);
  if (!src) return null;
  const { groups } = await timeline(src);
  const proc = noteOwner(key, groups);
  if (!proc) return null;
  return { src, cands: proc.cands, prefixes: spanPrefixes(proc), owns: (k: string) => noteOwner(k, groups) === proc };
}

export type NoteRead = { key: string; note: Note | null; noteState: NoteState };
export async function readNote(key: unknown, store: NoteStore | null | undefined): Promise<NoteRead | { error: string; detail: string; status: number }> {
  const t = await noteTarget(key);
  if (!t) return { error: "bad_key", detail: "비고를 붙일 공정을 찾을 수 없음(규칙 밖 키)", status: 400 };
  if (!store) return { key: t.cands[0], note: null, noteState: { available: false, reason: "비고 저장소가 연결되지 않음" } };
  try {
    const ns = await timeout(ownedNotes(store, t), NOTE_TIMEOUT_MS);
    return { key: t.cands[0], note: pickNote(t.cands, ns), noteState: { available: true, reason: "" } };
  } catch (e) {
    return { key: t.cands[0], note: null, noteState: { available: false, reason: whyNot(e) } };
  }
}

/** 쓰기 — 본문 { key, text, prev: { key, updatedAt } | null } */
export async function writeNote(body: unknown, who: string, store: NoteStore | null | undefined): Promise<SaveResult> {
  const b = (body && typeof body === "object" ? body : {}) as { key?: unknown; text?: unknown; prev?: unknown };
  const p = b.prev as { key?: unknown; updatedAt?: unknown } | null | undefined;
  if (p !== null && !(p && typeof p === "object" && typeof p.key === "string" && typeof p.updatedAt === "string" && Number.isFinite(Date.parse(p.updatedAt)))) {
    return { ok: false, status: 400, error: "bad_prev", detail: "prev 는 null 또는 { key, updatedAt }" };
  }
  const bad = checkText(b.text);
  if (bad) return { ok: false, status: 400, error: "bad_text", detail: bad };
  const t = await noteTarget(b.key);
  if (!t) return { ok: false, status: 400, error: "bad_key", detail: "비고를 붙일 공정을 찾을 수 없음(규칙 밖 키)" };
  if (!store) return { ok: false, status: 503, error: "unavailable", detail: "비고를 사용할 수 없음(비고 저장소가 연결되지 않음)" };
  try {
    return await timeout(saveNote(store, t, b.text as string, p ? { key: p.key as string, updatedAt: p.updatedAt as string } : null, who), NOTE_TIMEOUT_MS * 2);
  } catch (e) {
    return { ok: false, status: 503, error: "unavailable", detail: `비고를 사용할 수 없음(${whyNot(e)})` };
  }
}

// ───────── 상세 내용 ─────────
export type DetailText = {
  id: string; src: Src; file: string; seg: number | null; name: string; time: string;
  mtime: string; size: number; length: number; omitted: number; text: string;
  prev: FileRef | null; next: FileRef | null;
};

async function locate(id: string): Promise<{ src: Src; abs: string; d: DetailFile | null; whole: boolean; list: DetailFile[] } | { error: string; status: number }> {
  const p = parseId(id);
  if (!p) return { error: "bad_id", status: 400 };
  const { files, dotted, status } = await detailFiles(p.src);
  if (status.state !== "ok" && !files.length) return { error: status.state === "denied" ? "denied" : "missing", status: status.state === "denied" ? 403 : 404 };
  const dir = path.join(/*turbopackIgnore: true*/ rootDir(), relDir(p.src));
  const abs = path.join(/*turbopackIgnore: true*/ dir, p.file);
  if (path.dirname(abs) !== dir) return { error: "bad_id", status: 400 };
  const d = files.find((x) => x.id === id) ?? null;
  const whole = !d && p.seg === null && dotted.includes(p.file);      // 점 이름 파일 전체(내려받기)
  if (!d && !whole) return { error: "not_found", status: 404 };
  try {                                                                 // 폴더 안의 링크가 밖을 가리키면 열지 않는다
    const [rd, rf] = await Promise.all([io.realpath(dir), io.realpath(abs)]);
    if (path.dirname(rf) !== rd) return { error: "bad_id", status: 400 };
  } catch (e) {
    const c = classify(e, false);
    return { error: c.state, status: c.state === "denied" ? 403 : 404 };
  }
  return { src: p.src, abs, d, whole, list: files };
}

export async function readDetail(id: string, max = MAX_TEXT): Promise<DetailText | { error: string; status: number }> {
  const at = await locate(id);
  if ("error" in at) return at;
  let st: { mtimeMs: number; size: number };
  try { st = await io.stat(at.abs); } catch (e) {
    const c = classify(e, false);
    return { error: c.state, status: c.state === "denied" ? 403 : 404 };
  }
  let start = 0, end = st.size;
  if (at.d?.seg) {
    const { segs } = await segmentsFor(at.src, at.d.file);
    const g = segs.find((s) => s.seg === at.d!.seg);
    if (!g) return { error: "not_found", status: 404 };
    start = g.start; end = Math.min(g.end, st.size);
  }
  const length = Math.max(0, end - start);
  let omitted = 0, buf: Buffer;
  try {
    if (length <= max) buf = await io.readRange(at.abs, start, end);
    else {
      buf = await io.readRange(at.abs, end - max, end);
      const nl = buf.indexOf(0x0a);
      const cut = nl >= 0 && nl < buf.length - 1 ? nl + 1 : 0;          // 끝 2 MB 의 첫 줄은 잘렸을 수 있다 — 다음 줄부터
      buf = buf.subarray(cut);
      omitted = length - buf.length;
    }
  } catch (e) {
    const c = classify(e, false);
    return { error: c.state, status: c.state === "denied" ? 403 : 500 };
  }
  const k = at.d ? at.list.findIndex((x) => x.id === at.d!.id) : -1;
  const near = (j: number) => (j >= 0 && j < at.list.length ? ref(at.list[j]) : null);
  return {
    id, src: at.src, file: at.d?.file ?? path.basename(at.abs), seg: at.d?.seg ?? null, name: at.d?.name ?? "", time: at.d ? wallText(at.d.t, true) : "",
    mtime: new Date(st.mtimeMs).toISOString(), size: st.size, length, omitted, text: new TextDecoder("utf-8").decode(buf),
    prev: k >= 0 ? near(k - 1) : null, next: k >= 0 ? near(k + 1) : null,
  };
}

/** 원본 내려받기 — 원본 파일 전체(점 이름 구간도 원본 파일) */
export async function openRaw(id: string): Promise<{ stream: NodeJS.ReadableStream; file: string; size: number } | { error: string; status: number }> {
  const at = await locate(id);
  if ("error" in at) return at;
  try {
    const st = await io.stat(at.abs);
    return { stream: createReadStream(at.abs), file: path.basename(at.abs), size: st.size };
  } catch (e) {
    const c = classify(e, false);
    return { error: c.state, status: c.state === "denied" ? 403 : 404 };
  }
}

/** 여섯 원본의 상태(폴더 3·CSV 2·엑셀 2) */
export async function allStatus(): Promise<SourceStatus[]> {
  const out: SourceStatus[] = [];
  for (const s of ["ch1", "ch2", "pc"] as Src[]) out.push((await listNames(s)).status);
  for (const ch of [1, 2] as const) out.push((await csvOf(ch)).status, (await xlsxOf(ch)).status);
  return out;
}

export type { Filter, Src, View };
