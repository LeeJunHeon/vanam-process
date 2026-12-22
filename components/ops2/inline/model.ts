// 인라인 스퍼터 화면의 판단(순수 함수 — React·DB 없음, scripts/ops2-inline-ui-check.mjs 가 바로 확인한다).
// 무엇을 그릴지는 장비 묶음이 정한다(웹 코드에 PLC 주소·범위를 적지 않는다):
//   태그 표(plcTags: key·kind·group·label·unit·confirmed·note), PLC 버튼(plcButtons), 명령(commands — SEQ enum·ABORT target),
//   구역(chambers), 사유(reasons), 레시피(recipe), HMI 배치(hmiLayout).
// 장치(밸브·펌프·히터·전원) = 같은 앞말의 태그 묶음 — <앞말>.lamp(램프)·.act(출력)·.interlock(래더 인터록 OK)·.on_btn·.off_btn.
// 잠금 순서(lockReason): 로그인 끊김 → 권한 → 쓰기 잠금(읽기 전용 — ABORT·버저 정지도) → 장비 끊김 → 웹이 장비와 끊김 →
//   PLC 값 오래됨 → 결과 기다리는 중(ABORT·버저 정지는 기다리는 중에도 막지 않음). PC 가 래더 인터록을 대신 판단하지 않는다 —
//   인터록 OK 는 보여 주기만 하고, 누름은 래더가 판단한다(예전 화면 버튼과 같음).
import type { Bundle, Perms } from "../chk/types";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

export type ITag = {
  key: string; addr: string; type: string; rw: string; kind: string; group: string; label: string; unit: string;
  scale: number | null; confirmed: boolean; note: string;
};
export type InlineBundle = Bundle & {
  plcTags?: ITag[];
  chambers?: { key: string; label: string; process?: string; sequences?: string[]; pressure?: string | null; runIdColumn?: string }[];
  hmiLayout?: { screen?: string; items?: HmiItem[] };
  plcHazardText?: string;
  statusTexts?: Record<string, Record<string, string>>;
  systemAlarms?: { key: string; label: string; zeroIsAlarm?: boolean }[];
  systemInterlocks?: { key: string; label: string }[];
  dcModeUnits?: Record<string, { unit: string; scale: number; max: number }>;
  busySequences?: string[];
  alarmGroups?: Record<string, number[]>;
};
export type HmiItem = { t: string; label: string; x: number; y: number; w: number; h: number; show?: string[] | null; write?: string[] | null };
export type ZoneState = {
  procState?: string; runId?: string | null; step?: { no?: number | null; label?: string | null } | null; stepLabel?: string | null;
  sequences?: Record<string, { active?: boolean; step?: number | null; interlock?: boolean | null }>; pressure?: number | null;
  run?: { runId?: string | null; elapsedS?: number | null; recipeName?: string | null; recipeStep?: number | null; scanCount?: number | null; scanSet?: number | null } | null;
  alarmStall?: { no?: number; text?: string; since?: number; step?: number | null; stalled?: boolean } | null;
};
export type RecentAlarm = { no: number; text: string; at: number; acked: boolean; ackedBy?: string | null };
export type WriteLockStatus = { mode?: string; writesOpen?: boolean; reason?: string | null };
export type InlineState = {
  procState?: string; runId?: string | null; snapshot?: Record<string, unknown>;
  chambers?: Record<string, ZoneState>;
  alarms?: { code?: string; no?: number | null; key?: string; text?: string; zeroIsAlarm?: boolean }[];
  recentAlarms?: RecentAlarm[];
  recipePartial?: { name?: string | null; at?: number; done?: number; total?: number; detail?: string } | null;
  links?: Record<string, { q?: string | null; age?: number | null }>;
  plc?: { where?: string; connected?: boolean; ageS?: number | null; writeLock?: WriteLockStatus; blocks?: number; polls?: number; pollFail?: number;
    stuckButtons?: string[]; releasePending?: string[] };
  plcRecipe?: { items?: { no: number; steps: (number | string)[] }[]; ageS?: number | null } | null;
  lastRecipe?: { name?: string } | null;
  uplink?: { enabled?: boolean; connected?: boolean; lastOkAt?: string | null; lastError?: string | null; queued?: number; dropped?: number };
  configVersion?: number;
  blind?: boolean;
};

export const asInline = (b: Bundle | null): InlineBundle | null => b as InlineBundle | null;

/** 태그 표(키 → 태그) */
export function tagMap(b: InlineBundle | null): Map<string, ITag> {
  return new Map((b?.plcTags ?? []).map((t) => [t.key, t]));
}

