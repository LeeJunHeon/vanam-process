"use client";

// 인라인 스퍼터 HMI 탭 — 예전 Over-View 화면(캡처2)과 같은 자리 배치를 새로 그린 계통도(제조사 로고·그림은 쓰지 않는다).
// 그림 규칙은 챔버12·챔버K HMI(Ch12Hmi·Chk2Hmi)와 같다: 밸브 = 나비, 펌프 = 원, 켜짐·열림 = 진회색 채움, 꺼짐 = 흰 바탕 회색 테두리,
// 배관은 그 구간을 여는 밸브·펌프가 켜진 구간만 진회색, 값 없음(끊김·PLC 값 오래됨) = 점선. 글자는 그림·배관과 겹치지 않게 자리를 정했다
// (화면 검사가 실제 브라우저에서 글자 칸끼리·글자와 그림이 겹치는지 잰다 — 0 이어야 한다).
// 배치: 위 = 상태 두 줄(D06173·D06174 글)·버저 정지 / 왼쪽 = 운전 버튼(예전 순서)·SYSTEM INTERLOCK·SYSTEM ALARM·냉각수 /
//   가운데 = 계통도(LOADER – Door/V – LOAD LOCK – Gate/V – PROCESS CHAMBER, 트레이 센서, 컨베이어, 진공·가스) /
//   오른쪽 = SCAN·PULSE DC·RF·히터 온도 / 아래 = 동작 기록과 알람 나란히. 예전 화면의 Ar-1/Out·Ar-2/Out·O2/Out·Ar/Out·L.GM/V 는 '그 밖의 장치' 목록.
// 장치를 누르면 그 자리에 작은 창 — 상태·래더 인터록·버튼·설정값. 버튼은 운전 탭과 같은 명령·확인창·잠금(model.lockReason·buttonAsk).
// 1600×1000 에서 계통도와 버튼이 한 화면에, 좁은 화면은 계통도만 가로로 밀린다.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { X } from "lucide-react";
import { FS, Btn, Card, Empty, KV, StateBox, Val, T, type Ask } from "../chk/kit";
import type { FeedItem } from "../chk/useChk2";
import { Pending, SetpointRow } from "./InlineStatus";
import {
  alarmBitOn, alarmLines, buttonAsk, hmsText, pendingNote, recentAlarmLines, statusText, tagMap, valueText,
  type ITag, type InlineBundle, type InlineState,
} from "./model";

type Lock = (kind: string, key?: string) => string | null;
type Snap = Record<string, unknown> | undefined;
type Spec = { title: string; show: string[]; write: string[] };
type Pop = Spec & { x: number; y: number };
type Opener = (e: { clientX: number; clientY: number }, s: Spec) => void;

const FONT = "Pretendard, system-ui, sans-serif";
const VB_W = 900;
const VB_H = 590;
// 이름·상태 두 줄 간격 18 — 웹 글꼴(Pretendard)이 없어 맑은 고딕으로 그려도(글 상자가 더 큼) 겹치지 않게(ops2:inline-ui hmi:overlap)
const NAME = 13;
const SMALL = 12;
/** 계통도에 그리지 않는 장치(예전 화면의 출구 밸브·L/L 가스 메인) — '그 밖의 장치' 목록 */
export const OTHER_DEVICES = ["pc.ar1_out", "pc.ar2_out", "pc.o2_out", "ll.ar_out", "ll.gm"] as const;

/** 운전 버튼(예전 Over-View 왼쪽 순서) — seq = 명령 SEQ 의 seq, abort = 명령 ABORT 의 target */
const OP_BUTTONS: ({ label: string; seq: string } | { label: string; abort: string })[] = [
  { label: "LL PUMPING", seq: "ll.pumping" }, { label: "PC PUMPING", seq: "pc.pumping" },
  { label: "LL VENT", seq: "ll.vent" }, { label: "PC VENT", seq: "pc.vent" },
  { label: "LL PROCESS", seq: "ll.process" }, { label: "PC PROCESS", seq: "pc.process" },
  { label: "LL ABORT", abort: "ll" }, { label: "PC ABORT", abort: "pc" },
  { label: "TRANSFER LD→LL", seq: "xfer.ld_ll" }, { label: "TRANSFER LL→PC", seq: "xfer.ll_pc" },
  { label: "TRANSFER PC→LL", seq: "xfer.pc_ll" }, { label: "TRANSFER LL→LD", seq: "xfer.ll_ld" },
  { label: "SYSTEM ABORT", abort: "system" },
  { label: "FULL AUTO", seq: "auto.full" },
];
const ABORT_SEQ: Record<string, string> = { ll: "ll.abort", pc: "pc.abort", system: "auto.system_abort" };

export default function InlineHmi({ bundle, st, lock, onAsk, feed = [] }: {
  bundle: InlineBundle | null; st: InlineState | null; lock: Lock; onAsk: (a: Ask) => void; feed?: FeedItem[];
}) {
  const tags = useMemo(() => tagMap(bundle), [bundle]);
  const [pop, setPop] = useState<Pop | null>(null);
  const snap = st?.snapshot;
  if (!bundle) return <Card><Empty>장비 정보를 받는 중입니다.</Empty></Card>;
  const open: Opener = (e, s) => setPop({ ...s, x: e.clientX, y: e.clientY });
  const dev = (base: string, title?: string): Spec => ({
    title: title ?? (tags.get(`${base}.lamp`)?.label ?? base).replace(/\s*램프$/u, ""),
    show: [`${base}.lamp`, `${base}.act`, `${base}.interlock`].filter((k) => tags.has(k)),
    write: [`${base}.on_btn`, `${base}.off_btn`].filter((k) => tags.has(k)),
  });
  const s1 = statusText(bundle, "sys.status", snap?.["sys.status"]);
  const s2 = statusText(bundle, "pc.status", snap?.["pc.status"]);
  const buzz = tags.get("sys.buzzer_stop_btn");
  const nowAlarms = alarmLines(st);
  return (
    <div className="space-y-2" data-inline-hmi-page="">
      <section className="flex flex-wrap items-center gap-2 rounded-[12px] border border-[#D9DDE3] bg-white px-3 py-2">
        <div className="grid min-w-0 flex-1 grid-cols-1 gap-1 sm:grid-cols-2" data-inline-status-lines="">
          <StatusLine label="운전" text={s1} on={typeof snap?.["sys.status"] === "number" && snap["sys.status"] !== 0} />
          <StatusLine label="진행" text={s2} on={typeof snap?.["pc.status"] === "number" && snap["pc.status"] !== 0} />
        </div>
        {nowAlarms.length > 0 && <span className={`rounded-[8px] bg-[#FEE4E2] px-2 py-1 ${FS.body} font-semibold text-[#B42318]`}>알람 {nowAlarms.length}개</span>}
        <Btn kind="danger" lock={lock("BUZZER_STOP")} title={buzz && !buzz.confirmed ? pendingNote(buzz) : undefined}
          onClick={() => onAsk({ kind: "BUZZER_STOP", label: "버저 정지", args: {}, stop: true, note: "버저를 멈춥니다. 최근 알람이 확인됨으로 바뀝니다." })}>
          BUZZER STOP
        </Btn>
      </section>

      <div className="grid grid-cols-1 gap-2 lg:grid-cols-[200px_minmax(0,1fr)] 2xl:grid-cols-[200px_minmax(0,1fr)_270px]">
        <LeftPanel bundle={bundle} st={st} tags={tags} lock={lock} onAsk={onAsk} open={open} />
        <section className="min-w-0 rounded-[12px] border border-[#D9DDE3] bg-white p-2">
          <div className="overflow-x-auto" data-inline-hmi-scroll="">
            <Diagram tags={tags} snap={snap} blind={!!st?.blind} open={open} dev={dev} />
          </div>
          <OtherDevices tags={tags} snap={snap} open={open} dev={dev} />
        </section>
        {/* 넓은 화면(2xl)에서는 세 칸이 한 화면 — 오른쪽 칸이 길면 칸 안에서만 스크롤 */}
        <div className="lg:col-span-2 2xl:col-span-1 2xl:max-h-[calc(100vh-330px)] 2xl:min-h-[560px] 2xl:overflow-y-auto 2xl:pr-0.5" data-inline-hmi-right="">
          <RightPanel bundle={bundle} st={st} tags={tags} lock={lock} onAsk={onAsk} open={open} dev={dev} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
        <OpLog feed={feed} />
        <AlarmList st={st} />
      </div>

      {pop && <DevicePopup pop={pop} bundle={bundle} tags={tags} snap={snap} lock={lock} onAsk={onAsk} onClose={() => setPop(null)} />}
    </div>
  );
}

