// 챔버K v2 장비 화면 — 브라우저 API(/api/ops2/[equipment]/v1/*) 모양과 값 표시.
// 계약: 챔버K v2 common/messages.py(envelope·state), chk/web_schema.py(묶음). 화면은 묶음 정의만 보고 그린다.
import type { BlockDefs } from "@/lib/ops2/chk/blocks";
import type { RecipeDefs } from "@/lib/ops2/chk/recipe";

export type Envelope<T = Record<string, unknown>> = {
  id: string; instance: string; seq: number; ts: string; type: string; data: T;
};

export type Perms = { canOperate: boolean; isAdmin: boolean; kinds: string[] };

export type Hello = {
  equipment?: string; instance?: string; program?: string; version?: string; runMode?: string;
  configVersion?: number; webSchemaHash?: string | null; writesAllowed?: boolean; deviceUtc?: string;
  commandKinds?: string[];                       // 노트북 로컬 화면(HMI 경로)에서 받는 명령 — local 모드 권한
  // 묶음 18(5-20 ②) — 노트북 조작 설정(view_stop 보기와 정지만 · unlock 잠금을 푼 뒤 조작 · always 항상 조작)·다시 잠그기까지(분).
  // 옛 장비(없음)는 지금처럼 보기와 정지만
  hmiControl?: string | null; hmiRelockMin?: number | null;
  web?: {
    online: boolean; lastSeenAt: string | null; holderInstance: string | null; sse: boolean;
    clockSkewMs: number | null; serverNow: string; label: string | null; hasSchema: boolean; perms: Perms;
  };
};