/** 태그 그룹 이름(화면 글 — 묶음에 그룹 이름이 없어서 웹이 정한다). 없는 그룹은 키 그대로 */
export const GROUP_LABEL: Record<string, string> = {
  "pc.vacuum": "P/C 진공", "pc.gas": "P/C 가스", "pc.util": "P/C 냉각수", "pc.heater": "P/C 히터", "pc.dc": "Pulse DC",
  "pc.scan": "SCAN", "pc.throttle": "Throttle Valve", "pc.process": "P/C 공정",
  "ll.vacuum": "L/L 진공", "ll.gas": "L/L 가스", "ll.heater": "L/L 히터", "ll.rf": "RF(L/L)", "ll.motor": "L/L 컨베이어",
  "ld.motor": "LD 컨베이어", sys: "시스템", config: "Config 인터록 값", sequence: "시퀀스", recipe: "레시피", log: "PLC 기록",
};
export const groupLabel = (g: string) => GROUP_LABEL[g] ?? g;
/** 상태·운전 탭의 장치 그룹 순서 */
export const DEVICE_GROUPS = ["pc.vacuum", "ll.vacuum", "pc.gas", "ll.gas", "pc.util", "pc.dc", "ll.rf", "pc.heater", "ll.heater"] as const;

export type Device = {
  base: string; label: string; group: string;
  lamp?: ITag; act?: ITag; interlock?: ITag; on?: ITag; off?: ITag;
  unconfirmed: ITag[];          // 이 장치에서 아직 확인 못 한 태그(미확정 표시·설명)
};

const stripTail = (s: string) => s.replace(/\s*(램프|출력|인터록 OK|ON|OFF)$/u, "").trim();

/** 장치 목록(그룹 순서대로) — 램프·출력·버튼 중 하나라도 있는 앞말 */
export function devicesOf(b: InlineBundle | null): Device[] {
  const tags = b?.plcTags ?? [];
  const by = new Map<string, Device>();
  for (const t of tags) {
    const m = /^(.*)\.(lamp|act|interlock|on_btn|off_btn)$/.exec(t.key);
    if (!m || t.group === "sequence") continue;
    const base = m[1];
    const d = by.get(base) ?? { base, label: "", group: t.group, unconfirmed: [] };
    const slot = ({ lamp: "lamp", act: "act", interlock: "interlock", on_btn: "on", off_btn: "off" } as const)[m[2] as "lamp"];
    d[slot] = t;
    if (!t.confirmed) d.unconfirmed.push(t);
    by.set(base, d);
  }
  for (const d of by.values()) d.label = stripTail((d.lamp ?? d.act ?? d.on ?? d.off)?.label ?? d.base);
  const order = (g: string) => { const i = (DEVICE_GROUPS as readonly string[]).indexOf(g); return i < 0 ? 99 : i; };
  return [...by.values()].filter((d) => d.lamp || d.on).sort((a, b2) => order(a.group) - order(b2.group));
}

/** 장치 켜짐 — 램프(화면 램프와 같은 주소)를 먼저, 없으면 출력. 모르면 null */
export function deviceOn(d: Device, snap: Record<string, unknown> | undefined): boolean | null {
  const v = snap?.[(d.lamp ?? d.act)?.key ?? ""];
  return typeof v === "boolean" ? v : null;
}

/** 명령 인자의 enum(묶음 commands[].args[].enum — chk 타입에는 없는 칸) */
const argEnum = (a: unknown): string[] => (isObj(a) && Array.isArray(a.enum) ? a.enum.map(String) : []);

/** 시퀀스(반자동·자동) — 명령 SEQ 의 seq enum 순서, 이름은 시작 버튼 이름에서 ' ON' 을 뺀 것 */
export type Sequence = { seq: string; label: string; zone: string; startTag?: ITag; stopTag?: ITag; activeKey: string; stepKey: string };
export function sequencesOf(b: InlineBundle | null): Sequence[] {
  const cmd = b?.commands?.find((c) => c.kind === "SEQ");
  const en = argEnum(cmd?.args?.find((a) => a.name === "seq"));
  const tags = tagMap(b);
  const zoneOf = (s: string) => (b?.chambers ?? []).find((c) => (c.sequences ?? []).includes(s))?.key ?? s.split(".")[0];
  return en.map((seq) => {
    const st = tags.get(`${seq}.start_btn`);
    return { seq, label: (st?.label ?? seq).replace(/\s*ON$/u, ""), zone: zoneOf(seq), startTag: st, stopTag: tags.get(`${seq}.stop_btn`),
             activeKey: `${seq}.active`, stepKey: `${seq}.step` };
  });
}