function StatusLine({ label, text, on }: { label: string; text: string; on: boolean }) {
  return (
    <div className={`flex min-w-0 items-center gap-2 rounded-[8px] px-2 py-1 ${on ? "bg-[#3A424D] text-white" : "bg-[#F5F6F8] text-[#1B1F24]"}`}>
      <span className={`${FS.small} ${on ? "text-white" : "text-[#5B6470]"}`}>{label}</span>
      <b className={`truncate ${FS.card}`}>{text}</b>
    </div>
  );
}

function Lamp({ on, alarm }: { on: boolean | null; alarm?: boolean }) {
  return (
    <span aria-hidden className={`inline-block h-3 w-3 shrink-0 rounded-full border ${
      on === null ? "border-dashed border-[#8A929D] bg-white" : on ? (alarm ? "border-[#B42318] bg-[#B42318]" : "border-[#3A424D] bg-[#3A424D]") : "border-[#8A929D] bg-white"}`} />
  );
}

// ───────────── 왼쪽: 운전 버튼·SYSTEM INTERLOCK·SYSTEM ALARM·냉각수 ─────────────
function LeftPanel({ bundle, st, tags, lock, onAsk, open }: {
  bundle: InlineBundle; st: InlineState | null; tags: Map<string, ITag>; lock: Lock; onAsk: (a: Ask) => void; open: Opener;
}) {
  const snap = st?.snapshot;
  const flow = tags.get("pc.water_flow");
  return (
    <div className="space-y-2 lg:max-h-[calc(100vh-330px)] lg:min-h-[560px] lg:overflow-y-auto lg:pr-0.5" data-inline-hmi-left="">
      <section className="rounded-[12px] border border-[#D9DDE3] bg-white p-2">
        <div className="grid grid-cols-2 gap-1">
          {OP_BUTTONS.map((b) => {
            const seq = "seq" in b ? b.seq : ABORT_SEQ[b.abort];
            const act = snap?.[`${seq}.active`];
            const il = snap?.[`${seq}.interlock`];
            const lk = "seq" in b ? lock("SEQ", `SEQ:${b.seq}`) : lock("ABORT", `ABORT:${b.abort}`);
            const wide = b.label === "SYSTEM ABORT" || b.label === "FULL AUTO";
            const press = () => {
              if ("abort" in b) {
                onAsk({ kind: "ABORT", label: b.label, args: { target: b.abort }, key: `ABORT:${b.abort}`, stop: true, note: "래더 ABORT 시퀀스를 시작합니다(예전 화면 ABORT 버튼과 같음)." });
                return;
              }
              const on = act !== true;
              onAsk({ kind: "SEQ", label: b.label, detail: on ? "→ ON" : "→ OFF", args: { seq: b.seq, on }, key: `SEQ:${b.seq}`, stop: !on,
                note: on ? bundle.plcHazardText : undefined, lines: on && il === false ? ["래더 인터록 조건이 맞지 않습니다 — 눌러도 PLC 가 받아들이지 않을 수 있습니다."] : undefined });
            };
            return (
              <div key={b.label} className={wide ? "col-span-2" : ""}>
                <button type="button" disabled={!!lk} data-inline-op={seq} aria-pressed={act === true} onClick={press}
                  title={lk ? `잠김: ${lk}` : il === false ? "래더 인터록 조건이 맞지 않음 — 눌러도 PLC 가 받아들이지 않을 수 있음" : undefined}
                  className={`flex min-h-9 w-full items-center justify-center rounded-[8px] border px-1 py-0.5 text-center leading-tight ${FS.small} font-semibold disabled:cursor-not-allowed disabled:opacity-45 ${
                    act === true ? "border-[#3A424D] bg-[#3A424D] text-white" : "abort" in b ? "border-[#B42318] bg-white text-[#B42318] hover:bg-[#FEE4E2]"
                      : "border-[#D9DDE3] bg-white text-[#1B1F24] hover:bg-[#F5F6F8]"}`}>
                  {/* 좁은 칸에서는 'TRANSFER' / 'LD→LL' 두 줄로 — 글자를 자르지 않는다 */}
                  <span className="break-words">{b.label.startsWith("TRANSFER ") ? <>TRANSFER<br />{b.label.slice(9)}</> : b.label}</span>
                </button>
                {il === false && "seq" in b && <p className={`${FS.small} truncate text-[#B54708]`} data-inline-op-interlock={seq}>인터록 꺼짐</p>}
              </div>
            );
          })}
        </div>
      </section>
      <section className="rounded-[12px] border border-[#D9DDE3] bg-white p-2" data-inline-sys-interlock="">
        <h4 className={`mb-1 ${FS.small} font-bold text-[#5B6470]`}>SYSTEM INTERLOCK</h4>
        {(bundle.systemInterlocks ?? []).map((a) => {
          const v = snap?.[a.key];
          const t = tags.get(a.key);
          return (
            <div key={a.key} className={`flex items-center gap-1.5 py-0.5 ${FS.small}`}>
              <Lamp on={typeof v === "boolean" ? v : null} />
              <span className="truncate">{a.label}</span>{t && !t.confirmed && <Pending tags={[t]} />}
            </div>
          );
        })}
      </section>
      <section className="rounded-[12px] border border-[#D9DDE3] bg-white p-2" data-inline-sys-alarm="">
        {/* SYSTEM ALARM 17(1 = 알람)과 온도 조절기 7(0 = 알람 — 묶음 zeroIsAlarm) */}
        {([["SYSTEM ALARM", false], ["온도 조절기", true]] as const).map(([title, zero]) => {
          const list = (bundle.systemAlarms ?? []).filter((a) => !!a.zeroIsAlarm === zero);
          const nOn = list.filter((a) => alarmBitOn(snap, a)).length;
          // 켜진 알람이 있으면 펼쳐 둔다 — 없으면 '정상 n' 한 줄(눌러서 전체) — 1600×1000 한 화면에 들어가게
          return (
            <details key={title} open={nOn > 0 || undefined} className={zero ? "mt-1.5" : ""}>
              <summary className={`flex cursor-pointer list-none items-center justify-between gap-1 ${FS.small} font-bold text-[#5B6470]`}>
                <span>{title}</span>
                <span className={nOn ? "text-[#B42318]" : "font-normal"}>{nOn ? `알람 ${nOn}` : `정상 ${list.length}`} ▾</span>
              </summary>
              <div className="mt-1">
                {list.map((a) => {
                  const on = alarmBitOn(snap, a);
                  return (
                    <div key={a.key} className={`flex items-center gap-1.5 py-px ${FS.small} ${on ? "font-semibold text-[#B42318]" : ""}`}
                      data-inline-alarm-bit={zero ? undefined : a.key} data-inline-tc-bit={zero ? a.key : undefined}>
                      <Lamp on={on} alarm />
                      <span className="truncate">{zero ? a.label.replace(" 알람", "") : a.label}</span>
                    </div>
                  );
                })}
              </div>
            </details>
          );
        })}
      </section>
      <section className="rounded-[12px] border border-[#D9DDE3] bg-white p-2" data-inline-water="">
        <h4 className={`mb-1 ${FS.small} font-bold text-[#5B6470]`}>CHAMBER WATER</h4>
        <div className="grid grid-cols-2 gap-1">
          {(["in", "out"] as const).map((w) => {
            const base = `pc.water_${w}`;
            const v = snap?.[`${base}.open`];
            return (
              <button key={w} type="button" data-inline-water-btn={w}
                onClick={(e) => open(e, { title: `WATER ${w.toUpperCase()}`, show: [`${base}.open`, `${base}.close_out`, `${base}.interlock`].filter((k) => tags.has(k)),
                  write: [`${base}.open_btn`, `${base}.close_btn`] })}
                className={`h-9 rounded-[8px] border ${FS.small} font-semibold ${v === true ? "border-[#3A424D] bg-[#3A424D] text-white" : v === false ? "border-[#8A929D] bg-white text-[#1B1F24]" : "border-dashed border-[#8A929D] bg-white text-[#5B6470]"}`}>
                {w.toUpperCase()} {v === true ? "열림" : v === false ? "닫힘" : "—"}
              </button>
            );
          })}
        </div>
        <KV k="유량">{flow ? <span className="inline-flex items-center gap-1"><Val text={valueText(flow, snap?.[flow.key])} unit={flow.unit} />{!flow.confirmed && <Pending tags={[flow]} />}</span> : "—"}</KV>
      </section>
    </div>
  );
}

