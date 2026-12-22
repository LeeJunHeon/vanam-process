// 인라인 스퍼터 레시피(25 항목 × 10 단계 표 하나 — 장비 v2/inline/recipe.py inline-recipe/1)의 웹 쪽(순수: DB·React 없음).
// 검사 기준은 장비 묶음 recipe(항목 번호·이름·단위·배수 scale·범위 min/max·항목 25 enum STOP/RUN/END) — 웹 코드에 숫자를 따로 적지 않는다.
// 저장 행(ops2_recipe.rows) = [{no: 1..25, steps: [단계 1..10 값]}] — 장비 레시피 JSON 의 items 와 같은 모양(그대로 RECIPE_WRITE 에 넣는다).
// 검사 규칙은 장비 recipe.check 와 같다: 숫자·범위·(값 × 배수)가 PLC 정수(−32768~32767)로 맞음, 항목 25 는 STOP/RUN/END.
// .rcp(예전 화면 RECIPE.vi): 빅 엔디언 u32 길이+문자열 "SNTEK RECIPE DATA", u32 행(25)·열(10), 칸마다 u32 길이 + 글자(cp949).
//   칸 글자는 숫자와 STOP/RUN/END 뿐이라 ASCII 로 쓰고, 읽을 때는 EUC-KR(cp949 와 같은 한국어 표)로 푼다.
export const INLINE_RECIPE_FORMAT = "inline-recipe/1";
export const RCP_MAGIC = "SNTEK RECIPE DATA";

