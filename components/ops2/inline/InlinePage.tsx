"use client";

// 인라인 스퍼터(In-Line Sputter, SNTEK 12-SN-045) 장비 화면 — 메뉴 "In-Line Sputter"(equipInline). 챔버12 화면(Ch12Page)의 틀을 그대로 쓴다:
//   제목·장비 고르기(INLINE·INLINE-SIM) → 상태 띠 → 읽기 전용·끊김 띠 → 탭 상태 · 운전 · HMI · 레시피 · 기록 · 설정(노트북은 상태 · 운전 · HMI · 기록).
// 데이터: 챔버K useChk2(hello·schema(묶음)·stream·commands·runs — /api/ops2/[equipment]/v1/* 와 노트북 /api/v1/*), 추세 열만 인라인 열.
// 무엇을 그릴지는 장비 묶음(태그 표·PLC 버튼·명령·구역·사유·레시피·HMI 배치)이 정한다 — 웹 코드에 PLC 주소가 없다.
// 잠금(model.lockReason): 로그인 → 권한 → 쓰기 잠금(state.plc.writeLock — '읽기 전용 — 조작은 기존 프로그램에서', ABORT·버저 정지 포함)
//   → 장비 끊김 → 웹이 장비와 끊김 → PLC 값 오래됨 → 결과 기다리는 중. 끊김·PLC 값 오래됨이면 값을 비운다(blindState — 마지막 값을 지금 값처럼 보이지 않게).
// 명령 결과: 장비가 돌려준 결과(accepted·rejected)만 성공·거부로 — 거부 사유 이름은 묶음 reasons. 10 s 안에 안 오면 '결과를 기다리는 중'.
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { AlertTriangle, Cloud, CloudOff, Code2, Laptop, Lock, LogIn, WifiOff } from "lucide-react";
import Chk2Config from "../chk/Chk2Config";
import Chk2Trend, { type TrendDef } from "../chk/Chk2Trend";
import { CommandLog, EventFeed } from "../chk/Chk2Logs";
import { FS, Card, Chip, ConfirmDialog, InfoBand, Issue, Notices, SimpleConfirm, Tabs, TipLayer, type Ask, type Notice } from "../chk/kit";
import { Float } from "../chk/Float";
import { ConnLabel } from "../chk/Chk2Status";
import { plcFresh } from "../chk/logic";
import { Chk2ModeContext, useDetailPref } from "../chk/mode";
import { type StateData } from "../chk/types";
import { useChk2, type Chk2Mode } from "../chk/useChk2";
import { useRecipes } from "../chk/useRecipes";
import { blindState, connOf, connParts } from "@/lib/ops2/chk/conn";
import { deviceChoiceOf } from "@/lib/ops2/display";
import { fmtKst } from "@/lib/ops2/time";
import { INLINE_NAME } from "@/lib/ops2/inline/ids";
import InlineHmi from "./InlineHmi";
import InlineRuns, { type InlineRunRow } from "./InlineRuns";
import InlineRecipes from "./InlineRecipes";
import { InlineOperate, InlineStatus } from "./InlineStatus";
import { READ_ONLY_TEXT, alarmLines, asInline, lockReason, reasonText, writeLockOf, zoneLabel, type InlineState } from "./model";

const STORE_KEY = "vanam-process:inline-device";
const LATE_MS = 3_000;
const LOST_MS = 10_000;
const SKEW_WARN_MS = 3_000;
const OK_NOTICE_MS = 6_000;
const PLC_STALE_SEC = 5;               // PLC 읽기 나이 기준(장비 plc.q 가 ok 가 아니거나 나이가 이보다 크면 오래됨)
const LOCK_PREFIX = "잠김: ";

const SEND_ERROR: Record<string, string> = {
  device_offline: "장비 연결 끊김", forbidden: "권한 없음", no_schema: "장비 정보를 받는 중", unknown_kind: "웹에서 낼 수 없는 명령",
  bad_args: "인자 오류", config_path: "설정 변경은 설정 화면에서", unknown_device: "등록되지 않았거나 꺼진 장비", network: "웹 서버에 닿지 않음",
};