// ───────────── 가운데: 계통도 ─────────────
function Diagram({ tags, snap, blind, open, dev }: {
  tags: Map<string, ITag>; snap: Snap; blind: boolean; open: Opener; dev: (base: string, title?: string) => Spec;
}) {
  const b = (k: string): boolean | null => { const v = snap?.[k]; return typeof v === "boolean" ? v : null; };
  const on = (k: string) => b(k) === true;
  const lampOf = (base: string) => (tags.has(`${base}.lamp`) ? `${base}.lamp` : `${base}.act`);
  const vtext = (k: string) => { const t = tags.get(k); const x = valueText(t, snap?.[k]); return x ? `${x}${t?.unit ? ` ${t.unit}` : ""}` : "—"; };
  const pend = (keys: string[]) => keys.some((k) => tags.get(k)?.confirmed === false);
  const text = (x: number, y: number, s: string, o: { size?: number; bold?: boolean; color?: string; anchor?: "start" | "middle" | "end" } = {}) => (
    <text x={x} y={y} textAnchor={o.anchor ?? "middle"} fontSize={o.size ?? NAME} fontWeight={o.bold ? 700 : 400} fill={o.color ?? T.text} fontFamily={FONT} data-hmi-text="">{s}</text>
  );
  const node = (spec: Spec, label: string, children: ReactNode) => (
    <g role="button" tabIndex={0} aria-label={`${label} · 눌러서 상태와 버튼`} style={{ cursor: "pointer", outline: "none", pointerEvents: "bounding-box" as CSSProperties["pointerEvents"] }} data-hmi-node={label}
      className="[&:focus-visible>.ring]:opacity-100 [&:hover>.ring]:opacity-100"
      onClick={(e) => open(e, spec)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        const r = (e.currentTarget as SVGGElement).getBoundingClientRect();
        open({ clientX: r.right, clientY: r.top }, spec);
      }}>
      <title>{label}</title>
      {children}
    </g>
  );
  const word = (k: string, kind: "open" | "run") => { const v = b(k); return v === null ? "—" : v ? (kind === "open" ? "열림" : "켜짐") : (kind === "open" ? "닫힘" : "꺼짐"); };
  const fill = (k: string) => (on(k) ? T.on : "#FFFFFF");
  const stroke = (k: string) => (b(k) === null ? T.off : on(k) ? T.on : T.off);
  const dash = (k: string) => (b(k) === null ? "4 3" : undefined);
  const stColor = (k: string) => (b(k) === null ? T.off : T.muted);

  /** 나비 밸브 — side: 이름·상태 글 자리 */
  const valve = (base: string, x: number, y: number, name: string, o: { vertical?: boolean; side?: "below" | "right" | "left" | "above" } = {}) => {
    const lamp = lampOf(base);
    const st = word(lamp, "open");
    const side = o.side ?? "below";
    const [lx, ly, ly2, anc] = side === "right" ? [x + 18, y - 5, y + 13, "start" as const] : side === "left" ? [x - 18, y - 5, y + 13, "end" as const]
      : side === "above" ? [x, y - 35, y - 17, "middle" as const] : [x, y + 27, y + 45, "middle" as const];
    return node(dev(base, name), name, <>
      <rect className="ring" x={x - 15} y={y - 15} width={30} height={30} rx={7} fill="none" stroke={T.primary} strokeWidth={2} opacity={0} />
      <path data-shape="valve" d={o.vertical ? `M${x - 8},${y - 10} L${x + 8},${y + 10} L${x - 8},${y + 10} L${x + 8},${y - 10} Z`
        : `M${x - 11},${y - 8} L${x + 11},${y + 8} L${x + 11},${y - 8} L${x - 11},${y + 8} Z`}
        fill={fill(lamp)} stroke={stroke(lamp)} strokeWidth={2} strokeDasharray={dash(lamp)} strokeLinejoin="round" />
      {text(lx, ly, name + (pend([lamp]) ? " ?" : ""), { bold: true, anchor: anc })}
      {text(lx, ly2, st, { size: SMALL, color: stColor(lamp), anchor: anc })}
    </>);
  };
  const pump = (base: string, x: number, y: number, name: string) => {
    const lamp = lampOf(base);
    return node(dev(base, name), name, <>
      <circle className="ring" cx={x} cy={y} r={22} fill="none" stroke={T.primary} strokeWidth={2} opacity={0} />
      <circle data-shape="pump" cx={x} cy={y} r={18} fill={fill(lamp)} stroke={stroke(lamp)} strokeWidth={2} strokeDasharray={dash(lamp)} />
      <path data-shape="pump" d={`M${x - 6},${y - 9} L${x + 9},${y} L${x - 6},${y + 9} Z`} fill="none" stroke={on(lamp) ? "#FFFFFF" : T.text} strokeWidth={2} strokeLinejoin="round" />
      {text(x + 26, y - 5, name, { bold: true, anchor: "start" })}
      {text(x + 26, y + 13, word(lamp, "run"), { size: SMALL, color: stColor(lamp), anchor: "start" })}
    </>);
  };
  /** 압력계·MFC 값 칸 — 제목 한 줄 + 값 한 줄(칸 안 글은 칸의 것 — 겹침 검사는 칸 밖 그림·글과만) */
  const gauge = (x: number, y: number, w: number, title: string, value: string, spec: Spec, keys: string[]) => {
    const none = keys.some((k) => snap?.[k] === undefined);
    return node(spec, title, <>
      <rect className="ring" x={x - 3} y={y - 3} width={w + 6} height={50} rx={9} fill="none" stroke={T.primary} strokeWidth={2} opacity={0} />
      <rect data-box="" x={x} y={y} width={w} height={44} rx={7} fill="#FFFFFF" stroke={none ? T.off : T.border} strokeWidth={1.5} strokeDasharray={none ? "4 3" : undefined} />
      {text(x + w / 2, y + 16, title + (pend(keys) ? " ?" : ""), { size: SMALL, color: T.muted })}
      {text(x + w / 2, y + 35, value, { bold: true, color: T.value })}
    </>);
  };
  /** 도어·게이트 — 세운 막대(열림 = 진회색), 이름·상태는 위 */
  const gate = (base: string, x: number, name: string) => {
    const k = `${base}.open`;
    return node({ title: name, show: [`${base}.open`, `${base}.closed`].filter((q) => tags.has(q)), write: [`${base}.open_btn`, `${base}.close_btn`].filter((q) => tags.has(q)) }, name, <>
      <rect className="ring" x={x - 4} y={176} width={24} height={118} rx={6} fill="none" stroke={T.primary} strokeWidth={2} opacity={0} />
      <rect data-shape="gate" x={x} y={180} width={16} height={110} rx={3} fill={fill(k)} stroke={stroke(k)} strokeWidth={2} strokeDasharray={dash(k)} />
      {text(x + 8, 156, name, { bold: true })}
      {text(x + 8, 175, word(k, "open"), { size: SMALL, color: stColor(k) })}
    </>);
  };
  const sensor = (k: string, x: number, n: string) => (
    <g key={k} data-hmi-sensor={k}>
      <title>{tags.get(k)?.label ?? k}</title>
      <circle data-shape="sensor" cx={x} cy={207} r={5} fill={fill(k)} stroke={stroke(k)} strokeWidth={1.5} strokeDasharray={dash(k)} />
      {text(x + 8, 211, n, { size: SMALL, color: T.muted, anchor: "start" })}
    </g>
  );
  /** 컨베이어 — 체임버 칸 안 아래(속도·CW/CCW 램프). 누르면 CW·CCW·STOP·속도 */
  const conveyor = (z: "ld" | "ll" | "pc", x: number, speedKey: string) => {
    const lamp = (k: string, lx: number, n: string) => (
      <>
        <circle data-shape="lamp" cx={lx} cy={260} r={4.5} fill={fill(k)} stroke={stroke(k)} strokeWidth={1.5} strokeDasharray={dash(k)} />
        {text(lx + 8, 264, n, { size: SMALL, anchor: "start" })}
      </>
    );
    const name = `${z.toUpperCase()} 컨베이어`;
    return node({ title: name, show: [`${z}.motor.cw`, `${z}.motor.ccw`, speedKey].filter((k) => tags.has(k)),
      write: [`${z}.motor.cw_btn`, `${z}.motor.ccw_btn`, `${z}.motor.stop_btn`, speedKey].filter((k) => tags.has(k)) }, name, <>
      <rect className="ring" x={x - 4} y={230} width={104} height={42} rx={6} fill="none" stroke={T.primary} strokeWidth={2} opacity={0} />
      {text(x, 244, `컨베이어 ${vtext(speedKey)}`, { size: SMALL, anchor: "start" })}
      {lamp(`${z}.motor.cw`, x + 4, "CW")}
      {lamp(`${z}.motor.ccw`, x + 46, "CCW")}
    </>);
  };
  const pipe = (x1: number, y1: number, x2: number, y2: number, live: boolean) => (
    <line key={`${x1},${y1},${x2},${y2}`} data-shape="pipe" x1={x1} y1={y1} x2={x2} y2={y2} stroke={live ? T.on : T.pipe} strokeWidth={5} strokeLinecap="round" />
  );
  const vent = (x: number, y: number) => <path key={`v${x}`} data-shape="vent" d={`M${x - 6},${y + 10} L${x + 6},${y + 10} L${x},${y} Z`} fill="#FFFFFF" stroke={T.off} strokeWidth={1.5} />;
  const head = (x: number, w: number, s: string) => (
    <g key={s}>
      <rect data-box="" x={x} y={6} width={w} height={24} rx={5} fill="#F5F6F8" stroke={T.border} strokeWidth={1} />
      {text(x + w / 2, 23, s, { size: SMALL, bold: true, color: T.muted })}
    </g>
  );
  const mfc = (g: string, title: string, x: number, y: number) => {
    const pv = valueText(tags.get(`${g}.pv`), snap?.[`${g}.pv`]) || "—", sp = valueText(tags.get(`${g}.sp`), snap?.[`${g}.sp`]) || "—";
    return gauge(x, y - 22, 88, `${title} MFC`, `${pv} / ${sp}`, { title: `${title} MFC(PV / SP)`, show: [`${g}.pv`, `${g}.sp`], write: [`${g}.sp`] }, [`${g}.pv`, `${g}.sp`]);
  };

  const ll = { rv: on("ll.rv.lamp"), sv: on("ll.sv.lamp"), rp: on("ll.rpump.lamp"), ar: on("ll.ar_in.lamp"), svv: on("ll.svv.lamp"), vv: on("ll.vv.lamp") };
  const pc = { mv: on("pc.mv.lamp"), fv: on("pc.fv.lamp"), rv: on("pc.rv.lamp"), rp: on("pc.rpump.lamp"), tmp: on("pc.tmp.lamp"), vv: on("pc.vv.lamp"),
    gm: on("pc.gm.lamp"), ar1: on("pc.ar1_in.lamp"), ar2: on("pc.ar2_in.lamp"), o2: on("pc.o2_in.lamp") };
  const gasAny = pc.ar1 || pc.ar2 || pc.o2;
  const tvRaw = snap?.["pc.tv.position"];
  const tvMode = b("pc.tv.mode_pressure") ? "압력 모드" : b("pc.tv.mode_position") ? "위치 모드" : b("pc.tv.full_open") ? "전개" : b("pc.tv.full_close") ? "전폐" : "—";
  const tmpSt = (k: string, n: string) => (b(k) === true ? n : null);
  const tmpLine = [tmpSt("pc.tmp.acc", "ACC"), tmpSt("pc.tmp.normal", "NORMAL"), tmpSt("pc.tmp.break", "BREAK"), tmpSt("pc.tmp.fault", "FAULT")].filter(Boolean).join(" ")
    || (b("pc.tmp.lamp") === null ? "—" : "정지");
  const ccgOn = b("pc.ccg.lamp");
  const tmpNode: Spec = {
    title: "TMP", show: ["pc.tmp.lamp", "pc.tmp.act", "pc.tmp.interlock", "pc.tmp_speed", "pc.tmp.acc", "pc.tmp.normal", "pc.tmp.break", "pc.tmp.fault", "pc.tmp.warning"].filter((k) => tags.has(k)),
    write: ["pc.tmp.on_btn", "pc.tmp.off_btn", "pc.tmp.reset_btn"].filter((k) => tags.has(k)),
  };
  const tvNode: Spec = {
    title: "Throttle Valve",
    show: ["pc.tv.position", "pc.tv.position_sp", "pc.tv.pressure_sp", "pc.tv.mode_position", "pc.tv.mode_pressure", "pc.tv.full_open", "pc.tv.full_close", "pc.tv.autotune", "pc.tv.ready", "pc.tv.pid_active"].filter((k) => tags.has(k)),
    write: ["pc.tv.open_btn", "pc.tv.close_btn", "pc.tv.stop_btn", "pc.tv.autotune_btn", "pc.tv.reset_btn", "pc.tv.pid_on_btn", "pc.tv.pid_off_btn", "pc.tv.position_sp", "pc.tv.pressure_sp"].filter((k) => tags.has(k)),
  };

  return (
    <svg viewBox={`0 0 ${VB_W} ${VB_H}`} className="h-auto w-full min-w-[720px]" role="img" aria-label="인라인 스퍼터 계통도" data-inline-hmi="" opacity={blind ? 0.55 : 1}>
      <rect x={0} y={0} width={VB_W} height={VB_H} fill="#FBFBFC" />
      {head(10, 140, "LOADER")}{head(155, 290, "LOAD LOCK")}{head(450, 255, "PROCESS CHAMBER")}{head(710, 185, "GAS")}

      {/* 배관(그림 아래) */}
      {pipe(120, 82, 137, 82, ll.ar)}{pipe(163, 82, 205, 82, ll.ar)}{pipe(205, 82, 205, 190, ll.ar)}
      {pipe(280, 94, 280, 190, false)}
      {pipe(503, 94, 503, 190, false)}{pipe(583, 94, 583, 190, false)}{pipe(663, 94, 663, 190, false)}
      {pipe(190, 280, 190, 371, ll.rv)}{pipe(190, 389, 190, 440, ll.rv && ll.rp)}
      {pipe(230, 280, 230, 371, ll.sv)}{pipe(230, 389, 230, 440, ll.sv && ll.rp)}
      {pipe(190, 440, 230, 440, ll.rp && (ll.rv || ll.sv))}{pipe(210, 440, 210, 472, ll.rp)}{pipe(230, 440, 250, 440, false)}
      {pipe(320, 280, 320, 311, ll.svv)}{pipe(320, 329, 320, 348, ll.svv)}
      {pipe(420, 280, 420, 361, ll.vv)}{pipe(420, 379, 420, 398, ll.vv)}
      {pipe(560, 280, 560, 306, pc.mv)}{pipe(560, 324, 560, 356, pc.mv)}{pipe(560, 374, 560, 407, pc.mv && pc.tmp)}
      {pipe(560, 443, 560, 471, pc.tmp && pc.fv)}{pipe(560, 489, 560, 515, pc.fv && pc.rp)}
      {pipe(560, 515, 650, 515, pc.rp && (pc.fv || pc.rv))}{pipe(600, 515, 600, 532, pc.rp)}{pipe(650, 515, 670, 515, false)}
      {pipe(650, 280, 650, 411, pc.rv)}{pipe(650, 429, 650, 515, pc.rv && pc.rp)}
      {pipe(685, 280, 685, 321, pc.vv)}{pipe(685, 339, 685, 358, pc.vv)}
      {pipe(773, 76, 760, 76, pc.ar1)}{pipe(773, 134, 760, 134, pc.ar2)}{pipe(773, 192, 760, 192, pc.o2)}
      {pipe(797, 76, 810, 76, pc.ar1)}{pipe(797, 134, 810, 134, pc.ar2)}{pipe(797, 192, 810, 192, pc.o2)}
      {pipe(760, 76, 760, 235, gasAny)}{pipe(760, 235, 745, 235, gasAny)}{pipe(719, 235, 700, 235, gasAny && pc.gm)}
      {vent(320, 348)}{vent(420, 398)}{vent(685, 358)}

      {/* 체임버(칸) — 안에 트레이 센서·컨베이어 */}
      <rect data-box="" x={20} y={190} width={120} height={90} rx={6} fill="#F5F6F8" stroke={T.off} strokeWidth={1.5} />
      <rect data-box="" x={164} y={190} width={276} height={90} rx={6} fill="#F5F6F8" stroke={T.off} strokeWidth={1.5} />
      <rect data-box="" x={462} y={190} width={238} height={90} rx={6} fill="#F5F6F8" stroke={T.off} strokeWidth={1.5} />
      {sensor("ld.tray1", 40, "1")}{sensor("ld.tray2", 100, "2")}
      {sensor("ll.tray1", 190, "1")}{sensor("ll.tray2", 400, "2")}
      {sensor("pc.tray1", 482, "1")}{sensor("pc.tray2", 532, "2")}{sensor("pc.tray3", 620, "3")}{sensor("pc.tray4", 670, "4")}
      {conveyor("ld", 28, "ld.conv.speed")}{conveyor("ll", 250, "ll.conv.speed")}{conveyor("pc", 540, "pc.scan.speed")}
      {gate("ll.door", 144, "Door/V")}{gate("pc.gate", 444, "Gate/V")}

      {/* L/L 위: Ar-3 MFC·Ar-3/V·L.C PIRANI */}
      {mfc("ll.ar", "Ar-3", 22, 82)}
      {valve("ll.ar_in", 150, 82, "Ar-3/V", { side: "above" })}
      {gauge(240, 50, 80, "L.C PIRANI", vtext("ll.pressure"), { title: "L.C PIRANI", show: ["ll.pressure", "ll.atm"], write: [] }, ["ll.pressure"])}
      {/* P/C 위: PIRANI·BARATRON·CCG */}
      {gauge(466, 50, 74, "PIRANI", vtext("pc.pressure"), { title: "P/C PIRANI", show: ["pc.pressure", "pc.atm"], write: [] }, ["pc.pressure"])}
      {gauge(546, 50, 74, "BARATRON", vtext("pc.baratron"), { title: "BARATRON", show: ["pc.baratron", "pc.baratron_mtorr"], write: [] }, ["pc.baratron"])}
      {gauge(626, 50, 74, "CCG", ccgOn === false ? "OFF" : vtext("pc.ccg"), { ...dev("pc.ccg", "CCG"), show: [...dev("pc.ccg", "CCG").show, "pc.ccg"] }, ["pc.ccg"])}
      {/* L/L 아래: L.R/V·L.S/V·Rotary·라인 PIRANI·L.Soft V/V·L.Vent/V */}
      {valve("ll.rv", 190, 380, "L.R/V", { vertical: true, side: "left" })}
      {valve("ll.sv", 230, 380, "L.S/V", { vertical: true, side: "right" })}
      {pump("ll.rpump", 210, 490, "Rotary")}
      {gauge(250, 418, 80, "L.L PIRANI", vtext("ll.line_pressure"), { title: "L/L 라인 PIRANI", show: ["ll.line_pressure"], write: [] }, ["ll.line_pressure"])}
      {valve("ll.svv", 320, 320, "L.Soft V/V", { vertical: true, side: "right" })}
      {valve("ll.vv", 420, 370, "L.Vent/V", { vertical: true, side: "left" })}
      {/* P/C 아래: T/V·M/V·TMP·F/V·Rotary·R/V·Vent/V·라인 PIRANI */}
      {node(tvNode, "T/V", <>
        <rect className="ring" x={545} y={300} width={30} height={30} rx={7} fill="none" stroke={T.primary} strokeWidth={2} opacity={0} />
        <path data-shape="valve" d="M552,305 L568,325 L552,325 L568,305 Z" fill={typeof tvRaw === "number" && tvRaw > 0 ? T.on : "#FFFFFF"}
          stroke={typeof tvRaw === "number" ? T.on : T.off} strokeWidth={2} strokeDasharray={typeof tvRaw === "number" ? undefined : "4 3"} strokeLinejoin="round" />
        {text(542, 310, `T/V ${vtext("pc.tv.position")}`, { bold: true, anchor: "end" })}
        {text(542, 328, tvMode, { size: SMALL, color: T.muted, anchor: "end" })}
      </>)}
      {valve("pc.mv", 560, 365, "M/V", { vertical: true, side: "left" })}
      {node(tmpNode, "TMP", <>
        <circle className="ring" cx={560} cy={425} r={22} fill="none" stroke={T.primary} strokeWidth={2} opacity={0} />
        <circle data-shape="pump" cx={560} cy={425} r={18} fill={fill("pc.tmp.lamp")} stroke={stroke("pc.tmp.lamp")} strokeWidth={2} strokeDasharray={dash("pc.tmp.lamp")} />
        <path data-shape="pump" d="M550,425 L570,425 M560,415 L560,435" stroke={on("pc.tmp.lamp") ? "#FFFFFF" : T.text} strokeWidth={2} />
        {text(536, 418, `TMP ${vtext("pc.tmp_speed")}`, { bold: true, anchor: "end" })}
        {text(536, 436, tmpLine, { size: SMALL, color: b("pc.tmp.fault") ? T.alarm : T.muted, anchor: "end" })}
      </>)}
      {valve("pc.fv", 560, 480, "F/V", { vertical: true, side: "left" })}
      {pump("pc.rpump", 600, 550, "Rotary")}
      {valve("pc.rv", 650, 420, "R/V", { vertical: true, side: "right" })}
      {valve("pc.vv", 685, 330, "Vent/V", { vertical: true, side: "right" })}
      {gauge(670, 493, 84, "C.L PIRANI", vtext("pc.line_pressure"), { title: "P/C 라인 PIRANI", show: ["pc.line_pressure"], write: [] }, ["pc.line_pressure"])}
      {/* 가스: Ar-1·Ar-2·O2 → C.GM/V → 체임버 */}
      {valve("pc.ar1_in", 785, 76, "Ar-1/V", { side: "above" })}{mfc("pc.ar1", "Ar-1", 810, 76)}
      {valve("pc.ar2_in", 785, 134, "Ar-2/V", { side: "above" })}{mfc("pc.ar2", "Ar-2", 810, 134)}
      {valve("pc.o2_in", 785, 192, "O2/V", { side: "above" })}{mfc("pc.o2", "O2", 810, 192)}
      {valve("pc.gm", 732, 235, "C.GM/V", { side: "below" })}
    </svg>
  );
}

