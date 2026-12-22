// 챔버K v2 화면 문구(W-9) — 묶음 v11 의 화면용 이름·도움말로 사람이 읽는 글을 만든다(웹에 이름 표를 따로 두지 않는다).
// 묶음에 이름이 없으면(v10 이하 옛 장비) 지금처럼 코드·이름 그대로. 원시 코드·키는 '상세'에서만(부르는 쪽이 detail 로).
import type { BlockDef as BDef, BParamDef } from "@/lib/ops2/chk/blocks";
import type { ColDef } from "@/lib/ops2/chk/recipe";
import { genericEventName, isCode, personWord, srcWord, stripCodes } from "@/lib/ops2/chk/plain";
import { SOURCE_NAME as TERM_SOURCE, stepName, toTerms } from "@/lib/ops2/chk/terms";
import { CMD_STATUS, RUN_RESULT, commandLabel, fmtValue, reasonLabel, stateLabel, type Bundle, type FieldDef } from "./types";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const s = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const g6 = (x: number) => String(Number(x.toPrecision(6)));

/** 3725 → "1시간 2분 5초" */
export function fmtDur(sec: number): string {
  const t = Math.max(0, Math.round(sec));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
  return [h && `${h}시간`, m && `${m}분`, (x || (!h && !m)) && `${x}초`].filter(Boolean).join(" ");
}
/** 49 → "0:49", 3725 → "1:02:05" */
export function fmtClock(sec: number): string {
  const t = Math.max(0, Math.round(sec));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`;
}

// ───────────── 값 ─────────────
/** 상태 열 값 중 이상(주의색) — 연결 안 됨·영점 안 됨·음수·형식 오류. 하한 아래(below)·꺼짐(off)·측정 준비 중은 대기 때 정상(기본색) */
const ALT_WARN = new Set(["disconnected", "unzeroed", "negative", "invalid"]);

/** 값 이름 — 묶음 16 enumLabelsBy(기준 열 값에 따라 바뀌는 이름, 예: 히터 제어 구조 tc2 의 "TC2 제어(단독)")에 있으면 그것,
 *  없으면 enumLabels(옛 장비·그 줄에 없는 값). 이름이 없으면 null */
export function enumLabel(f: FieldDef | undefined, v: string, snap?: Record<string, unknown>): string | null {
  const by = f?.enumLabelsBy;
  const k = by && snap ? snap[by.column] : undefined;
  return (typeof k === "string" ? by?.labels?.[k]?.[v] : undefined) ?? f?.enumLabels?.[v] ?? null;
}

/** 스냅샷 값 하나를 글로(묶음 정의 fmt·enumLabels·enumLabelsBy). 값이 비고 그 값의 상태 열(stateColumn — 묶음 12)이 ok 가 아니면
 *  상태 이름(상태 열 enumLabels)을 alt 로 — 카드·HMI·그래프 툴팁이 모두 이 규칙(장비 종류를 따로 보지 않는다).
 *  warn = 그 상태가 이상(ALT_WARN)일 때만 */
export function fieldText(f: FieldDef, v: unknown, snap?: Record<string, unknown>, blocks?: { fields: FieldDef[] }[]):
  { text: string; alt: string | null; warn: boolean } {
  const lab = typeof v === "string" ? enumLabel(f, v, snap) : null;
  const text = lab ?? fmtValue(v, f.fmt);
  if (text || !f.stateColumn || !snap) return { text, alt: null, warn: false };
  const st = snap[f.stateColumn];
  if (typeof st !== "string" || st === "" || st === "ok") return { text, alt: null, warn: false };
  const sf = blocks?.flatMap((b) => b.fields).find((x) => x.column === f.stateColumn);
  return { text: "", alt: sf?.enumLabels?.[st] ?? st, warn: ALT_WARN.has(st) };
}

/** event context.source → 출처 이름(묶음 13 eventSources, 없으면 source 그대로) */
export const sourceLabel = (b: Bundle | null, src: string) => b?.eventSources?.find((x) => x.source === src)?.label ?? src;

// ───────────── 블록 ─────────────
export const blockDef = (b: Bundle | null, type: string): BDef | undefined =>
  b?.blocks?.defs?.find((d) => d.type === type) as BDef | undefined;
export const blockName = (b: Bundle | null, type: string) => blockDef(b, type)?.label ?? type;
export const paramLabel = (p: BParamDef) => p.label || p.name;

/** 블록 값 하나를 글로 — enum·list 는 enumLabels, bool 은 켬이면 이름만 */
function valueText(p: BParamDef | undefined, v: unknown, name: string): string | null {
  if (v === null || v === undefined || v === "" || v === false) return null;
  const lab = p ? paramLabel(p) : name;
  const el = p?.enumLabels ?? null;
  if (v === true) return lab;
  if (Array.isArray(v)) return v.length ? v.map((x) => el?.[String(x)] ?? String(x)).join("·") : null;
  if (isObj(v)) return null;                                      // 감시 등 — 요약에서는 뺀다
  if (typeof v === "string") return el?.[v] ?? `${lab} ${v}`;
  const n = num(v);
  return n === null ? `${lab} ${String(v)}` : `${lab} ${g6(n)}${p?.unit ? ` ${p.unit}` : ""}`;
}

/** 블록 한 줄 요약 — 묶음 summary(v11) 값들, 없으면 값이 있는 것 전부(옛 장비) */
export function blockSummary(b: Bundle | null, type: string, params: Obj): string {
  const d = blockDef(b, type);
  const names = d?.summary?.length ? d.summary : Object.keys(params);
  return names.map((n) => valueText(d?.params.find((p) => p.name === n), params[n], n)).filter(Boolean).join(" · ");
}

// ───────────── 레시피 열·검사 문구 ─────────────
export const colLabel = (c: ColDef) => c.label || c.v1Name || c.name;

/** "if:ar" → "Ar 사용 시 필수", always → "필수" */
export function requiredText(c: ColDef, cols: ColDef[]): string {
  if (c.required === "always") return "필수";
  if (c.required?.startsWith("if:")) {
    const k = c.required.slice(3);
    const base = cols.find((x) => x.name === k);
    return `${base ? colLabel(base) : k} 사용 시 필수`;
  }
  return "";
}

/** 검사 문구 안의 열·블록 값 이름을 화면 이름으로("ar_flow: 0 이하" → "Ar 유량: 0 이하"). 원문은 부르는 쪽이 title·상세로 */
export function humanize(msg: string, names: Record<string, string>): string {
  if (!msg) return msg;
  return msg.replace(/\b[a-z][a-z0-9_]*[a-z0-9]\b/g, (w) => names[w] ?? w);
}
export function colNames(cols: ColDef[]): Record<string, string> {
  return Object.fromEntries(cols.filter((c) => c.label).map((c) => [c.name, c.label as string]));
}
export function blockNames(b: Bundle | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of b?.blocks?.defs ?? []) {
    out[d.type] = d.label;
    for (const p of (d as BDef).params ?? []) if (p.label && !(p.name in out)) out[p.name] = p.label;
  }
  return out;
}

// ───────────── 공정 이름 ─────────────
/** 런 이력·공정 기록의 이름 — 장비 이름 "CSV 1/2 - Ti 증착" 은 "UI 검토 1 · 1/2행 · Ti 증착"(레시피 이름이 있을 때) */
export function runTitle(r: { name: string | null; recipeName: string | null; stepNo?: number | null }): string {
  const raw = r.name ?? r.recipeName ?? "-";
  const m = /^CSV (\d+)\/(\d+) - (.*)$/.exec(r.name ?? "");
  if (m && r.recipeName) return `${r.recipeName} · ${m[1]}/${m[2]}행 · ${m[3]}`;
  if (m) return `${m[1]}/${m[2]}행 · ${m[3]}`;
  return raw;
}

// ───────────── 로그(사건) ─────────────
export type FeedLike = { type: string; data: Obj };
export type LogLine = { level: string; kind: string; text: string; raw: string; main: boolean; source?: string;
  fromMessage?: boolean;   // W-17 plain — 사유 이름도 웹 글도 없어 장비 문장(message)에서 만든 내용
  desc?: string;     // desc: 사건 종류의 뜻(묶음 19 eventKinds[].desc) — 있을 때만 마우스 설명
  code?: string };   // code: 사건 코드·규칙 번호만(raw 에서 문구를 뺀 것 — 상세 보기 끝에 작게)

const ADJ_RESULT: Record<string, string> = {
  applied: "바로 적용", scheduled: "다음 블록부터", confirmed: "장비 확인", failed: "장비 적용 실패", rejected: "거부",
};

/** 공정 중 수정 사건 — adjust 항목 label 로 "공정 중 수정 · 홍길동 · Ar 유량 20 → 25 sccm · 바로 적용" */
export function adjustLine(b: Bundle | null, d: Obj): string {
  const it = b?.adjust?.items?.find((x) => x.device === d.device && x.item === d.item);
  const name = it?.label || `${s(d.device)}.${s(d.item)}`;
  const unit = it?.param?.unit ? ` ${it.param.unit}` : "";
  const v = (x: unknown) => (x === null || x === undefined ? "—" : String(x));
  const r = s(d.result);
  return `공정 중 수정 · ${v(d.by)} · ${name} ${v(d.old)} → ${v(d.new)}${unit} · ${ADJ_RESULT[r] ?? r}`
    + `${d.reason ? ` (${reasonLabel(b, s(d.reason))})` : ""}`;
}

/** 로그 한 줄 — 평소 보기(main)와 상세 보기 문구.
 *  o.plain(W-16 — 챔버K 화면만 켠다, 기본은 지금 동작): 글에 대문자 코드·영문 local 이 나오지 않게 — 이름이 없는 사건은 장비 이름으로 된
 *  일반 이름("웹 연결 기록"), 요청자 local 은 "노트북", 명령 결과는 "수동 조작(가스 도입) 받음" 처럼(o.blockType — 수동 조작의 블록 종류).
 *  코드는 raw·code 에만(상세 보기 끝에 작게) */
export function logLine(b: Bundle | null, e: FeedLike, o?: { plain?: boolean; blockType?: string | null; target?: string | null }): LogLine {
  const line = logLine0(b, e);
  if (!o?.plain) return line;
  // 평소 보기 한 줄(W-17·W-18) = 출처(source) | 이름(kind) | 내용(text) — 빈 칸 없이, 같은 말 두 번 없이.
  // 내용은 사유 이름 > 웹이 값으로 만든 글 > (둘 다 없을 때만) 장비 문장을 다듬은 글(fromMessage). 장비 문장 원문은 상세 보기(raw)
  const d = e.data;
  const rl = (c: string) => { const x = reasonLabel(b, c); return x !== c && !isCode(x) ? x : ""; };
  const rh = (c: unknown) => (c ? b?.reasons?.find((x) => x.code === c)?.help || undefined : undefined);   // 사유 help(묶음 21)
  const dedupe = (name: string, t: string) => {
    let x = t.replace(/블록/g, "단계").trim();
    if (x === name) return "";
    if (name && x.startsWith(`${name} `)) x = x.slice(name.length + 1);
    return x.replace(/^[:·]\s*/, "").replace(/: /g, " ").trim();
  };
  const step = (x: Obj) => stepName(b, { type: s(x.type) || null, label: s(x.label) || null });
  if (e.type === "run_start") {
    const manual = d.manual === true;
    const title = runTitle({ name: s(d.name) || null, recipeName: s(d.recipeName) || null }) || "공정";
    const who = personWord(d.by);
    return { ...line, source: manual ? "수동 조작" : "공정",
             text: [manual && /^수동 조작/.test(title) ? "" : title, who].filter(Boolean).join(" · ") };
  }
  if (e.type === "run_end") {
    const r = s(d.result), why = d.reasonCode ? rl(s(d.reasonCode)) : "";
    const sm = isObj(d.summary) ? d.summary : {};
    const manual = d.manual === true || sm.manual === true;
    // 사유를 빼는 것은 사유가 종류 이름과 같은 일을 말할 때뿐(수동 조작 끝 · 수동 조작 끝내기). 정상이 아니면 사유 이름이 늘 보인다
    const why2 = why && (r !== "done" || !why.startsWith(line.kind)) ? why : "";
    return { ...line, source: manual ? "수동 조작" : "공정", text: `${RUN_RESULT[r] ?? r}${why2 ? ` · ${why2}` : ""}`,
             code: d.reasonCode ? s(d.reasonCode) : undefined, desc: rh(d.reasonCode) ?? line.desc };
  }
  if (e.type === "cmd_result") {
    // 묶음 19 이하의 수동 조작 이름("수동 조작: 블록 하나 실행")은 앞말만 — 묶음 20 은 "수동 조작"
    const lab = d.kind === "MANUAL_BLOCK" ? commandLabel(b, s(d.kind)).split(":")[0] : commandLabel(b, s(d.kind));
    const what = isCode(lab) ? "명령" : lab;
    const bt = o.blockType ? stepName(b, { type: o.blockType }) : "";
    const why = d.reasonCode ? rl(s(d.reasonCode)) : "";
    const src = s(d.source);
    // PLC 버튼은 대상까지(W-21 — "PLC 버튼 Gun2 셔터 닫기 받음", 대상은 웹 조작 기록에서 찾은 것)
    const tg = d.kind === "PLC_BUTTON" && o.target ? ` ${o.target}` : "";
    return { ...line, source: srcWord(src) || "장비",
             text: `${what}${tg}${bt && !isCode(bt) ? ` · ${bt}` : ""} ${CMD_STATUS[s(d.status)] ?? "결과"}${why ? ` · ${why}` : ""}`,
             code: `${s(d.kind)}${d.reasonCode ? ` ${s(d.reasonCode)}` : ""}`, desc: rh(d.reasonCode) ?? line.desc };
  }
  if (e.type === "config_ack") {
    const why = d.reasonCode ? rl(s(d.reasonCode)) : "";
    const st = ({ applied: "적용됨", rejected: "거부", pending_idle: "공정 끝나면 적용", pending_restart: "재시작 때 적용" } as Record<string, string>)[s(d.status)] ?? "결과";
    return { ...line, source: "설정", text: `설정 버전 ${s(d.version)} ${st}${why ? ` · ${why}` : ""}`, code: d.reasonCode ? s(d.reasonCode) : undefined };
  }
  // event
  const c = isObj(d.context) ? d.context : {};
  const cd = isObj(c.data) ? c.data : {};
  const source = s(c.source), kind = s(c.kind), code = s(d.code), level = s(d.level) || "info", msg = s(d.message);
  const named = !!b?.eventKinds?.some((x) => x.source === source && x.kind === kind);
  // 이름이 없는 사건(옛 묶음·옛 기록)은 출처 칸이 장비를 말하므로 이름은 '기록'
  let name = named && !isCode(line.kind) ? line.kind : rl(code) || "기록";
  if (source === "safety" && kind === "fired") {
    name = code === "ALL_STOP" ? "ALL STOP" : level === "error" || level === "critical" ? "알람" : level === "warn" ? "경고" : "안내";
  }
  if (source === "safety" && kind === "released") name = "해제";
  // 안전 규칙으로 멈춤(W-19) — 이름은 멈춘 것: 장비 문장이 '수동 조작 중단' 이면 그 말, 아니면 '공정 중단'(내용 = 사유 이름)
  if (source === "safety" && kind === "abort") name = /수동 조작 중단/.test(msg) ? "수동 조작 중단" : "공정 중단";
  const who = (x: Obj) => {
    const src = srcWord(x.source);
    const by = personWord(x.by);
    return [src, by && by !== src ? by : ""].filter(Boolean).join(" · ");
  };
  const RES: Record<string, string> = { ok: "정상", done: "정상", aborted: "중단", error: "오류", failed: "실패", skipped: "건너뜀" };
  let text = "", fromMessage = false;
  const steps = [...msg.matchAll(/(\d+):([a-z_]+)/g)].map((m) => m[2]);
  if (source === "safety" && kind === "bench_skip") {
    text = "읽기 전용이라 보내지 않음";                    // 장비 문장 "bench — 보내지 않음(읽기 전용)" 은 상세 보기에서만(W-21)
  } else if (source === "uplink") {
    text = "";                                         // 주소·오류 이름이 든 장비 문장은 상세 보기에서만
  } else if (source === "safety" && kind === "seq_done" && steps.length) {
    // 상태별로 센다(W-19) — 실패(error)가 하나라도 있으면 '실패 N' 이 늘 보인다
    const n = (k: string) => steps.filter((x) => x === k).length;
    const known = ["ok", "not_needed", "sent", "error"];
    const etc = steps.filter((x) => !known.includes(x)).length;
    text = [`${steps.length}단계`, `실행 ${n("ok")}`, n("not_needed") ? `필요 없음 ${n("not_needed")}` : "",
      n("sent") ? `확인 중 ${n("sent")}` : "", n("error") ? `실패 ${n("error")}` : "", etc ? `기타 ${etc}` : ""].filter(Boolean).join(" · ");
  } else if (source === "safety" && kind === "seq_start") {
    text = /^(\d+)단계$/.test(msg.trim()) ? msg.trim() : "";
  } else if (source === "ig" && kind === "filament_result") {
    // 장비 문장 앞의 on:·off: 로 결과를 읽는다 — 성공이면 켜짐·꺼짐, 실패면 사유 이름
    const ok = level === "info";
    text = ok ? (/^on:/.test(msg) ? "켜짐" : /^off:/.test(msg) ? "꺼짐" : "") : rl(code) || rl(s(cd.reason)) || "실패";
  } else if (source === "heater" && kind === "recipe_step") {
    // 히터 레시피 단계 — 값으로 만든다(장비 문장의 단계 방식 이름 COOL·SOAK 등은 쓰지 않는다)
    const PH: Record<string, string> = { RAMP: "승온", COOL: "냉각", SOAK: "유지", HOLD: "유지", WAIT: "대기" };
    const temp = msg.match(/(\d+(?:\.\d+)?)\s*°C/)?.[1];
    text = [`${s(cd.step)}/${s(cd.total)}`, temp ? `${temp}°C` : "", PH[s(cd.phase)] ?? ""].filter(Boolean).join(" · ");
  } else if (source === "heater" && kind === "recipe_finished") {
    text = [s(cd.name), cd.ok === true ? "정상" : cd.ok === false ? "실패" : ""].filter(Boolean).join(" · ");
  } else if (code === "PROCESS_ADJUST") {
    text = adjustLine(b, cd).replace(/^공정 중 수정 · /, "");
  } else if (source === "process" && kind === "state" && cd.from !== undefined) {
    text = `${stateLabel(b, s(cd.from))} → ${stateLabel(b, s(cd.to))}`;
  } else if (source === "process" && kind === "block" && cd.type) {
    if (cd.phase === "end") {
      const el = num(cd.elapsed_s);
      const why = cd.reason ? rl(s(cd.reason)) : "";
      text = `${s(cd.index ?? cd.no)} ${step(cd)} 끝 ${RES[s(cd.result)] ?? s(cd.result)}${el !== null ? ` · ${fmtDur(el)}` : ""}${why ? ` · ${why}` : ""}`;
    } else text = `${s(cd.index ?? cd.no)}/${s(cd.total)} ${step(cd)} 시작`;
  } else if (source === "process" && kind === "manual") {
    text = code === "MANUAL_END" ? `끝내기 · ${who(cd)}` : `${s(cd.no)} ${step(cd)} ${({ done: "끝남", skipped: "건너뜀", aborted: "중단" } as Record<string, string>)[s(cd.result)] ?? s(cd.result)} · ${who(cd)}`;
  } else if (source === "process" && ["skip", "pause", "resume", "edit", "pause_long"].includes(kind)) {
    const bn = cd.type === "delay" ? "딜레이 행" : cd.type ? step(cd) : "";
    const by = cd.by || cd.source ? ` · ${who(cd)}` : "";
    const ps = num(cd.pausedSec), rs = num(cd.remainS);
    text = kind === "skip" ? `${s(cd.no)} ${bn}${by}`
      : kind === "pause" ? `${s(cd.no)} ${bn}${rs !== null ? ` · 남은 ${fmtDur(rs)}` : ""}${by}`
      : kind === "resume" ? `${s(cd.no)} ${bn}${ps !== null ? ` · 멈춘 시간 ${fmtDur(ps)}` : ""}${by}`
      : kind === "edit" ? `${s(cd.summary) || "순서 고침"}${by}`
      : `${ps !== null ? fmtDur(ps) : ""} 째 · 한도 ${num(cd.maxSec) !== null ? fmtDur(num(cd.maxSec) as number) : "-"}`;
  } else if (source === "plc" && ["uncommanded_change", "commanded_change", "input_change"].includes(kind) && Array.isArray(cd.changes)) {
    text = plcChangeText(cd.changes, kind === "commanded_change");      // 묶음 29(W-30) — 무엇이 어떻게 바뀌었는지(값으로)
  } else if (source === "safety" && kind === "step" && level !== "info") {
    // 정지 순서의 한 단계가 끝나지 않음 — 묶음의 단계 이름과 까닭. 주소가 든 장비 설명 글은 상세 보기에서만(W-30 보완)
    const sq = c.seq === "all_stop" ? b?.allStopSequence : c.seq === "output_off" ? b?.outputOffSequence : b?.stopSequence;
    const no = Number(msg.match(/^\d+/)?.[0]), res = msg.match(/→ (\S+)$/)?.[1] ?? "";
    text = [`${sq?.steps?.find((x) => x.no === no)?.label ?? `${no}번째`} ${res === "timeout" ? "시간 넘김" : res ? "실패" : "건너뜀"}`,
      rl(res.replace(/^error:/, ""))].filter(Boolean).join(" · ");
  } else if (source === "safety" && kind === "output_off") {
    text = cleanMessage(msg.replace(/^공정 출력 끄기\s*—\s*/, ""));     // 묶음 29(W-30) — 끈 까닭(장비 문장의 이유 부분)
    fromMessage = !!text;
  } else if (["OUTPUT_OFF_PENDING", "OUTPUT_OFF_APPLIED", "OUTPUT_OFF_EXPIRED", "COMMAND_WRITE_FAILED"].includes(code)) {
    text = cleanMessage(msg.slice(msg.indexOf(": ") + 1));              // 묶음 30(W-30 보완 1·27) — 어떤 출력·조작인지("이름: 대상 …" 의 대상부터)
    fromMessage = !!text;
  } else if (code === "CLOCK_CHANGED" && num(cd.step_s) !== null) {      // 묶음 30(W-30 보완 28~30) — 값으로
    text = `${fmtDur(Math.abs(num(cd.step_s) as number))} ${(num(cd.step_s) as number) > 0 ? "앞으로" : "뒤로"} · 공정은 그대로 진행`;
  } else if (code === "NAS_COPY_FAILED") {
    text = "기록은 노트북에 남아 있음 · 다시 복사되면 알림";
  } else if (code === "CONFIG_FALLBACK") {
    text = `버전 ${s(cd.version)} · 설정 탭에서 확인하고 다시 적용하세요`;
  } else if (rl(code) && rl(code) !== name) {
    text = rl(code);
  } else if (!rl(code)) {
    text = cleanMessage(msg);
    fromMessage = !!text;
  }
  // 장비 관리(v2)에서 장비 사용 켜기·끄기(W-24 A) — 누가
  if (source === "web" && kind === "device_enabled") {
    return { ...line, kind: cd.enabled === false ? "사용 끄기" : "사용 켜기", main: true, fromMessage: false, source: "장비 관리",
             text: personWord(cd.by) || s(cd.by) };
  }
  // 웹이 만든 설정 기준 행(W-23 F — 프로그램 판이 바뀌어 노트북 프로그램 설정으로 기준을 다시 만듦) — 평소 보기 한 줄
  if (source === "web" && kind === "config_base") {
    return { ...line, kind: "기준 자동 생성", main: true, fromMessage: false, source: "설정",
             text: `프로그램 판이 바뀜${num(cd.version) !== null ? ` · 기준 v${num(cd.version)}` : ""}` };
  }
  text = dedupe(name, text);
  // 내용이 빈 안전 '안내' 줄(프로그램을 닫을 때 S41 등)은 평소 보기에 내지 않는다(상세 보기에는 그대로)
  const hide = source === "safety" && level === "info" && !text;
  return { ...line, kind: name, text, fromMessage, main: line.main && !hide, desc: (rl(code) ? rh(code) : undefined) ?? line.desc,
           source: sourceName(source) || genericEventName(source, code).replace(/ 기록$/, "") || "장비" };

  function sourceName(src: string): string {
    if (!src) return "";
    const l = sourceLabel(b, src);
    return l && l !== src && l !== "안전 규칙" && !/이온 게이지/.test(l) ? l : TERM_SOURCE[src] ?? l;
  }
}

/** PLC 코일·센서 변화(묶음 29, W-30 D) — context.data.changes [{label, on, kind(sensor·coil·ladder), by}] → 글.
 *  명령 변화: "Gun1 셔터 켜짐 (웹)" — 누가 바꿨는지. 명령 없는 변화: "Water 꺼짐 → Rotary·MV·Turbo 꺼짐" — 센서(원인)를 앞에 */
const PLC_BY: Record<string, string> = { web: "웹", hmi: "노트북", process: "공정", safety: "안전 순서", heater: "히터 엔진",
  all_stop: "ALL STOP", shutdown: "프로그램 종료", pending: "보류된 히터 끄기", app: "프로그램" };
function plcChangeText(list: unknown[], commanded: boolean): string {
  const items = list.filter(isObj).map((x) => ({ label: s(x.label) || s(x.name), on: x.on === true, kind: s(x.kind), by: s(x.by) }));
  const join = (xs: typeof items) => {
    const order: boolean[] = [];
    const by = new Map<boolean, string[]>();
    for (const x of xs) {
      if (!by.has(x.on)) { order.push(x.on); by.set(x.on, []); }
      const l = by.get(x.on) as string[];
      if (!l.includes(x.label)) l.push(x.label);
    }
    return order.map((on) => `${(by.get(on) as string[]).join("·")} ${on ? "켜짐" : "꺼짐"}`).join(", ");
  };
  if (commanded) {
    const whos = [...new Set(items.map((x) => x.by))];
    return whos.map((w) => `${join(items.filter((x) => x.by === w))}${w ? ` (${PLC_BY[w] ?? w})` : ""}`).join(", ");
  }
  const sens = items.filter((x) => x.kind === "sensor"), rest = items.filter((x) => x.kind !== "sensor");
  return sens.length && rest.length ? `${join(sens)} → ${join(rest)}` : join(sens.length ? sens : rest);
}

/** 장비 문장을 대체 글로 쓸 때(W-18) — 코드·주소·한글 없는 괄호 덩어리(주소·오류 이름)·날것 낱말을 빼고 옛 말은 용어표 말로 */
function cleanMessage(m: string): string {
  return toTerms(stripCodes(m.replace(/\s+/g, " ").replace(/\s+—\s+/g, ". ")))
    .replace(/\([^()가-힣]*\)/g, "").replace(/\b[MPD]0?\d{4,5}\b|\bD\d{2,3}\b/g, "")
    .replace(/\b(on|off):\s*/g, "").replace(/\b(error|done|aborted|ok|sent|not_needed)\b/g, "")
    .replace(/\s{2,}/g, " ").replace(/\s+([.,])/g, "$1").replace(/^[.,·\s]+|[.,·\s]+$/g, "").trim();
}

function logLine0(b: Bundle | null, e: FeedLike): LogLine {
  const d = e.data;
  if (e.type === "run_start") {
    return { level: "info", kind: d.manual ? "수동 조작 시작" : "공정 시작", main: true, raw: `RUN_START ${s(d.runId)}`,
             text: `${runTitle({ name: s(d.name) || null, recipeName: s(d.recipeName) || null }) || "공정"}${d.by ? ` · ${s(d.by)}` : ""}` };
  }
  if (e.type === "run_end") {
    const r = s(d.result);
    // 수동 조작(묶음 19 summary.endText — '수동 조작 끝'·'수동 조작 중단')은 종류 이름을 그 말로
    const sm = isObj(d.summary) ? d.summary : {};
    const manual = d.manual === true || sm.manual === true;
    return { level: r === "done" ? "info" : "warn", kind: manual ? (s(sm.endText) || "수동 조작 끝") : "공정 끝", main: true, raw: `RUN_END ${s(d.reasonCode)}`,
             text: `${RUN_RESULT[r] ?? r}${d.reasonCode ? ` · ${reasonLabel(b, s(d.reasonCode))}` : ""}` };
  }
  if (e.type === "cmd_result") {
    const ok = d.status === "accepted";
    return { level: ok ? "info" : "warn", kind: "명령 결과", main: true,
             raw: `${s(d.kind)} ${s(d.status)} ${s(d.reasonCode)} (${s(d.source)}${d.by ? `, ${s(d.by)}` : ""})`,
             text: `${commandLabel(b, s(d.kind))} — ${CMD_STATUS[s(d.status)] ?? s(d.status)}${d.reasonCode ? ` · ${reasonLabel(b, s(d.reasonCode))}` : ""}` };
  }
  if (e.type === "config_ack") {
    return { level: d.status === "rejected" ? "warn" : "info", kind: "설정 결과", main: true, raw: `CONFIG_ACK ${s(d.reasonCode)}`,
             text: `설정 버전 ${s(d.version)} ${s(d.status)}${d.reasonCode ? ` — ${reasonLabel(b, s(d.reasonCode))}` : ""}` };
  }
  // event
  const c = isObj(d.context) ? d.context : {};
  const source = s(c.source), kind = s(c.kind);
  const cd = isObj(c.data) ? c.data : {};
  const level = s(d.level) || "info";
  const ek = b?.eventKinds?.find((x) => x.source === source && x.kind === kind);
  const code = s(d.code);
  const raw = `${code}${d.ruleId ? ` [${s(d.ruleId)}]` : ""} ${s(d.message)}`.trim();
  const issue = level === "warn" || level === "error" || level === "critical";
  const main = issue || (b?.eventKinds ? ek?.level === "main" : true);
  const name = ek?.label ?? (reasonLabel(b, code) !== code ? reasonLabel(b, code) : code);
  let text: string;
  if (code === "PROCESS_ADJUST") text = adjustLine(b, cd);
  else if (source === "process" && kind === "state" && cd.from !== undefined) {
    text = `${stateLabel(b, s(cd.from))} → ${stateLabel(b, s(cd.to))}`;
  } else if (source === "process" && kind === "block" && cd.type) {
    const tag = s(cd.label);
    const bn = `${blockName(b, s(cd.type))}${tag && tag !== blockName(b, s(cd.type)) ? `(${tag})` : ""}`;
    if (cd.phase === "end") {
      const res = ({ ok: "정상", done: "정상", aborted: "중단", error: "오류", failed: "실패" } as Record<string, string>)[s(cd.result)] ?? s(cd.result);
      const el = num(cd.elapsed_s);
      text = `${s(cd.index ?? cd.no)} ${bn} 끝: ${res}${el !== null ? `, ${fmtDur(el)}` : ""}`
        + `${cd.reason ? ` (${reasonLabel(b, s(cd.reason))})` : ""}`;
    } else text = `${s(cd.index ?? cd.no)}/${s(cd.total)} ${bn} 시작`;
  } else if (source === "process" && kind === "manual") {
    // 묶음 18 — 수동 조작 블록 기록(context.data: by·source·no·type·label·result) · 끝내기(MANUAL_END)
    const bn = cd.type ? `${blockName(b, s(cd.type))}${cd.label ? `(${s(cd.label)})` : ""}` : "";
    const who = `${cd.source === "local" ? "노트북" : cd.source === "web" ? "웹" : s(cd.source)}${cd.by ? ` · ${s(cd.by)}` : ""}`;
    const res = ({ done: "끝남", skipped: "건너뜀", aborted: "중단" } as Record<string, string>)[s(cd.result)] ?? s(cd.result);
    text = code === "MANUAL_END" ? `수동 조작 끝내기 · ${who}` : `수동 조작 ${s(cd.no)} ${bn}: ${res} · ${who}`;
  } else if (source === "process" && ["skip", "pause", "resume", "edit", "pause_long"].includes(kind)) {
    // 묶음 13 — 건너뛰기·일시정지·재개·순서 고치기(context.data: by·no·type·label·remainS·pausedSec·summary·revision)
    const bn = cd.type === "delay" ? "딜레이 행" : cd.type ? `${blockName(b, s(cd.type))}${cd.label ? `(${s(cd.label)})` : ""}` : "";
    const who = cd.by ? ` · ${s(cd.by)}` : cd.source ? ` · ${s(cd.source)}` : "";
    const ps = num(cd.pausedSec), rs = num(cd.remainS);
    text = kind === "skip" ? `${s(cd.no)} ${bn} 건너뜀${who}`
      : kind === "pause" ? `${s(cd.no)} ${bn} 일시정지${rs !== null ? ` · 남은 ${fmtDur(rs)}` : ""}${who}`
      : kind === "resume" ? `${s(cd.no)} ${bn} 재개${ps !== null ? ` · 멈춘 시간 ${fmtDur(ps)}` : ""}${who}`
      : kind === "edit" ? `판 ${s(cd.revision)} · ${s(cd.summary) || "순서 고침"}${who}`
      : `일시정지 ${ps !== null ? fmtDur(ps) : ""} 째, 한도 ${num(cd.maxSec) !== null ? fmtDur(num(cd.maxSec) as number) : "-"}, 곧 정지 순서`;
  } else {
    const label = reasonLabel(b, code);
    text = [label !== code && label !== name ? label : "", s(d.message)].filter(Boolean).join(" — ");
  }
  return { level, kind: name, text, raw, main, source: source ? sourceLabel(b, source) : undefined, ...(ek?.desc ? { desc: ek.desc } : {}),
           code: `${code}${d.ruleId ? ` [${s(d.ruleId)}]` : ""}` };
}