export type RecipeItemDef = {
  no: number; used: boolean; name: string; unit: string; scale: number; min: number | null; max: number | null; enum: string[] | null;
  confirmed?: boolean; note?: string;
};
export type InlineRecipeEnv = { inline: true; format: string; items: RecipeItemDef[]; steps: number; plcBase: string | null };
export type Cell = number | string;
export type InlineRow = { no: number; steps: Cell[] };
export type CellIssue = { item: number; step: number; text: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const numOr = (v: unknown, d: number | null) => (typeof v === "number" && Number.isFinite(v) ? v : d);

/** 묶음 recipe → 검사 환경(형식이 inline-recipe/1 이 아니거나 항목이 없으면 null — 화면은 '장비 정보를 받는 중') */
export function inlineRecipeEnvOf(bundle: unknown): InlineRecipeEnv | null {
  const r = isObj(bundle) && isObj(bundle.recipe) ? bundle.recipe : null;
  if (!r || r.format !== INLINE_RECIPE_FORMAT || !Array.isArray(r.items) || !r.items.length) return null;
  const items: RecipeItemDef[] = r.items.filter(isObj).map((it) => ({
    no: Number(it.no), used: it.used !== false, name: String(it.name ?? ""), unit: String(it.unit ?? ""),
    scale: numOr(it.scale, 1) || 1, min: numOr(it.min, null), max: numOr(it.max, null),
    enum: Array.isArray(it.enum) ? it.enum.map(String) : null,
    confirmed: it.confirmed !== false, note: typeof it.note === "string" ? it.note : "",
  }));
  const steps = numOr(r.steps, 10) ?? 10;
  return { inline: true, format: INLINE_RECIPE_FORMAT, items, steps, plcBase: typeof r.plcBase === "string" ? r.plcBase : null };
}

/** 묶음 판이 웹이 아는 것과 다른가 — 인라인 웹 검사는 묶음 recipe 정의를 그대로 쓰므로 형식만 본다 */
export function inlineOutdated(bundle: unknown): boolean {
  const r = isObj(bundle) && isObj(bundle.recipe) ? bundle.recipe : null;
  return !!r && r.format !== INLINE_RECIPE_FORMAT;
}

/** 빈 레시피 — 숫자 0, 항목 25 는 단계 1 END·나머지 STOP(장비 recipe.blank 와 같음) */
export function blankRows(env: InlineRecipeEnv): InlineRow[] {
  return env.items.map((it) => ({
    no: it.no,
    steps: Array.from({ length: env.steps }, (_, s) => (it.enum ? (s === 0 ? it.enum[it.enum.length - 1] : it.enum[0]) : 0)),
  }));
}

const isFlagItem = (it: RecipeItemDef) => !!it.enum;

/** 칸 하나 검사 — 오류 글(없으면 null) */
export function checkCell(it: RecipeItemDef, v: unknown): string | null {
  if (isFlagItem(it)) {
    return typeof v === "string" && it.enum!.includes(v.toUpperCase()) ? null : `${it.enum!.join("/")} 중 하나`;
  }
  if (typeof v !== "number" || !Number.isFinite(v)) return "숫자가 아님";
  const lo = it.min ?? 0, hi = it.max ?? 32767;
  if (v < lo || v > hi) return `범위 ${lo}~${hi}`;
  const w = v * (it.scale || 1);
  if (Math.abs(w - Math.round(w)) > 1e-6) return `소수 자리가 PLC 정수로 안 맞음(배수 ${it.scale})`;
  if (Math.round(w) < -32768 || Math.round(w) > 32767) return "PLC 워드 범위 밖";
  return null;
}

/** 레시피 행 전체 검사 — 칸별 오류와 형식 오류(항목·단계 수) */
export function checkInlineRows(rows: unknown, env: InlineRecipeEnv): { errors: string[]; cells: CellIssue[] } {
  const errors: string[] = [];
  const cells: CellIssue[] = [];
  if (!Array.isArray(rows) || rows.length !== env.items.length) {
    return { errors: [`항목 수 ${Array.isArray(rows) ? rows.length : 0}(${env.items.length} 이어야)`], cells };
  }
  env.items.forEach((it, i) => {
    const r = rows[i];
    if (!isObj(r) || r.no !== it.no || !Array.isArray(r.steps)) { errors.push(`항목 ${it.no}: 형식 오류`); return; }
    if (r.steps.length !== env.steps) { errors.push(`항목 ${it.no}: 단계 수 ${r.steps.length}(${env.steps} 이어야)`); return; }
    r.steps.forEach((v, s) => {
      const t = checkCell(it, v);
      if (t) { cells.push({ item: it.no, step: s + 1, text: t }); errors.push(`항목 ${it.no}(${it.name}) 단계 ${s + 1}: ${t}`); }
    });
  });
  return { errors, cells };
}

export function inlineCheckSummary(rows: unknown, env: InlineRecipeEnv) {
  const r = checkInlineRows(rows, env);
  return { errors: r.errors.length, warnings: 0, first: r.errors[0] ?? null };
}

/** 글 → 칸 값(숫자 항목은 숫자, 항목 25 는 대문자 글). 빈 글은 0 */
export function parseCell(it: RecipeItemDef, text: string): Cell {
  const t = text.trim();
  if (isFlagItem(it)) return t.toUpperCase();
  if (!t) return 0;
  const n = Number(t);
  return Number.isFinite(n) ? n : t;
}

/** 칸 값 → 글(예전 화면처럼 정수는 정수로) */
export function cellText(v: unknown): string {
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(10)));
  return v === null || v === undefined ? "" : String(v);
}

/** 두 칸이 같은가(숫자는 배수 단위로, 글은 대문자로) */
export function sameCell(it: RecipeItemDef, a: unknown, b: unknown): boolean {
  if (isFlagItem(it)) return String(a ?? "").toUpperCase() === String(b ?? "").toUpperCase();
  if (typeof a !== "number" || typeof b !== "number") return false;
  return Math.round(a * (it.scale || 1)) === Math.round(b * (it.scale || 1));
}