function OtherDevices({ tags, snap, open, dev }: { tags: Map<string, ITag>; snap: Snap; open: Opener; dev: (base: string, title?: string) => Spec }) {
  const list = OTHER_DEVICES.filter((x) => tags.has(`${x}.lamp`) || tags.has(`${x}.on_btn`));
  if (!list.length) return null;
  return (
    <div className={`mt-2 flex flex-wrap items-center gap-1.5 border-t border-[#E3E6EA] pt-2 ${FS.small}`} data-inline-other-devices="">
      <span className="font-semibold text-[#5B6470]">그 밖의 장치</span>
      {list.map((base) => {
        const s = dev(base);
        const v = snap?.[`${base}.lamp`];
        return (
          <button key={base} type="button" onClick={(e) => open(e, s)} data-inline-other={base}
            className="flex h-8 items-center gap-1.5 rounded-[8px] border border-[#D9DDE3] bg-white px-2 hover:bg-[#F5F6F8]">
            <Lamp on={typeof v === "boolean" ? v : null} />{s.title}
          </button>
        );
      })}
    </div>
  );
}

// ───────────── 오른쪽: SCAN·PULSE DC·RF·히터 ─────────────
function RightPanel({ bundle, st, tags, lock, onAsk, open, dev }: {
  bundle: InlineBundle; st: InlineState | null; tags: Map<string, ITag>; lock: Lock; onAsk: (a: Ask) => void; open: Opener; dev: (base: string, title?: string) => Spec;
}) {
  const snap = st?.snapshot;
  const v = (k: string) => {
    const t = tags.get(k);
    return <span className="inline-flex items-center gap-1"><Val text={valueText(t, snap?.[k])} unit={t?.unit} />{t && !t.confirmed && <Pending tags={[t]} />}</span>;
  };
  const btn = (k: string, label: string, danger = false) => {
    const t = tags.get(k);
    if (!t) return null;
    const a = buttonAsk(bundle, t, snap);
    return <Btn key={k} size="sm" kind={danger ? "danger" : "neutral"} lock={lock("BUTTON", a.key)} title={t.confirmed ? undefined : pendingNote(t)} onClick={() => onAsk(a)}>{label}</Btn>;
  };
  const lamp = (k: string, n: string) => {
    const x = snap?.[k];
    return <span key={k} className={`inline-flex items-center gap-1 ${FS.small}`}><Lamp on={typeof x === "boolean" ? x : null} alarm={/fault|arc/.test(k)} />{n}</span>;
  };
  const modeKey = (["pc.dc.mode_p", "pc.dc.mode_v", "pc.dc.mode_i"] as const).find((k) => snap?.[k] === true);
  const mu = modeKey ? bundle.dcModeUnits?.[modeKey] : undefined;
  const dcSp = snap?.["pc.dc.sp"];
  const heaters: [string, string, string, string][] = [["ll.heater.pv", "ll.heater.sp", "L/L HEATER", "ll.heater1"],
    ...[1, 2, 3, 4, 5, 6].map((i) => [`pc.heater${i}.pv`, `pc.heater${i}.sp`, `P/C HEATER ${i}`, `pc.heater${i}`] as [string, string, string, string])];
  const scanIl = snap?.["pc.scan.interlock"];
  // 버튼(Btn)은 누른 자리를 넘기지 않으므로 누르기 직전 포인터 자리를 기억해 작은 창을 그 자리에 연다
  const pt = useRef({ clientX: 0, clientY: 0 });
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 2xl:grid-cols-1" data-inline-hmi-right=""
      onPointerDownCapture={(e) => { pt.current = { clientX: e.clientX, clientY: e.clientY }; }}>
      <Card tight title="SCAN">
        <div data-inline-hmi-scan="">
          <KV k="횟수">{v("pc.scan.count")} <span className="text-[#8A929D]">/ {valueText(tags.get("pc.scan.set"), snap?.["pc.scan.set"]) || "—"}</span></KV>
          <KV k="경과"><Val text={hmsText(snap, "pc.scan.elapsed")} /></KV>
          <KV k="진행">{lamp("pc.scan.active", snap?.["pc.scan.active"] === true ? "RUN" : "정지")}</KV>
          {scanIl === false && <p className={`${FS.small} text-[#B54708]`}>SCAN 인터록 꺼짐 — 눌러도 PLC 가 받아들이지 않을 수 있음</p>}
          <div className="mt-1 flex flex-wrap gap-1">{btn("pc.scan.start_btn", "SCAN 시작")}{btn("pc.scan.stop_btn", "SCAN 정지", true)}</div>
        </div>
      </Card>
      <Card tight title="PULSE DC">
        <div data-inline-hmi-dc="">
          <div className="flex flex-wrap gap-2">{lamp("pc.dc.lamp", "ON")}{lamp("pc.dc.status", "STATUS")}{lamp("pc.dc.arc", "ARC")}{lamp("pc.dc.fault", "FAULT")}</div>
          <div className="flex flex-wrap gap-2">{lamp("pc.dc.mode_p", "POWER")}{lamp("pc.dc.mode_v", "VOLTAGE")}{lamp("pc.dc.mode_i", "CURRENT")}</div>
          <KV k="Power">{v("pc.dc.power")}</KV>
          <KV k="Voltage">{v("pc.dc.voltage")}</KV>
          <KV k="Current">{v("pc.dc.current")}</KV>
          <KV k="설정">{typeof dcSp === "number" && mu ? <Val text={valueText(undefined, Math.round(dcSp * mu.scale * 10) / 10)} unit={mu.unit} />
            : <span title="입력 모드를 모르면 단위를 정할 수 없음"><Val text={valueText(undefined, dcSp)} /></span>}</KV>
          <div className="mt-1 flex flex-wrap gap-1">
            {btn("pc.dc.on_btn", "ON")}{btn("pc.dc.off_btn", "OFF", true)}
            <Btn size="sm" onClick={() => open(pt.current, { title: "Pulse DC 모드·설정", show: ["pc.dc.mode_p", "pc.dc.mode_v", "pc.dc.mode_i", "pc.dc.interlock"].filter((k) => tags.has(k)),
              write: ["pc.dc.mode_p_btn", "pc.dc.mode_v_btn", "pc.dc.mode_i_btn", "pc.dc.sp"].filter((k) => tags.has(k)) })}>모드·설정</Btn>
          </div>
        </div>
      </Card>
      <Card tight title="RF (L/L)">
        <div data-inline-hmi-rf="">
          <KV k="Forward">{v("ll.rf.forward")}</KV>
          <KV k="Reflect">{v("ll.rf.reflect")}</KV>
          <KV k="설정">{v("ll.rf.sp")}</KV>
          <KV k="경과 / 설정 시간"><Val text={`${hmsText(snap, "ll.rf.elapsed")} / ${hmsText(snap, "ll.rf.time")}`} /></KV>
          <div className="mt-1 flex flex-wrap gap-1">
            {btn("ll.rf.on_btn", "ON")}{btn("ll.rf.off_btn", "OFF", true)}
            <Btn size="sm" onClick={() => open(pt.current, { title: "RF 설정", show: ["ll.rf.lamp", "ll.rf.interlock"].filter((k) => tags.has(k)),
              write: ["ll.rf.sp", "ll.rf.time_h", "ll.rf.time_m", "ll.rf.time_s"].filter((k) => tags.has(k)) })}>설정</Btn>
          </div>
        </div>
      </Card>
      <Card tight title="HEATER">
        <div data-inline-hmi-heater="">
          {heaters.map(([pv, sp, n, base]) => {
            const x = snap?.[`${base}.lamp`];
            const d = dev(base, n);
            return (
              <button key={pv} type="button" className={`flex w-full items-center gap-1.5 rounded-[6px] px-1 py-0.5 text-left ${FS.small} hover:bg-[#F5F6F8]`}
                onClick={(e) => open(e, { ...d, show: [...d.show, pv, sp].filter((k) => tags.has(k)), write: [...d.write, sp].filter((k) => tags.has(k)) })}>
                <Lamp on={typeof x === "boolean" ? x : null} />
                <span className="min-w-0 flex-1 truncate">{n}</span>
                {v(pv)}<span className="text-[#8A929D]">/ {valueText(tags.get(sp), snap?.[sp]) || "—"}</span>
              </button>
            );
          })}
        </div>
      </Card>
    </div>
  );
}