export type FieldDef = {
  column: string; name: string; type: string; unit: string; label: string; fmt: string; ownQuality?: boolean;
  summary?: string;                              // 1분 요약 방식 mean·max·min·last·any
  detail?: boolean; desc?: string; enumLabels?: Record<string, string> | null;   // 묶음 v11 — detail 은 '상세'에서만
  help?: string;                                 // 묶음 21 — 운전자용 설명(평소 보기 마우스 설명). 없으면 화면이 desc
  stateColumn?: string | null;                   // 묶음 12 — 값이 비고 이 상태 열이 ok 가 아니면 상태 이름을 값 자리에
  // 묶음 16 — 다른 열(column) 값에 따라 바뀌는 이름: labels[그 열 값][이 값] 이 있으면 그것, 없으면 enumLabels
  enumLabelsBy?: { column: string; labels: Record<string, Record<string, string>> } | null;
};
export type BlockDef = { name: string; label: string; worker: string; quality: string[]; fields: FieldDef[]; desc?: string };
/** 정지 순서 단계(묶음 stopSequence·allStopSequence) */
export type SeqStepDef = { no: number; act?: string; must?: boolean; desc?: string; label?: string; when?: string };
/** event 메시지 (context.source, context.kind) → 화면 이름·level(main 평소 로그 / detail 상세에서만) — 묶음 v11 */
export type EventKindDef = { source: string; kind: string; label: string; level: string; desc?: string | null };   // desc: 묶음 19
export type ArgDef = {
  name: string; type?: string; required?: boolean; min?: number | null; max?: number | null;
  paramMin?: string | null; paramMax?: string | null;
};
export type CommandDef = {
  kind: string; label: string; role?: string; sources?: string[]; args?: ArgDef[]; desc?: string;
  benchOk?: boolean;                             // 묶음 12 — bench(장비 쓰기 금지)에서도 받는 명령
  hmi?: string | null;                           // 묶음 18 — 노트북 경로: always(늘) · operate(노트북 조작을 열었을 때) · null(받지 않음)
};
export type ParamDef = {
  key: string; label?: string; unit?: string; type?: string; current?: unknown; default?: unknown; pending?: unknown;
  group?: string; min?: number | null; max?: number | null; enum?: unknown[] | null; pattern?: string | null;
  safety?: string; apply?: string; scope?: string; role?: string; webLocked?: boolean; desc?: string; note?: string;
  unused?: boolean;                                // 묶음 25(W-25 C2) — 아무 동작도 하지 않는 설정(평소 보기에서 숨김)
  v1Key?: string | null; v1Source?: string | null; v1Default?: unknown; pendingConfirm?: boolean;
  choices?: unknown[] | null;                    // 묶음 15 — int·float 의 허용 숫자 목록(있으면 선택 목록으로 그린다)
  enumLabels?: Record<string, string> | null;    // 묶음 17 — enum 값의 화면 이름(SPn_SOURCE "프로그램 값"·"장비 값")
};
/** 공정 중 수정 항목(묶음 adjust.items — blocks.ADJUST_ITEMS) */
export type AdjustItemDef = {
  device: string; item: string; key: string; apply?: string; whenLive?: string; rules?: string[]; settle?: boolean;
  label?: string; help?: string;                 // 묶음 v11 화면용
  param: { name: string; type: string; unit?: string; required?: boolean; min?: number | null; max?: number | null;
           paramMin?: string | null; paramMax?: string | null; paramScale?: number; minExclusive?: boolean; desc?: string };
};
export type Bundle = {
  hash: string; version: number;
  paramSchemaHash?: string;
  deviceConfigVersion?: number | null;           // schema API — current 를 덮은 장비 설정 버전
  configVersion?: number | null;                 // 묶음 머리(로컬 /api/v1/schema — 장비 설정 버전)
  webConfigVersion?: number | null;              // 그 버전의 웹 행이 있으면 같은 값, 없으면 null(묶음 current 그대로)
  params?: ParamDef[];
  commands?: CommandDef[];
  reasons?: { code: string; label: string; category?: string; help?: string }[];   // help: 묶음 21
  plcButtons?: { target: string; addr: string; label: string }[];
  states?: { name: string; label: string; kind: string }[];
  blocks?: Partial<BlockDefs>;
  stopSequence?: { steps?: SeqStepDef[]; endStopMustKeep?: number[] };
  allStopSequence?: { steps?: SeqStepDef[] };
  /** 묶음 29(W-30): 프로그램이 스스로 끄는 공정 출력 끄기(펌프·밸브 없음) */
  outputOffSequence?: { steps?: SeqStepDef[]; keeps?: string };
  eventKinds?: EventKindDef[];                   // 묶음 v11
  paramGroups?: { key: string; label: string }[];   // 묶음 v11 — 설정 묶음 이름
  eventSources?: { source: string; label: string }[];   // 묶음 13 — event context.source → 출처 이름
  recipe?: RecipeDefs;
  snapshot?: { tick?: FieldDef[]; process?: FieldDef[]; blocks?: BlockDef[] };
  events?: { kind: string; label: string }[];
  crossRules?: { id: string; keys: string[]; desc: string }[];
  adjust?: { command?: string; items?: AdjustItemDef[]; settleParam?: string };
  // 묶음 18(5-20 ③) — 수동 조작(블록을 하나씩 실행하는 공정). 없으면(옛 묶음) 수동 조작 탭을 숨긴다
  manual?: { commands?: string[]; blockTypes?: string[]; waitState?: string; label?: string; desc?: string };
  // 묶음 23(W-22) — 컨트롤러 값 바꾸기 범위. 없으면(옛 묶음) 컨트롤러 값 구역을 그리지 않는다
  devParams?: { read?: string; write?: string;
                writeItems?: { item: string; label: string; nos: number[]; unit: string; min: number | null; max: number | null; int: boolean }[];
                spTypes?: Record<string, string>; autoModes?: Record<string, string>; limitLabels?: Record<string, string> };
};

export type Link = { q?: string | null; age?: number | null };
/** state.adjust 한 항목 — scope live 지금 블록이 쓰는 중 · future 앞으로 올 블록 · done 쓰던 블록이 지남 · unused 안 씀.
 *  adjusted.t 는 장비 시계 epoch 초. busy = RF Pulse START 중(ADJUST_BUSY) */