/** ABORT 대상(명령 ABORT 의 target enum) — 이름은 화면 글 */
export const ABORT_LABEL: Record<string, string> = { ll: "L/L ABORT", pc: "P/C ABORT", system: "SYSTEM ABORT" };
export function abortTargets(b: InlineBundle | null): string[] {
  const cmd = b?.commands?.find((c) => c.kind === "ABORT");
  return argEnum(cmd?.args?.find((a) => a.name === "target"));
}

/** 구역 이름 — 묶음 chambers[].label */
export function zoneLabel(b: InlineBundle | null, z: string): string {
  return (b?.chambers ?? []).find((c) => c.key === z)?.label ?? z;
}

// ───────────── 쓰기 잠금·조작 잠금 ─────────────
export const READ_ONLY_TEXT = "읽기 전용 — 조작은 기존 프로그램에서";

/** 쓰기 잠금 — state.plc.writeLock(장비 write_lock.status)이 먼저, 없으면 hello.writesAllowed. 열려 있으면 null */
export function writeLockOf(st: InlineState | null, writesAllowed: boolean | undefined, b: InlineBundle | null): { reason: string; code: string | null } | null {
  const wl = st?.plc?.writeLock;
  const closed = wl ? wl.writesOpen === false : writesAllowed === false;
  if (!closed) return null;
  const code = wl?.reason ?? null;
  const label = code ? b?.reasons?.find((r) => r.code === code)?.label ?? "장비 사유" : wl?.mode === "bench" ? "bench(읽기 전용 모드)" : "장비 쓰기 잠금";
  return { reason: label, code };
}

export type LockCtx = {
  authLost: boolean; perms: Perms | undefined; writeLock: { reason: string } | null; connected: boolean;
  webOnline: boolean; local: boolean; plcOk: boolean; inflight: (key: string) => boolean;
};
/** 정지 쪽 — 결과를 기다리는 중에도 막지 않는다(쓰기 잠금·끊김에는 막힌다) */
export const STOP_KINDS = ["ABORT", "BUZZER_STOP"] as const;

/** 조작 잠금 이유(없으면 null). kind = 명령, key = 기다리는 동안 막는 단위(기본 kind) */
export function lockReason(c: LockCtx, kind: string, key: string = kind): string | null {
  if (c.authLost) return "로그인이 끊김 — 새로고침";
  if (!c.perms || !c.perms.kinds.includes(kind)) return c.perms && !c.perms.canOperate ? "권한 없음(장비 담당자·관리자만)" : "이 화면에서 할 수 없는 명령";
  if (c.writeLock) return `${READ_ONLY_TEXT}(${c.writeLock.reason})`;
  if (!c.connected) return "장비 연결 끊김";
  if (!c.local && !c.webOnline) return "웹이 장비와 끊김";
  if (!c.plcOk) return "PLC 값 오래됨";
  if (!(STOP_KINDS as readonly string[]).includes(kind) && c.inflight(key)) return "결과를 기다리는 중";
  return null;
}

// ───────────── 값 글 ─────────────
/** 태그 값 → 글. Torr 는 지수(1.2E-3), 켜짐/꺼짐은 부르는 쪽이. 값이 없으면 "" */
export function valueText(t: ITag | undefined, v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "ON" : "OFF";
  if (typeof v !== "number" || !Number.isFinite(v)) return String(v);
  if (t?.unit === "Torr") return v === 0 ? "0" : v.toExponential(1).replace("e", "E");
  return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(2)));
}

/** 미확정 설명 한 줄 */
export const pendingNote = (t: ITag) => `미확정 — ${t.note || "실제 장비로 아직 확인 못 함"}`;

/** 지금 알람 줄 — PLC 알람 비트가 켜져 있는 동안만(장비 state.alarms). 상태 띠·대시보드 개수도 이것만 센다 */
export function alarmLines(st: InlineState | null): { key: string; text: string }[] {
  return (st?.alarms ?? []).map((a, i) => ({ key: `${a.key ?? a.code ?? "a"}-${a.no ?? i}`, text: `${a.no != null ? `[${a.no}] ` : ""}${a.text ?? a.code ?? "알람"}` }));
}

/** 최근 알람 줄(PLC 알람 기록 FIFO 번호 — 시각·확인). 확인 = 버저 정지 또는 PLC 버저 꺼짐 */
export function recentAlarmLines(st: InlineState | null): { key: string; no: number; text: string; at: number; acked: boolean; by: string }[] {
  return (st?.recentAlarms ?? []).map((a, i) => ({ key: `${a.at}-${a.no}-${i}`, no: a.no, text: a.text, at: a.at, acked: !!a.acked, by: a.ackedBy ?? "" }));
}