// ───────────── 아래: 동작 기록·알람 ─────────────
function OpLog({ feed }: { feed: FeedItem[] }) {
  const rows = feed.filter((e) => e.type === "event" && (e.data as { context?: { kind?: string } | null })?.context?.kind === "oplog").slice(-40).reverse();
  return (
    <Card tight title="동작 기록(PLC)">
      <ul className={`max-h-48 space-y-0.5 overflow-y-auto ${FS.small}`} data-inline-hmi-oplog="">
        {rows.length ? rows.map((e) => (
          <li key={e.id} className="flex gap-2 border-b border-[#EEF0F3] py-0.5">
            <span className="shrink-0 tabular-nums text-[#5B6470]">{new Date(e.ts).toLocaleTimeString("ko-KR", { hour12: false })}</span>
            <span className="min-w-0 flex-1 truncate">{String((e.data as { message?: string }).message ?? "")}</span>
          </li>
        )) : <li className="text-[#8A929D]">아직 받은 동작 기록이 없습니다(화면을 연 뒤의 것만).</li>}
      </ul>
    </Card>
  );
}

function AlarmList({ st }: { st: InlineState | null }) {
  const now = alarmLines(st);
  const recent = recentAlarmLines(st);
  return (
    <Card tight title="알람">
      <div className={`max-h-48 space-y-1 overflow-y-auto ${FS.small}`} data-inline-hmi-alarms="">
        <p className="font-semibold text-[#5B6470]">지금 알람(PLC 알람 비트)</p>
        {now.length ? now.map((a) => <p key={a.key} className="rounded-[6px] bg-[#FEE4E2] px-2 py-0.5 font-semibold text-[#B42318]">{a.text}</p>)
          : <p className="text-[#8A929D]">{st?.blind ? "값 없음" : "없음"}</p>}
        <p className="pt-1 font-semibold text-[#5B6470]">최근 알람(PLC 알람 기록)</p>
        {recent.length ? recent.map((a) => (
          <p key={a.key} className={`flex gap-2 ${a.acked ? "text-[#5B6470]" : "font-semibold text-[#B42318]"}`} data-inline-recent-alarm={a.acked ? "acked" : "new"}>
            <span className="shrink-0 tabular-nums">{new Date(a.at * 1000).toLocaleTimeString("ko-KR", { hour12: false })}</span>
            <span className="min-w-0 flex-1">[{a.no}] {a.text}</span>
            <span className="shrink-0">{a.acked ? `확인${a.by ? ` · ${a.by}` : ""}` : "확인 전"}</span>
          </p>
        )) : <p className="text-[#8A929D]">없음</p>}
      </div>
    </Card>
  );
}