export type AdjustState = {
  device: string; item: string; value: number | null; recipe: number | null;
  adjusted: { by?: string | null; t?: number | null; source?: string | null } | null;
  scope: "live" | "future" | "done" | "unused"; busy: boolean;
};
/** state.run.paused(묶음 13) — 일시정지 중일 때만. pausedS = 멈춘 지 몇 초 */
export type PauseInfo = {
  at?: number; no: string; type: string; label?: string; kind?: string; by?: string | null; source?: string | null;
  remainS?: number | null; pausedS?: number;
  opening?: boolean;                             // 묶음 30(W-30 보완 21) — 재개를 받아 셔터가 열리는 것을 기다리는 중
};
/** state.run.blocks 한 항목(묶음 13) — 펼친 블록(반복 안은 "5.2#2", 딜레이 행은 no "delay").
 *  status done·skipped·aborted(끝남) / running·paused(지금) / waiting(아직). start·end 는 장비 시계 epoch 초 */
export type RunBlock = {
  no: string; type: string; label?: string; status: string; start?: number | null; end?: number | null;
  durationS?: number | null; skip?: boolean; pause?: boolean; skipText?: string; pauseText?: string;
  pausedSec?: number; revision?: number; auto?: boolean;
};
/** state.run(묶음 13) — 판·지금 블록·멈춤은 늘, 블록 목록은 바뀌었을 때·10 초마다만(useChk2 가 blocksVersion 으로 기억) */
export type RunState = {
  revision: number; current: string | null; paused: PauseInfo | null; blocksVersion?: number;
  blocks?: RunBlock[]; delay?: { sec?: number; remainS?: number | null };
  editBase?: { revision: number; blocks: unknown[] };   // 묶음 14 — 순서 고치기 기준(장비가 실행하는 정리 목록), 판이 바뀔 때·10 초마다만
  manual?: ManualState;                          // 묶음 18 — 수동 조작 중일 때만
  waitText?: string | null;                      // 묶음 24(W-23 H1) — 단계 안의 기다림 이름(영점 대기 n s)
};
/** state.run.manual(묶음 18) — 수동 조작 중. outputs = 지금 켜져 있는 출력, executed = 실행한 블록(run_end summary.executed 와 같은 모양) */
export type ManualState = {
  label?: string; waiting?: boolean; by?: string | null; source?: string | null;
  executed?: { no: string; type: string; label?: string; start?: number; end?: number; result: string }[];
  outputs?: { key: string; label: string; value?: number | null; unit?: string }[];
};
/** run_end summary(묶음 13) — 실행된 순서·마지막 판·건너뛴/멈춘 횟수 */
export type RunSummary = {
  name?: string; executed?: { no: string; type: string; label?: string; start?: number; end?: number; result: string;
                              pausedSec?: number; revision?: number }[];
  revision?: number; skips?: number; pauses?: number; pausedSec?: number;
};

export type StateData = {
  procState?: string; runId?: string | null;
  paused?: boolean; procLabel?: string | null;   // 묶음 13 — 일시정지(공정 상태 이름은 그대로)
  run?: RunState | null;
  step?: { no: number; total: number; type?: string | null; label?: string | null; remainS?: number | null } | null;
  remainS?: number | null;
  recipe?: { name?: string; rows?: number; row?: number | null; listActive?: boolean;
             id?: string | null; updatedAt?: string | null } | null;   // 묶음 30(W-30 보완 34) — 적재한 웹 레시피의 id·수정 시각(모르면 null)
  heaterRecipe?: { name?: string; state?: string; step?: number; steps?: number; held?: boolean } | null;   // held: 묶음 8(5-10)부터
  heater?: { owner?: string | null; handedOver?: boolean; gas?: string | null };
  alarms?: { ruleId: string; code?: string; since?: string }[];
  links?: Record<string, Link>;
  configVersion?: number;
  configPending?: { idle?: Record<string, unknown>; restart?: Record<string, unknown> } | null;
  adjust?: AdjustState[] | null;                 // 묶음 10(5-12)부터 — 공정 중 수정 항목의 지금 값, 공정 밖 null
  snapshot?: Record<string, unknown>;
  left?: Record<string, unknown>;
  stopping?: string | null;
  // 묶음 30(W-30 보완 1) — 끄기를 보냈지만 꺼진 것을 아직 확인하지 못한 출력(없으면 null). sinceS = 끄기를 보낸 지 몇 초
  offPending?: { name: string; label?: string; process?: boolean; sinceS?: number }[] | null;
  uplink?: { enabled?: boolean; connected?: boolean; lastOkAt?: string | null; lastError?: string | null;
             queued?: number; spoolBytes?: number; dropped?: number } | null;   // 장비가 본 웹 연결
  devParams?: DevParams | null;                  // 묶음 23(W-22) — 컨트롤러 값. 묶음 22 장비는 없음
  targets?: MountedTargets | null;               // 묶음 23 — 재고관리 장착 타겟(읽기 없으면 null)
  recipeCopy?: { syncedAt?: string | null; count?: number; error?: string | null } | null;   // 묶음 23 — 웹 레시피 사본
  recorder?: { ok?: boolean; writeErrors?: number; dropped?: number; lastError?: string | null } | null;   // 묶음 28(W-29 L) — 노트북 기록 저장 상태
  blind?: boolean;                               // 웹만(W-26) — 끊겨서 지금 값을 비운 state(lib/ops2/chk/conn.ts blindState)
  had?: string[];                                // 웹만(W-26) — 끊김 때 마지막 스냅숏에서 값이 있던 열(칸 모양 유지용)
  shape?: Record<string, unknown>;               // 웹만(W-26) — 끊김 때 줄 구성을 정하는 제어 구조(히터 제어 방식) 마지막 값
};