/** 상태 글(D06173·D06174 값 → 글) — 묶음 statusTexts. 모르는 값은 '값 n' */
export function statusText(b: InlineBundle | null, key: string, v: unknown): string {
  if (typeof v !== "number") return "—";
  return b?.statusTexts?.[key]?.[String(v)] ?? `값 ${v}`;
}

/** 공정 중(레시피 쓰기를 장비가 BUSY 로 거부하는 시퀀스 — 묶음 busySequences) */
export function busySequence(b: InlineBundle | null, snap: Record<string, unknown> | undefined): string | null {
  for (const s of b?.busySequences ?? []) if (snap?.[`${s}.active`] === true) return s;
  return null;
}

/** 버튼 확인창 — 냉각수 닫기는 경고(사람·장비), 그 밖은 장비 위험 문구 */
/** 버튼 확인창. snap 을 주면 같은 장치의 래더 인터록(<장치>.interlock)이 꺼져 있을 때 켜는 버튼에 경고 줄을 붙인다(막지는 않음 — 판단은 PLC) */
export function buttonAsk(b: InlineBundle | null, t: ITag, snap?: Record<string, unknown>): { kind: string; label: string; args: Record<string, unknown>; key: string; note?: string; danger?: boolean; red?: boolean; alarm?: boolean; lines?: string[] } {
  const key = `BUTTON:${t.key}`;
  if (/^pc\.water_(in|out)\.close_btn$/.test(t.key)) {
    return { kind: "BUTTON", label: t.label, args: { tag: t.key }, key, red: true, alarm: true, danger: true,
      lines: ["냉각수를 닫습니다 — 챔버·타깃 냉각이 멈춥니다.", "공정·Pulse DC·RF·히터가 꺼져 있는지 먼저 확인하세요."], note: b?.plcHazardText };
  }
  const base = t.key.replace(/\.[a-z0-9_]+_btn$/, "");
  const turnsOn = /\.(on|open|start|run)_btn$/.test(t.key);
  const ilOff = turnsOn && snap?.[`${base}.interlock`] === false;
  return { kind: "BUTTON", label: t.label, args: { tag: t.key }, key, note: b?.plcHazardText,
    lines: ilOff ? ["래더 인터록이 꺼져 있습니다 — 눌러도 PLC 가 받아들이지 않을 수 있습니다(1.5 초 뒤 결과를 알림으로)."] : undefined };
}

/** h·m·s 세 태그 → 'h:mm:ss'(값이 없으면 —) */
export function hmsText(snap: Record<string, unknown> | undefined, base: string): string {
  const [h, m, s] = ["h", "m", "s"].map((x) => snap?.[`${base}_${x}`]);
  if (typeof h !== "number" || typeof m !== "number" || typeof s !== "number") return "—";
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** 초 → 'h:mm:ss' */
export function secText(sec: number | null | undefined): string {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec < 0) return "—";
  const t = Math.floor(sec);
  return `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

/** 알람 비트 켜짐(0 = 알람인 온도 조절기 비트는 거꾸로). 값이 없으면 null */
export function alarmBitOn(snap: Record<string, unknown> | undefined, a: { key: string; zeroIsAlarm?: boolean }): boolean | null {
  const v = snap?.[a.key];
  if (typeof v !== "boolean") return null;
  return a.zeroIsAlarm ? !v : v;
}

/** 인터록 줄 — 인터록 OK 가 아닌(false) 장치 */
export function interlockOff(devs: Device[], snap: Record<string, unknown> | undefined): Device[] {
  return devs.filter((d) => d.interlock && snap?.[d.interlock.key] === false);
}

/** 명령 결과 거부 사유 이름 — 묶음 reasons 의 label(없으면 '장비 사유') */
export function reasonText(b: InlineBundle | null, code: string | null | undefined): string {
  if (!code) return "";
  return b?.reasons?.find((r) => r.code === code)?.label ?? "장비 사유";
}

/** HMI 항목의 켜짐 — show 목록의 첫 램프·센서(열림) 비트 */
export function hmiOn(it: HmiItem, tags: Map<string, ITag>, snap: Record<string, unknown> | undefined): boolean | null {
  for (const k of it.show ?? []) {
    const t = tags.get(k);
    if (!t || t.type !== "bit") continue;
    const v = snap?.[k];
    if (typeof v === "boolean") return v;
  }
  return null;
}

export const isObjVal = isObj;