/** 저장 레시피와 PLC 값(state.plcRecipe.items)이 다른 칸 — "항목:단계" 집합. PLC 값이 없으면 null(비교하지 않음) */
export function diffWithPlc(rows: InlineRow[], plc: unknown, env: InlineRecipeEnv): Set<string> | null {
  if (!Array.isArray(plc) || plc.length !== env.items.length) return null;
  const out = new Set<string>();
  env.items.forEach((it, i) => {
    const p = plc[i];
    const r = rows[i];
    if (!isObj(p) || !Array.isArray(p.steps) || !r) return;
    for (let s = 0; s < env.steps; s++) if (!sameCell(it, r.steps[s], p.steps[s])) out.add(`${it.no}:${s + 1}`);
  });
  return out;
}

/** PLC 값 → 저장 행 모양(같은 25 × 10) — 'PLC 값으로 새 레시피' */
export function rowsFromPlc(plc: unknown, env: InlineRecipeEnv): InlineRow[] | null {
  if (!Array.isArray(plc) || plc.length !== env.items.length) return null;
  return env.items.map((it, i) => {
    const p = plc[i] as { steps?: unknown[] };
    return { no: it.no, steps: Array.from({ length: env.steps }, (_, s) => (Array.isArray(p?.steps) ? (p.steps[s] as Cell) : 0)) };
  });
}

/** 장비 RECIPE_WRITE·RECIPE_SAVE 의 recipe 인자(장비 recipe.from_json 이 받는 모양) */
export function deviceRecipe(name: string, rows: InlineRow[]): Obj {
  return { format: INLINE_RECIPE_FORMAT, name, source: "web", meta: {}, items: rows.map((r) => ({ no: r.no, steps: [...r.steps] })) };
}

// ───────────── .rcp ─────────────
export class RcpError extends Error {}

/** .rcp 바이트 → 행(25 × 10). 크기·머리·숫자 오류는 RcpError */
export function parseRcp(bytes: Uint8Array, env: InlineRecipeEnv): InlineRow[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder("euc-kr");
  let p = 0;
  const u32 = () => {
    if (p + 4 > bytes.length) throw new RcpError(".rcp 가 짧음");
    const v = dv.getUint32(p, false);
    p += 4;
    return v;
  };
  const st = () => {
    const n = u32();
    if (n > 4096 || p + n > bytes.length) throw new RcpError(".rcp 글자 길이 오류");
    const v = dec.decode(bytes.subarray(p, p + n));
    p += n;
    return v;
  };
  if (st() !== RCP_MAGIC) throw new RcpError(`.rcp 머리 글자가 '${RCP_MAGIC}' 가 아님`);
  const rows = u32(), cols = u32();
  if (rows !== env.items.length || cols !== env.steps) throw new RcpError(`.rcp 크기 ${rows}×${cols}(${env.items.length}×${env.steps} 이어야)`);
  return env.items.map((it) => {
    const steps: Cell[] = [];
    for (let c = 0; c < cols; c++) {
      const raw = st().trim();
      if (isFlagItem(it)) { steps.push(raw.toUpperCase()); continue; }
      const n = Number(raw || "0");
      if (!Number.isFinite(n)) throw new RcpError(`항목 ${it.no} 값 '${raw}' 이 숫자가 아님`);
      steps.push(n);
    }
    return { no: it.no, steps };
  });
}

/** 행 → .rcp 바이트(읽기와 반대 — 예전 화면과 주고받을 때). 칸 글자는 ASCII 만 */
export function writeRcp(rows: InlineRow[], env: InlineRecipeEnv): Uint8Array {
  const parts: number[] = [];
  const u32 = (v: number) => parts.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  const st = (s: string) => {
    if (!/^[\x20-\x7e]*$/.test(s)) throw new RcpError(`.rcp 칸 글자는 영문·숫자만('${s}')`);
    u32(s.length);
    for (let i = 0; i < s.length; i++) parts.push(s.charCodeAt(i));
  };
  st(RCP_MAGIC);
  u32(env.items.length);
  u32(env.steps);
  env.items.forEach((it, i) => {
    const r = rows[i];
    for (let s = 0; s < env.steps; s++) st(isFlagItem(it) ? String(r?.steps[s] ?? "") : cellText(Number(r?.steps[s] ?? 0)));
  });
  return Uint8Array.from(parts);
}