/** 장착 타겟 하나(재고관리 chamber-slots) */
export type MountedTarget = { name: string; unitId?: string | null; barcode?: string | null; material?: string | null;
  purity?: string | null; loadedAt?: string | null; location?: string | null; text: string };
export type MountedTargets = { g1?: MountedTarget | null; g2?: MountedTarget | null; readAt?: string | null; error?: string | null;
  host?: string | null };

/** 컨트롤러 값(묶음 23, state.devParams) */
export type DevParamsSp = { no: number; pct: number | null; mtorr: number | null; type: number | null; typeText: string | null;
  leadS: number | null; gainPct: number | null };
export type DevParamsMfcValues = {
  sp: DevParamsSp[]; autoMode: number | null; autoModeText: string | null; valveType: number | null; direction: number | null;
  rangeCode: number | null; rangeText: string | null; unitCode: number | null; unitText: string | null; fsTorr: number | null;
  limits: { no: number; label: string; pct: number | null }[]; flowFs: (number | null)[]; flowUnits: (string | null)[];
  status: string | null; version: string | null; raw?: Record<string, string | null>; by?: string | null; why?: string | null;
  missing?: string[];
};
export type DevParamsWrite = { item: string; no: number | null; label: string; target: number; old: number | null; new: number | null;
  ok: boolean; reason: string | null; by: string | null; at: string; cmd?: string; readback?: string | null };
export type DevParams = {
  mfc?: { state?: string; progress?: { done: number; total: number } | null; writing?: boolean; readAt?: string | null;
          values?: DevParamsMfcValues | null; write?: DevParamsWrite | null } | null;
  ig?: { readAt?: string | null; autoFilamentState?: number | null; spProtectOff?: boolean | null; autoFilament?: boolean | null;
         autoFilamentSpTorr?: number | null; ionSp1Torr?: number | null; ionSp2Torr?: number | null; gasFactor?: number | null;
         sensitivity?: number | null; gaugeASpTorr?: number | null; gaugeBSpTorr?: number | null; raw?: Record<string, string> } | null;
};

export type EventData = {
  level: string; code: string; ruleId?: string | null; message: string;
  context?: { source?: string | null; kind?: string | null } | null;
};

export type CmdRow = {
  id: string; origin: string; kind: string; label: string | null; args: Record<string, unknown> | null;
  requestedBy: string; requestedAt: string; status: string; sentVia: string | null; sendCount: number;
  sentAt: string | null; resultReceivedAt: string | null; reasonCode: string | null; detail: string | null;
};
export type RunRow = {
  runId: string; name: string | null; recipeName: string | null; startedBy: string | null; stepNo: number | null;
  startedAt: string | null; endedAt: string | null; result: string | null; reasonCode: string | null;
};

const ADJ_RESULT: Record<string, string> = {
  applied: "바로 적용", scheduled: "다음 블록부터", confirmed: "장비 확인", failed: "장비 적용 실패", rejected: "거부",
};