/** 추세 열 — 압력·가스·파워·히터(값·설정) */
export const TREND_COLS_INLINE = [
  "pc.baratron_mtorr", "pc.tv.pressure_sp", "pc.ar1.pv", "pc.ar1.sp", "pc.ar2.pv", "pc.ar2.sp", "pc.o2.pv", "pc.o2.sp", "ll.ar.pv", "ll.ar.sp",
  "pc.dc.power", "pc.dc.sp_w", "ll.rf.forward", "ll.rf.sp", "pc.heater1.pv", "pc.heater1.sp", "ll.heater.pv", "ll.heater.sp",
] as const;
const TREND_DEFS: TrendDef[] = [
  { title: "P/C 압력(Baratron)", unit: "mTorr", lines: [["pc.baratron_mtorr", "Baratron", "pc.tv.pressure_sp"]] },
  { title: "가스", unit: "sccm", lines: [["pc.ar1.pv", "Ar-1", "pc.ar1.sp"], ["pc.ar2.pv", "Ar-2", "pc.ar2.sp"], ["pc.o2.pv", "O2", "pc.o2.sp"], ["ll.ar.pv", "L.Ar", "ll.ar.sp"]] },
  // Pulse DC 목표는 입력 모드 POWER 일 때만(장비 state 파생 값 pc.dc.sp_w — VOLTAGE·CURRENT 모드 설정은 V·A 라 W 그래프에 그리지 않는다)
  { title: "파워", unit: "W", lines: [["pc.dc.power", "Pulse DC", "pc.dc.sp_w"], ["ll.rf.forward", "RF(L/L)", "ll.rf.sp"]] },
  { title: "히터", unit: "°C", lines: [["pc.heater1.pv", "P/C HEATER 1", "pc.heater1.sp"], ["ll.heater.pv", "L/L HEATER", "ll.heater.sp"]] },
];

export type TabKey = "status" | "run" | "hmi" | "recipe" | "log" | "config";
export const WEB_TABS: { key: TabKey; label: string; title: string }[] = [
  { key: "status", label: "상태", title: "구역·펌프·밸브·가스·파워·히터·인터록·알람" },
  { key: "run", label: "운전", title: "ABORT·버저 정지·시퀀스·장치 버튼·설정값" },
  { key: "hmi", label: "HMI", title: "장비 계통도(예전 Over-View 배치)와 버튼" },
  { key: "recipe", label: "레시피", title: "레시피(25 항목 × 10 단계) 목록·편집·PLC 쓰기·.rcp" },
  { key: "log", label: "기록", title: "로그·조작 기록·공정 이력·추세" },
  { key: "config", label: "설정", title: "장비 설정 보기와 적용" },
];
export const LOCAL_TABS = WEB_TABS.filter((t) => t.key === "status" || t.key === "run" || t.key === "hmi" || t.key === "log");

type DeviceRow = { equipment: string; label: string | null; runMode: string | null };