// ───────────── 장치 작은 창 ─────────────
function DevicePopup({ pop, bundle, tags, snap, lock, onAsk, onClose }: {
  pop: Pop; bundle: InlineBundle; tags: Map<string, ITag>; snap: Snap; lock: Lock; onAsk: (a: Ask) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: pop.x + 12, top: pop.y + 12 });
  useEffect(() => {
    const el = ref.current;
    if (el) {
      const w = el.offsetWidth, h = el.offsetHeight;
      setPos({ left: Math.max(8, Math.min(pop.x + 12, window.innerWidth - w - 8)), top: Math.max(8, Math.min(pop.y + 12, window.innerHeight - h - 8)) });
    }
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [pop, onClose]);
  const shown = pop.show.map((k) => tags.get(k)).filter((t): t is ITag => !!t);
  const buttons = pop.write.map((k) => tags.get(k)).filter((t): t is ITag => !!t && t.kind === "button" && !/\.mode_[pvi]_btn$/.test(t.key));
  const sets = pop.write.map((k) => tags.get(k)).filter((t): t is ITag => !!t && (t.kind === "setpoint" || t.kind === "config") && t.type === "word");
  const dcMode = pop.write.some((k) => /\.mode_[pvi]_btn$/.test(k));
  return (
    <div ref={ref} role="dialog" aria-label={pop.title} data-hmi-panel={pop.title}
      className="fixed z-50 w-[340px] max-w-[calc(100vw-16px)] rounded-[12px] border border-[#D9DDE3] bg-white p-3 shadow-lg" style={{ left: pos.left, top: pos.top }}>
      <div className="mb-1 flex items-center gap-2">
        <b className={`${FS.card} min-w-0 flex-1 truncate`}>{pop.title}</b>
        <button type="button" onClick={onClose} aria-label="닫기" className="rounded-[6px] p-1 text-[#5B6470] hover:bg-[#F5F6F8]"><X size={16} /></button>
      </div>
      <div className="space-y-0.5">
        {shown.map((t) => {
          const v = snap?.[t.key];
          const isIl = /\.interlock$/.test(t.key);
          return (
            <KV key={t.key} k={<span className="inline-flex items-center gap-1">{isIl ? "래더 인터록" : t.label}<Pending tags={t.confirmed ? [] : [t]} /></span>}>
              {t.type === "bit"
                ? (isIl ? (v === true ? <span className="text-[#5B6470]">OK</span> : v === false ? <span className="font-semibold text-[#B54708]">꺼짐 — 눌러도 PLC 가 받아들이지 않음</span> : "—")
                  : <StateBox on={typeof v === "boolean" ? v : null} label={v === true ? "ON" : v === false ? "OFF" : "—"} />)
                : <Val text={valueText(t, v)} unit={t.unit} />}
            </KV>
          );
        })}
      </div>
      {(buttons.length > 0 || dcMode) && (
        <div className="mt-2 flex flex-wrap gap-1.5 border-t border-[#E3E6EA] pt-2">
          {buttons.map((t) => {
            const a = buttonAsk(bundle, t, snap);
            return (
              <Btn key={t.key} size="sm" kind={/(off|close|stop)_btn$/.test(t.key) ? "danger" : "neutral"} lock={lock("BUTTON", a.key)} title={t.confirmed ? t.note : pendingNote(t)}
                onClick={() => onAsk(a)}>
                {t.label}{!t.confirmed && <span className="text-[#B54708]">?</span>}
              </Btn>
            );
          })}
          {dcMode && (["power", "voltage", "current"] as const).map((m) => (
            <Btn key={m} size="sm" lock={lock("DC_MODE", "DC_MODE")}
              onClick={() => onAsk({ kind: "DC_MODE", label: "Pulse DC 입력 모드", detail: `→ ${m.toUpperCase()}`, args: { mode: m }, key: "DC_MODE" })}>{m.toUpperCase()}</Btn>
          ))}
        </div>
      )}
      {sets.length > 0 && <div className="mt-2 border-t border-[#E3E6EA] pt-1">{sets.map((t) => <SetpointRow key={t.key} t={t} snap={snap} lock={lock} onAsk={onAsk} />)}</div>}
    </div>
  );
}
