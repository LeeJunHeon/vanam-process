// 인라인 스퍼터(In-Line Sputter, SNTEK 12-SN-045) 장비 ID — 운영 INLINE, 시뮬레이터 INLINE-SIM(장비 저장소 In-Line-Sputter v2/inline).
// 순수(DB 없음) — 서버·화면·스크립트가 같이 쓴다. 챔버12(lib/ops2/ch12/ids.ts)와 같은 모양.
// 구역(장비 hub.CONTEXTS): ll(Load Lock)·pc(Process Chamber)·auto(Full Auto) — run_start·run_end data.chamber, event context.chamber,
// state.chambers 의 키. 구역에 속하지 않는 사건(PLC 연결·통신 시간 등)은 장비가 chamber "shared" 로 보낸다(공정에 붙이지 않음).
export const INLINE_BASE = "INLINE";
/** 화면에 보이는 장비 이름(메뉴 이름과 같음) */
export const INLINE_NAME = "In-Line Sputter";

/** 인라인 장비인가(INLINE·INLINE-SIM) */
export function isInline(equipment: string | null | undefined): boolean {
  const e = String(equipment ?? "");
  return e === INLINE_BASE || e === `${INLINE_BASE}-SIM`;
}

export const INLINE_ZONES = ["ll", "pc", "auto"] as const;
export type InlineZone = (typeof INLINE_ZONES)[number];
export const isInlineZone = (v: unknown): v is InlineZone => typeof v === "string" && (INLINE_ZONES as readonly string[]).includes(v);
/** 구역 이름(장비 묶음 chambers[].label 이 있으면 그것을 먼저 — 이것은 묶음을 아직 못 받았을 때) */
export const INLINE_ZONE_LABEL: Record<InlineZone, string> = { ll: "Load Lock", pc: "Process Chamber", auto: "Full Auto" };

/** 화면을 다시 열 때 첫 묶음에 구역별로 더 읽는 사건의 구역(챔버12 FIRST_CONTEXTS 와 같은 뜻) */
export const INLINE_FIRST_CONTEXTS = ["ll", "pc", "auto", "shared"] as const;

/** 레시피 저장 kind — 25 항목 × 10 단계 표 하나(장비 recipe.py inline-recipe/1). rows = [{no, steps[10]}] 25 개 */
export const INLINE_RECIPE_KINDS = ["inline"] as const;
export type InlineRecipeKind = (typeof INLINE_RECIPE_KINDS)[number];