export default function InlinePage() {
  const [devices, setDevices] = useState<DeviceRow[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [switchTo, setSwitchTo] = useState<string | null>(null);
  const dirtyRef = useRef(false);

  useEffect(() => {
    void (async () => {
      const r = await fetch("/api/ops2/devices", { cache: "no-store" }).catch(() => null);
      const all: DeviceRow[] = r?.ok ? (await r.json()).devices ?? [] : [];
      let saved: string | null = null;
      try { saved = window.localStorage.getItem(STORE_KEY); } catch { /* 저장소 없음 */ }
      const c = deviceChoiceOf("inline", all, saved);          // 인라인 장비만(INLINE·INLINE-SIM)
      setDevices(c.list);
      setPicked(c.picked);
    })();
  }, []);

  const pick = (e: string) => {
    if (dirtyRef.current) return setSwitchTo(e);
    setPicked(e);
    try { window.localStorage.setItem(STORE_KEY, e); } catch { /* 저장 실패는 무시 */ }
  };

  return (
    <div className="min-h-full space-y-3 bg-[#EEF0F3] p-3 text-[#1B1F24] sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className={`${FS.title} font-bold text-[#1B1F24]`}>{INLINE_NAME}</h2>
        {devices && devices.length > 1 && (
          <select value={picked ?? ""} onChange={(e) => pick(e.target.value)} aria-label="장비 고르기"
            className={`h-10 rounded-[10px] border border-[#D9DDE3] bg-white px-2 ${FS.body} font-semibold text-[#1B1F24]`}>
            {devices.map((d) => (
              <option key={d.equipment} value={d.equipment}>{d.equipment}{d.label ? ` · ${d.label}` : ""}{d.runMode ? ` (${d.runMode})` : ""}</option>
            ))}
          </select>
        )}
      </div>
      {devices && !devices.length && (
        <Card><p className={`${FS.body} text-[#5B6470]`}>사용 중인 {INLINE_NAME} 장비가 없습니다. 장비 관리에서 장비(INLINE)를 등록하거나 사용을 켜세요.</p></Card>
      )}
      {devices === null && <Card><p className={`${FS.body} text-[#5B6470]`}>장비 목록을 읽는 중…</p></Card>}
      {picked && <InlineDevice key={picked} equipment={picked} dirtyRef={dirtyRef} />}
      {switchTo && <Float>
        <SimpleConfirm title="저장하지 않음" ok="버리고 바꾸기" danger text="레시피에 저장하지 않은 변경이 있습니다. 버리고 장비를 바꿀까요?"
          onCancel={() => setSwitchTo(null)} onOk={() => { dirtyRef.current = false; setSwitchTo(null); pick(switchTo); }} />
      </Float>}
    </div>
  );
}

function readTab(allowed: TabKey[]): TabKey | null {
  try {
    const t = new URLSearchParams(window.location.search).get("tab") as TabKey | null;
    return t && allowed.includes(t) ? t : null;
  } catch { return null; }
}
function writeTab(t: TabKey) {
  try {
    const u = new URL(window.location.href);
    u.searchParams.set("tab", t);
    window.history.replaceState(window.history.state, "", u.toString());
  } catch { /* 주소를 못 바꿔도 화면은 동작 */ }
}

export function InlineDevice({ equipment, dirtyRef, mode: screen = "web" }: {
  equipment: string; dirtyRef: MutableRefObject<boolean>; mode?: Chk2Mode;
}) {
  const local = screen === "local";
  const d = useChk2(equipment, screen, TREND_COLS_INLINE);
  const recipes = useRecipes(equipment, !local);
  const bundle = asInline(d.bundle);
  const [now, setNow] = useState(() => Date.now());
  const [ask, setAsk] = useState<Ask | null>(null);
  const [inflight, setInflight] = useState<Record<string, number>>({});
  const [notices, setNotices] = useState<Notice[]>([]);
  const [detail, setDetail] = useDetailPref();
  const tabs = local ? LOCAL_TABS : WEB_TABS;
  const [tab, setTabState] = useState<TabKey>("status");
  const [tabTo, setTabTo] = useState<TabKey | null>(null);
  const [logTab, setLogTab] = useState<"events" | "commands" | "runs" | "trend">("events");

  useEffect(() => {
    const t = setTimeout(() => { const x = readTab(tabs.map((y) => y.key)); if (x) setTabState(x); }, 0);
    return () => clearTimeout(t);
  }, [tabs]);
  const goTab = (t: TabKey, force = false) => {
    if (t === tab) return;
    if (!force && tab === "recipe" && dirtyRef.current) return setTabTo(t);
    setTabState(t);
    writeTab(t);
  };
  useEffect(() => {
    if (!local) return;
    const prev = document.body.style.background;
    document.body.style.background = "#EEF0F3";
    return () => { document.body.style.background = prev; };
  }, [local]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!notices.some((n) => n.tone === "ok")) return;
    const t = setTimeout(() => setNotices((l) => l.filter((n) => n.tone !== "ok" || Date.now() - n.at < OK_NOTICE_MS)), OK_NOTICE_MS + 200);
    return () => clearTimeout(t);
  }, [notices]);

  const web = d.hello?.web;
  const perms = local ? (d.hello ? { canOperate: true, isAdmin: false, kinds: d.hello.commandKinds ?? [] } : undefined) : web?.perms;
  const raw = (d.state?.data ?? null) as InlineState | null;
  const skew = web?.clockSkewMs ?? 0;
  const age = d.state ? now + d.offsetMs - (Date.parse(d.state.ts) - skew) : null;
  const connected = age !== null && age <= LOST_MS && (!local || d.streamUp);
  const plcLink = raw?.links?.plc;
  const plcOk = connected && plcFresh(plcLink, PLC_STALE_SEC);
  // 끊김·PLC 값 오래됨이면 값을 비운 state(마지막 값을 지금 값처럼 그리지 않는다). 쓰기 잠금·구역·설정 버전은 남는다
  const st = useMemo(() => (connected && plcOk ? raw : blindState(raw)), [connected, plcOk, raw]);
  const writeLock = writeLockOf(raw, d.hello?.writesAllowed, bundle);
  const webOnline = !!web?.online;
  const lock = (kind: string, key: string = kind) => lockReason({
    authLost: d.authLost, perms, writeLock, connected, webOnline, local, plcOk, inflight: (k) => !!inflight[k],
  }, kind, key);
  const cancel = useCallback(() => setAsk(null), [setAsk]);
  const notify = useCallback((n: Omit<Notice, "id" | "at">) =>
    setNotices((l) => [{ ...n, id: `${Date.now()}-${Math.random()}`, at: Date.now() }, ...l].slice(0, 4)), [setNotices]);
  // 눌렀는데 1.5 s 안에 기대한 상태가 안 보임(장비 사건 command/no_effect — CMD_NO_EFFECT) → 주의 알림(초록 '받음'과 따로, 1분 동안·닫으면 사라짐)
  const [fxClosed, setFxClosed] = useState<Set<string>>(() => new Set());
  const fxNotices: Notice[] = useMemo(() => d.feed.filter((e) => {
    const data = e.data as { code?: string };
    return e.type === "event" && data?.code === "CMD_NO_EFFECT" && !fxClosed.has(e.id) && now + d.offsetMs - Date.parse(e.ts) < 60_000;
  }).slice(-2).map((e) => ({ id: `fx:${e.id}`, at: Date.parse(e.ts), tone: "warn" as const, title: "명령 뒤 상태 변화 없음",
    text: String((e.data as { message?: string }).message ?? "") })), [d.feed, fxClosed, now, d.offsetMs]);


  /** 명령 보내기 — 결과(장비가 돌려준 accepted·rejected)를 알림으로(확인창 '실행' 뒤) */
  const sendCmd = async (kind: string, args: Record<string, unknown>, what: string, key: string = kind) => {
    setInflight((m) => ({ ...m, [key]: (m[key] ?? 0) + 1 }));
    const r = await d.send(kind, args, what.slice(0, 200));
    setInflight((m) => { const next = { ...m }; if ((next[key] = (next[key] ?? 1) - 1) <= 0) delete next[key]; return next; });
    const b = r.body;
    if (!r.ok) notify({ tone: "bad", title: `${what}: 보낼 수 없었음`, text: [SEND_ERROR[b.error ?? ""] ?? "", detail ? [b.error, `HTTP ${r.status}`, b.detail].filter(Boolean).join(" · ") : ""].filter(Boolean).join(" · ") });
    else if (b.status === "accepted") notify({ tone: "ok", title: `${what}: 장비가 받음` });
    else if (b.status === "rejected") notify({ tone: "bad", title: `${what}: 거부`, text: `${reasonText(bundle, b.reasonCode)}${b.detail ? ` · ${b.detail}` : ""}` });
    else if (b.status === "expired") notify({ tone: "warn", title: `${what}: 만료`, text: reasonText(bundle, b.reasonCode) });
    else notify({ tone: "warn", title: `${what}: 결과를 기다리는 중`, text: `10 s 안에 결과가 오지 않았습니다. ${local ? "웹 화면 " : ""}기록 탭의 조작 기록에서 확인하세요.` });
    return r.ok && b.status === "accepted";
  };

  const run = async () => {
    if (!ask) return;
    const a = ask;
    setAsk(null);
    await sendCmd(a.kind, a.args ?? {}, `${a.label}${a.detail ? ` ${a.detail}` : ""}`, a.key ?? a.kind);
  };

  if (!d.hello) {
    return (
      <Chk2ModeContext.Provider value={{ local, hmiKinds: [], detail, lockPrefix: LOCK_PREFIX, chkColors: true, lineIcons: true }}>
        {d.authLost ? <Issue level="alarm"><LogIn size={14} className="mr-1 inline" />로그인이 끊겼습니다. 새로고침하세요. 조작이 잠겼습니다.</Issue>
          : d.error ? <Issue level="alarm">{d.error}</Issue>
          : <section className={`animate-pulse rounded-[12px] border border-[#D9DDE3] bg-white p-6 text-center ${FS.body} text-[#5B6470]`}>장비 정보를 읽는 중…</section>}
      </Chk2ModeContext.Provider>
    );
  }

  const h = d.hello;
  const neverConnected = !h.instance && !h.webSchemaHash && !h.web?.hasSchema && !h.web?.lastSeenAt && !d.bundle && !d.state;
  const up = raw?.uplink;
  const cs = connOf(age, now, LATE_MS, LOST_MS, local && !d.streamUp);
  const runMode = h.runMode;
  const modeChip = runMode === "bench" ? "bench" : runMode === "sim" ? "sim" : runMode ? "운영" : null;
  const shownTabs = neverConnected ? tabs.filter((t) => t.key === "recipe" || t.key === "log") : tabs;
  const curTab = shownTabs.some((t) => t.key === tab) ? tab : shownTabs[0].key;
  const zones = (bundle?.chambers ?? []).map((c) => c.key);
  const busyZones = zones.filter((z) => (raw?.chambers?.[z]?.procState ?? "IDLE") !== "IDLE");
  const detailBtn = (
    <button onClick={() => setDetail(!detail)} aria-pressed={detail} title="개발·점검용 정보를 함께 표시합니다."
      className={`flex h-8 items-center gap-1 rounded-[8px] px-2.5 ${FS.small} font-semibold ${
        detail ? "bg-[#3A424D] text-white" : "border border-[#D9DDE3] bg-white text-[#5B6470] hover:bg-[#F5F6F8]"}`}>
      <Code2 size={12} /> 상세 보기 {detail ? "켜짐" : "꺼짐"}
    </button>
  );

  return (
    <Chk2ModeContext.Provider value={{ local, hmiKinds: perms?.kinds ?? [], detail, lockPrefix: LOCK_PREFIX, chkColors: true, lineIcons: true }}>
      {local && (
        <div className={`flex flex-wrap items-center gap-2 rounded-[12px] bg-[#3A424D] px-4 py-2 ${FS.body} text-white`}>
          <Laptop size={15} /> <b>노트북 화면</b>
          <span className={`ml-auto flex items-center gap-1 rounded-[8px] px-2 py-0.5 ${FS.small} ${
            !up?.enabled ? "bg-white/10 text-white/80" : up.connected ? "bg-white/15" : "bg-[#B54708] text-white"}`}
            title={up?.enabled ? `마지막 성공 ${up.lastOkAt ? fmtKst(up.lastOkAt) : "-"}` : undefined}>
            {up?.enabled && up.connected ? <Cloud size={12} /> : <CloudOff size={12} />}
            {!up?.enabled ? "웹 연결 사용하지 않음" : up.connected ? "웹 연결됨" : `웹 끊김${(up.queued ?? 0) > 0 ? ` · 미전송 ${up.queued}건` : ""}`}
          </span>
        </div>
      )}
      {neverConnected ? (
        <section className="rounded-[12px] border border-dashed border-[#C9CED6] bg-white p-6 text-center">
          <p className={`${FS.card} font-bold text-[#1B1F24]`}>장비 프로그램 연결 대기</p>
          <p className={`mt-1 ${FS.body} text-[#5B6470]`}>장비 노트북에서 프로그램을 실행하면 화면이 채워집니다.</p>
        </section>
      ) : (
        <section className="flex flex-wrap items-center gap-2 rounded-[12px] border border-[#D9DDE3] bg-white px-4 py-3" data-inline-band="">
          <b className={`${FS.card} text-[#1B1F24]`}>{h.equipment ?? equipment}</b>
          {web?.label && <span className={`${FS.small} text-[#5B6470]`}>{web.label}</span>}
          <Chip tone={cs.tone === "neutral" ? "neutral" : cs.tone === "warn" ? "warn" : "alarm"}><ConnLabel parts={connParts(cs)} /></Chip>
          {connected && <Chip tone={plcOk ? "neutral" : "warn"}>{plcOk ? "PLC 정상" : "PLC 값 오래됨"}</Chip>}
          {modeChip && <Chip tone={modeChip === "운영" ? "dark" : "neutral"}>{modeChip}</Chip>}
          {writeLock && <Chip tone="warn" icon={<Lock size={12} />}>읽기 전용</Chip>}
          {connected && plcOk && (busyZones.length
            ? busyZones.map((z) => <Chip key={z} tone="dark">{zoneLabel(bundle, z)} {raw?.chambers?.[z]?.procState}</Chip>)
            : <Chip>대기</Chip>)}
          {alarmLines(st).length > 0 && <Chip tone="alarm">알람 {alarmLines(st).length}개</Chip>}
          {zones.filter((z) => raw?.chambers?.[z]?.alarmStall).map((z) => (
            <Chip key={`stall-${z}`} tone="alarm" title={raw?.chambers?.[z]?.alarmStall?.text}>{zoneLabel(bundle, z)} 알람 뒤 {raw?.chambers?.[z]?.alarmStall?.stalled ? "멈춤" : "진행 중"}</Chip>
          ))}
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {detail && h.version && <span className={`font-mono ${FS.small} text-[#5B6470]`}>{h.version}{h.instance ? ` · 실행 ${h.instance.slice(0, 8)}` : ""}</span>}
            {!d.streamUp && !local && <span className={`flex items-center gap-1 ${FS.small} text-[#5B6470]`}><WifiOff size={12} /> {d.streamEver ? "다시 연결 중…" : "연결 중…"}</span>}
            {Math.abs(skew) > SKEW_WARN_MS && <span className={`${FS.small} font-semibold text-[#B54708]`}>장비 시계 차 {(skew / 1000).toFixed(1)} s</span>}
          </span>
        </section>
      )}
      {writeLock && !neverConnected && (
        <div className={`flex items-start gap-2 rounded-[12px] border border-[#F5D9A8] bg-[#FFFAEB] px-4 py-2.5 ${FS.body} text-[#B54708]`} data-inline-readonly="">
          <Lock size={15} className="mt-0.5 shrink-0" />
          <span className="min-w-0"><b>{READ_ONLY_TEXT}</b> · {writeLock.reason}. 값은 장비에서 읽고, 장비로 보내는 모든 버튼(ABORT·버저 정지 포함)이 잠겨 있습니다.</span>
        </div>
      )}
      {local && !d.streamUp && d.streamEver && <Issue level="alarm"><b>노트북 프로그램 연결 끊김</b>. 다시 붙는 중이라 조작이 잠겼고, 값은 비웠습니다.</Issue>}
      {d.authLost && <Issue level="alarm">로그인이 끊겼습니다. 새로고침하세요. 조작이 잠겼습니다.</Issue>}
      {d.error && !(local && !d.streamUp && d.streamEver) && <Issue level="alarm">{d.error}</Issue>}
      {web && !web.hasSchema && !neverConnected && <Issue level="warn">장비 정보를 받는 중입니다. 장비가 연결되면 받아 옵니다.</Issue>}
      {perms && !perms.canOperate && !local && !neverConnected && <InfoBand>조회만 가능합니다. 장비 담당자·관리자만 조작할 수 있습니다.</InfoBand>}
      {d.state && !connected && (!local || d.streamUp) && (
        <Issue level="alarm"><AlertTriangle size={13} className="mr-1 inline" /><b>장비 끊김{cs.since ? ` · ${cs.since}부터` : ""}</b>. 값은 비웠고 조작이 잠겼습니다.</Issue>
      )}
      {connected && !plcOk && (
        <Issue level="warn"><b>PLC 값 오래됨</b>({plcLink?.q ?? "-"}{typeof plcLink?.age === "number" ? ` · ${plcLink.age.toFixed(1)} s` : ""}). 값은 비웠고 조작이 잠겼습니다.</Issue>
      )}
      <Float>
        <Notices list={[...fxNotices, ...notices].slice(0, 4)} onClose={(id) => (id.startsWith("fx:")
          ? setFxClosed((c) => new Set(c).add(id.slice(3))) : setNotices((l) => l.filter((n) => n.id !== id)))} />
      </Float>

      <Tabs tabs={shownTabs} value={curTab} onChange={(t) => goTab(t)} right={detailBtn} wrap />

      {curTab === "status" && <InlineStatus bundle={bundle} st={st} />}
      {curTab === "run" && <InlineOperate bundle={bundle} st={st} lock={lock} onAsk={setAsk} />}
      {curTab === "hmi" && <InlineHmi bundle={bundle} st={st} lock={lock} onAsk={setAsk} feed={d.feed} />}
      {curTab === "recipe" && !local && (
        <InlineRecipes bundle={bundle} st={st} recipes={recipes} lock={lock} onAsk={setAsk} notify={notify} dirtyRef={dirtyRef} />
      )}
      {curTab === "log" && (
        <div className="space-y-3">
          <Tabs small value={logTab} onChange={setLogTab} wrap
            tabs={[{ key: "events", label: "로그", title: "장비가 보낸 기록(PLC 알람·동작 로그 포함)" }, { key: "trend", label: "추세", title: "화면을 연 뒤의 주요 값" },
              ...(!local ? [{ key: "commands" as const, label: "조작 기록", title: "웹·노트북에서 보낸 명령과 결과" },
                { key: "runs" as const, label: "공정 이력", title: "구역별 공정(L/L·P/C·Full Auto)" }] : [])]} />
          {logTab === "events" && <EventFeed bundle={d.bundle} feed={d.feed} fill />}
          {logTab === "trend" && <Chk2Trend trend={d.trend} equipment={equipment} runId={raw?.runId ?? null} local={local} nowMs={now + d.offsetMs} defs={TREND_DEFS} fitLegend />}
          {!local && logTab === "commands" && <CommandLog bundle={d.bundle} commands={d.commands} plain />}
          {!local && logTab === "runs" && <InlineRuns bundle={bundle} runs={d.runs as unknown as InlineRunRow[]} />}
          {local && <p className={`${FS.small} text-[#5B6470]`}>레시피·설정·공정 이력·조작 기록은 웹 화면에서 봅니다.</p>}
        </div>
      )}
      {curTab === "config" && !local && !neverConnected && (
        <Chk2Config equipment={equipment} bundle={d.bundle} st={raw as unknown as StateData | null} perms={perms ?? null}
          connected={connected} reloadSchema={d.loadSchema} notify={notify} startOpen plainHead keyInDetail />
      )}

      <Float>
        {tabTo && (
          <SimpleConfirm title="저장하지 않음" ok="버리고 나가기" danger text="레시피에 저장하지 않은 변경이 있습니다. 버리고 탭을 바꿀까요?"
            onCancel={() => setTabTo(null)} onOk={() => { dirtyRef.current = false; const t = tabTo; setTabTo(null); goTab(t, true); }} />
        )}
        <ConfirmDialog ask={ask} onOk={run} onCancel={cancel} />
        <TipLayer />
      </Float>
    </Chk2ModeContext.Provider>
  );
}