/** 공정 중 수정 사건(PROCESS_ADJUST — context.data {device, item, old, new, by, result, reason}) 한 줄. 아니면 null */
export function adjustText(b: Bundle | null, code: unknown, context: unknown): string | null {
  if (code !== "PROCESS_ADJUST" || !context || typeof context !== "object") return null;
  const d = (context as { data?: Record<string, unknown> }).data;
  if (!d) return null;
  const v = (x: unknown) => (x === null || x === undefined ? "—" : String(x));
  const r = String(d.result ?? "");
  return `공정 중 수정: ${v(d.by)} · ${v(d.device)}.${v(d.item)} ${v(d.old)} → ${v(d.new)} · ${ADJ_RESULT[r] ?? r}`
    + `${d.reason ? ` (${reasonLabel(b, String(d.reason))})` : ""}${d.block ? ` · 블록 ${v(d.block)}` : ""}`;
}

/** 웹이 붙이는 사유(묶음 reasons 에 없는 것) */
const WEB_REASONS: Record<string, string> = {
  WEB_EXPIRED: "웹이 장비로 보내지 못하고 만료",
  INSTANCE_CHANGED: "장비 프로그램이 다시 켜져 보내지 않음",
  INSTANCE_TAKEOVER: "다른 실행이 넘겨받음",
  INSTANCE_RELEASED: "주인 실행 비움(강제 인수)",
  START_CANCELLED: "정지 명령이 와 시작 취소",
  RUN_END_MISSING: "프로그램 재시작으로 끝 기록 없음",
};

export function reasonLabel(b: Bundle | null, code?: string | null): string {
  if (!code) return "";
  return b?.reasons?.find((r) => r.code === code)?.label ?? WEB_REASONS[code] ?? code;
}

export function stateLabel(b: Bundle | null, name?: string | null): string {
  if (!name) return "-";
  return b?.states?.find((s) => s.name === name)?.label ?? name;
}

export function commandLabel(b: Bundle | null, kind: string): string {
  return b?.commands?.find((c) => c.kind === kind)?.label ?? kind;
}

/** 파이썬 format spec(.Nf·.NE·.Ne·d) 그대로. 빈 값은 "" — 부르는 쪽이 "—" 로 */
export function fmtValue(v: unknown, fmt: string): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "boolean") return v ? "ON" : "OFF";
  if (typeof v !== "number" || !Number.isFinite(v)) return String(v);
  const m = /^\.(\d+)([fFeE])$/.exec(fmt);
  if (m) {
    const n = Number(m[1]);
    if (m[2] === "f" || m[2] === "F") return v.toFixed(n);
    // 파이썬은 지수를 부호와 두 자리 이상으로(1.23E-06)
    const s = v.toExponential(n).replace(/e([+-])(\d)$/, (_m, sign: string, d: string) => `e${sign}0${d}`);
    return m[2] === "E" ? s.toUpperCase() : s;
  }
  if (fmt === "d") return String(Math.trunc(v));
  return String(v);
}

/** 품질 배지 이름(평소) — state.links 의 q */
export const Q_LABEL: Record<string, string> = {
  ok: "정상", late: "늦음", stale: "오래됨", fail: "끊김", off: "꺼짐", suppressed: "쉼",
};

/** 품질 배지 색 — state.links 의 q */
export const Q_TONE: Record<string, string> = {
  ok: "bg-emerald-50 text-emerald-700",
  late: "bg-amber-50 text-amber-700",
  stale: "bg-orange-50 text-orange-700",
  fail: "bg-rose-50 text-rose-700",
  off: "bg-gray-100 text-gray-500",
  suppressed: "bg-sky-50 text-sky-700",
};

export const HEATER_OWNER: Record<string, string> = { manual: "수동", recipe: "히터 레시피", process: "공정" };
export const GAS_STATE: Record<string, string> = {
  IDLE: "가스 없음", PREPARING: "가스 준비 중", READY: "가스 유지 중", RELEASING: "가스 해제 중",
};
export const RUN_RESULT: Record<string, string> = { done: "정상", aborted: "중단", error: "오류" };
export const CMD_STATUS: Record<string, string> = {
  pending: "대기", sent: "보냄", accepted: "받음", rejected: "거부", expired: "만료",
};
