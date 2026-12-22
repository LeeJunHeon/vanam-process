"use client";

// 챔버K v2 장비 화면(메뉴 "CHK v2") — 로그인한 누구나 보고, 조작은 권한대로(hello.web.perms).
// 브라우저 API /api/ops2/[equipment]/v1/*(노트북 로컬 화면 API 와 같은 모양 — W-7 에서 같은 화면 코드가 둘 다 쓴다).
// 명령은 하나씩 따로 보내고 결과 알림도 따로 — 기다리는 동안 막는 것은 같은 명령 종류만(PLC 버튼은 같은 target 만).
// 정지 쪽(logic.STOP_KINDS)은 막지 않는다 — 다른 명령이나 같은 정지의 결과를 기다리는 중에도(다시 눌러도 해가 없고, 첫 명령이 갔는지
// 모를 때 바로 다시 누를 수 있게), 화면 stream 이 끊겨도 웹이 장비와 이어져 있으면(hello.web.online) 보낸다.
// W-30 보완 31: 웹 화면의 STOP·ALL STOP(commandRules.HELD_STOP_KINDS)은 장비가 끊겨 있어도 보낸다 — 웹이 30초 동안 맡아 두었다가 돌아온 장비에
//   보낸다(확인창·알림에 그 글, 끝 결과가 나오면 알림을 바꾼다). 노트북 화면의 정지 쪽은 값이 오래됐거나 stream 이 끊겨도 보내 본다.
// W-10 화면 틀: 제목·장비 고르기 → 상태 띠(모든 탭 위에 늘 — Chk2Status, 스크롤로 안 보이면 위에 얇은 줄) → bench 정보 띠 →
//   탭 운전 · HMI · 레시피 · 기록 · 설정(노트북 로컬 화면은 운전 · HMI · 기록, 주소 ?tab= 에 남김) + 오른쪽 끝 '상세 보기' 토글.
//   레시피 편집 중 저장 안 한 변경이 있으면 탭·장비를 바꿀 때 확인창.
// HMI 탭 = Chk2Hmi(계통도). 잠금(lockOf — 버튼에 자물쇠 + 이유): 로그인 끊김 → 권한(웹 perms·로컬은 hello.commandKinds) → bench(runMode bench·writesAllowed false
//   면 묶음 commands[].benchOk 가 참인 명령만 — 옛 묶음이라 benchOk 가 없으면 전부) → 정지 쪽(노트북은 늘, 웹은 STOP·ALL STOP 은 늘·나머지는
//   연결 또는 웹 온라인이면 됨) →
//   결과 기다리는 중 → 장비 끊김 → PLC 값 오래됨(PLC 버튼·히터 목표·켜기·끄기·리셋).
// hello 를 받기 전에는 '장비 정보를 읽는 중…' 자리표시, v2 프로그램이 붙은 적 없는 장비는 연결 대기 카드(레시피·기록만).
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { chkDeviceChoice, showEquipment } from "@/lib/ops2/display";
import { Code2, Cloud, CloudOff, Laptop, Lock, LockOpen, LogIn, WifiOff } from "lucide-react";
import Chk2Hmi from "./Chk2Hmi";
import { ConnLabel, StatusBand, StatusBar, type ConnInfo } from "./Chk2Status";
import { blindState, connOf, connParts, showsNow } from "@/lib/ops2/chk/conn";
import Chk2Run from "./Chk2Run";
import Chk2SettingsDrawer, { type DevKey } from "./Chk2SettingsDrawer";
import Chk2DevParams from "./Chk2DevParams";
import { Float } from "./Float";
import { CommandLog, EventFeed, RunList } from "./Chk2Logs";
import Chk2Config from "./Chk2Config";
import Chk2LocalConfig from "./Chk2LocalConfig";
import Chk2History from "./Chk2History";
import Chk2Recipes from "./Chk2Recipes";
import Chk2Manual from "./Chk2Manual";
import { FS, Btn, Card, ConfirmDialog, InfoBand, Issue, Notices, SimpleConfirm, Tabs, TipLayer, type Ask, type Notice } from "./kit";
import { AUTO_RESYNC_CODE } from "@/lib/ops2/configDrift";
import { stepName } from "@/lib/ops2/chk/terms";
import { HELD_STOP_KINDS, HELD_STOP_TEXT } from "@/lib/ops2/chk/commandRules";
import { STALE_SEC_DEFAULT, STOP_KINDS, offPendingText, paramValue, plcFresh } from "./logic";
import { reasonLabel } from "./types";
import { useChk2, type Chk2Mode } from "./useChk2";
import { Chk2ModeContext, useDetailPref } from "./mode";
import { fmtKst } from "@/lib/ops2/time";
import { useRecipes } from "./useRecipes";

const STORE_KEY = "vanam-process:chk2-device";
const LATE_MS = 3_000;
const HOLD_KINDS = ["PROCESS_PAUSE", "PROCESS_RESUME", "PROCESS_SKIP"];
const HOLD_MS = 3_000;
const LOST_MS = 10_000;
const SKEW_WARN_MS = 3_000;
const PLC_PENDING_MS = 10_000;     // PLC 버튼 "전환 중" 최대
const OK_NOTICE_MS = 6_000;
const EV_SEEN_KEY = "vanam-process:chk2-base-auto-seen";        // 닫은 사건 알림의 id(W-23 F 설정 기준, W-30 보완 27 전달되지 않은 조작)
const EV_NOTICE_MS = 10 * 60_000;                                // 사건을 화면 알림으로 보이는 시간
const EV_NOTICE_MAX = 3;
const PLC_KINDS = new Set(["PLC_BUTTON", "HEATER_SV", "HEATER_ON", "HEATER_OFF", "HEATER_RESET"]);   // PLC 값이 있어야 하는 명령

const SEND_ERROR: Record<string, string> = {
  device_offline: "장비 연결 끊김",
  forbidden: "권한 없음",
  no_schema: "장비 정보를 받는 중",
  unknown_kind: "웹에서 낼 수 없는 명령",
  bad_args: "인자 오류",
  config_path: "설정 변경은 설정 화면에서",
  unknown_device: "등록되지 않았거나 꺼진 장비",
  network: "웹 서버에 닿지 않음",
};

export type TabKey = "status" | "run" | "hmi" | "manual" | "recipe" | "log" | "config";
// W-21: 상태(장비 박스 + 알림 — 기본 탭) / 운전(대기: 다음 공정, 공정·수동 조작 중: 공정 화면). 공정이 시작·끝나도 탭은 저절로 바뀌지 않는다
const WEB_TABS: { key: TabKey; label: string; title: string }[] = [
  { key: "status", label: "상태", title: "장비 박스와 알림" },
  { key: "run", label: "운전", title: "다음 공정, 공정 중이면 공정 순서·주요 값·추세" },
  { key: "hmi", label: "HMI", title: "장비 계통도와 PLC 버튼" },
  { key: "manual", label: "수동 조작", title: "가스·압력·셔터·파워를 하나씩 조작합니다." },
  { key: "recipe", label: "레시피", title: "공정·히터 레시피 목록과 편집" },
  { key: "log", label: "기록", title: "로그·조작 기록·공정 이력" },
  { key: "config", label: "설정", title: "장비 설정 보기와 적용" },
];
// 노트북: 설정은 보기 전용(W-15 — Chk2LocalConfig)
const LOCAL_TABS = WEB_TABS.filter((t) => t.key !== "recipe").map((t) => (t.key === "config" ? { ...t, title: "장비 설정을 봅니다. 바꾸기는 웹에서 합니다." } : t));
// 노트북 조작(묶음 18, 장비 LOCAL_HMI_CONTROL) — 화면 이름. 옛 장비(값 없음)는 보기와 정지만
const HMI_CONTROL_LABEL: Record<string, string> = { view_stop: "보기·정지만", unlock: "조작 잠김", always: "조작 가능" };

type Device = { equipment: string; label: string | null; runMode: string | null };

export default function Chk2Page() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [switchTo, setSwitchTo] = useState<string | null>(null);   // 저장 안 한 레시피가 있을 때 바꾸려는 장비
  const dirtyRef = useRef(false);                              // 레시피 편집 중 저장 안 한 변경(Chk2Recipes 가 적는다)

  useEffect(() => {
    void (async () => {
      const r = await fetch("/api/ops2/devices", { cache: "no-store" }).catch(() => null);
      const all: Device[] = r?.ok ? (await r.json()).devices ?? [] : [];
      let saved: string | null = null;
      try { saved = window.localStorage.getItem(STORE_KEY); } catch { /* 저장소 없음 */ }
      // 챔버K 장비만(W-24 A — CHK2·CHK2-SIM). 저장된 선택이 챔버K 장비가 아니면(챔버12·꺼진 장비) CHK2 로
      const c = chkDeviceChoice(all, saved);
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
    <div className="min-h-full space-y-3 bg-[#EEF0F3] p-3 text-[#1B1F24] sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className={`${FS.title} font-bold text-[#1B1F24]`}>CHK Sputter</h2>
        {devices && devices.length > 1 && (                    // 고를 장비가 하나면 고르기 상자를 그리지 않는다(W-24 A)
          <select value={picked ?? ""} onChange={(e) => pick(e.target.value)} aria-label="장비 고르기"
            className={`h-10 rounded-[10px] border border-[#D9DDE3] bg-white px-2 ${FS.body} font-semibold text-[#1B1F24]`}>
            {devices.map((d) => (
              <option key={d.equipment} value={d.equipment}>
                {showEquipment(d.equipment)}{d.label ? ` · ${d.label}` : ""}{d.runMode ? ` (${d.runMode})` : ""}
              </option>
            ))}
          </select>
        )}
      </div>
      {devices && !devices.length && (
        <Card><p className={`${FS.body} text-[#5B6470]`}>사용 중인 챔버K 장비가 없습니다. 장비 관리(v2)에서 장비를 등록하거나 사용을 켜세요.</p></Card>
      )}
      {picked && <Chk2Device key={picked} equipment={picked} dirtyRef={dirtyRef} />}
      {switchTo && <Float>
        <SimpleConfirm title="저장하지 않음" ok="버리고 바꾸기" danger text="레시피에 저장하지 않은 변경이 있습니다. 버리고 장비를 바꿀까요?"
          onCancel={() => setSwitchTo(null)}
          onOk={() => { dirtyRef.current = false; setSwitchTo(null); pick(switchTo); }} />
      </Float>}
    </div>
  );
}

/** 주소 ?tab= 읽기·쓰기(다른 검색어는 그대로) */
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

export function Chk2Device({ equipment, dirtyRef, mode: screen = "web" }: {
  equipment: string; dirtyRef: MutableRefObject<boolean>; mode?: Chk2Mode;
}) {
  const local = screen === "local";
  const d = useChk2(equipment, screen);
  const recipes = useRecipes(equipment, !local);
  const [now, setNow] = useState(() => Date.now());
  const [ask, setAsk] = useState<Ask | null>(null);
  const [inflight, setInflight] = useState<Record<string, number>>({});
  // W-21 — 일시정지·재개·건너뛰기는 받은 뒤 1초 상태가 바뀔 때까지(최대 3초) 같은 버튼을 다시 누르지 못하게
  const [holdUntil, setHoldUntil] = useState<Record<string, number>>({});   // 결과를 기다리는 명령(종류 또는 PLC_BUTTON:target)
  const [notices, setNotices] = useState<Notice[]>([]);
  const [plcPending, setPlcPending] = useState<Record<string, { want: boolean; at: number }>>({});
  const [detail, setDetail] = useDetailPref();
  const tabs = local ? LOCAL_TABS : WEB_TABS;
  const [tab, setTabState] = useState<TabKey>("status");
  const [drawer, setDrawer] = useState<DevKey | null>(null);          // W-21 장비 설정 서랍
  const [tabTo, setTabTo] = useState<TabKey | null>(null);           // 저장 안 한 레시피가 있을 때 가려는 탭
  const [recipeReq, setRecipeReq] = useState<{ id: string | null; n: number } | null>(null);
  const [logTab, setLogTab] = useState<"events" | "commands" | "runs">("events");
  const [unlockUntil, setUnlockUntil] = useState(0);              // 노트북 조작 잠금이 풀린 때까지(ms, 0 = 잠김)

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

  // 노트북 로컬 화면은 이 화면만 있는 페이지 — 바탕색을 화면 규칙(#EEF0F3)으로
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

  // 받음 알림은 잠시 뒤 닫는다(거부·오류는 사람이 닫는다)
  useEffect(() => {
    if (!notices.some((n) => n.tone === "ok")) return;
    const t = setTimeout(() => setNotices((l) => l.filter((n) => n.tone !== "ok" || Date.now() - n.at < OK_NOTICE_MS)),
                         OK_NOTICE_MS + 200);
    return () => clearTimeout(t);
  }, [notices]);

  const web = d.hello?.web;
  const bench = d.hello?.runMode === "bench" || d.hello?.writesAllowed === false;
  const perms = local ? (d.hello ? { canOperate: true, isAdmin: false, kinds: d.hello.commandKinds ?? [] } : undefined) : web?.perms;
  const skew = web?.clockSkewMs ?? 0;
  // 마지막 state 의 나이 — 장비 시계(ts) → 웹 시계(− 시계 차) → 이 브라우저 시계(− 웹과의 차)
  const age = d.state ? now + d.offsetMs - (Date.parse(d.state.ts) - skew) : null;
  const ageSec = age === null ? null : Math.max(0, Math.round(age / 1000));
  const connected = showsNow(age, LOST_MS, !local || d.streamUp);   // 로컬은 노트북 프로그램 stream 이 살아 있어야(lib/ops2/chk/conn.ts)
  // 끊기면 지금 값을 그리지 않는다(W-26) — 아래 화면 모두 이 state 를 받는다(값 "—"·상태 '모름'). 추세·기록·사건·지난 공정은 state 밖이라 그대로
  const st = connected ? d.state?.data ?? null : blindState(d.state?.data ?? null);
  const snap = st?.snapshot;
  // 셈을 멈춘 지금(W-26) — 끊기면 마지막 값을 받은 때에 멈춘다(경과·남은 시간·예상 끝이 끊긴 뒤에 움직이지 않게)
  const nowView = connected || age === null ? now + d.offsetMs : now + d.offsetMs - age;
  const plcLink = st?.links?.plc;
  const staleSec = typeof paramValue(d.bundle, "HEATER_STALE_SEC") === "number"
    ? (paramValue(d.bundle, "HEATER_STALE_SEC") as number) : STALE_SEC_DEFAULT;
  const plcOk = connected && plcFresh(plcLink, staleSec);
  const webOnline = !!web?.online;
  const benchOk = (kind: string) => d.bundle?.commands?.find((c) => c.kind === kind)?.benchOk === true;
  // 노트북 조작(묶음 18): operate 명령은 '잠금을 푼 뒤 조작'이면 잠금을 풀어야 보낸다(정지 쪽·always 는 늘). 잠금은 화면이 한다 —
  // 마지막 조작 뒤 hmiRelockMin 분 동안 아무 조작이 없으면 다시 잠근다
  const hmiControl = d.hello?.hmiControl ?? "view_stop";
  const relockMin = typeof d.hello?.hmiRelockMin === "number" && d.hello.hmiRelockMin > 0 ? d.hello.hmiRelockMin : 10;
  const operate = (kind: string) => d.bundle?.commands?.find((c) => c.kind === kind)?.hmi === "operate";
  const unlocked = !local || hmiControl === "always" || (hmiControl === "unlock" && unlockUntil > now);
  const canUnlock = local && hmiControl === "unlock" && (perms?.kinds ?? []).some(operate);
  useEffect(() => {
    if (!local || hmiControl !== "unlock" || unlockUntil <= Date.now()) return;
    const bump = () => setUnlockUntil((u) => (u > Date.now() ? Date.now() + relockMin * 60_000 : u));
    window.addEventListener("pointerdown", bump, true);
    window.addEventListener("keydown", bump, true);
    return () => { window.removeEventListener("pointerdown", bump, true); window.removeEventListener("keydown", bump, true); };
  }, [local, hmiControl, unlockUntil, relockMin]);

  const lockOf = (kind: string, key: string = kind): string | null => {
    if (d.authLost) return "로그인이 끊겨 새로고침해야 함";
    if (!perms) return "권한 정보를 읽는 중";
    if (local && !perms.kinds.includes(kind)) return "노트북 화면에서 받지 않는 조작이라 웹에서 해야 함";
    if (local && operate(kind) && !unlocked) return "조작 잠김 · 위의 [잠금 풀기]를 누르세요";
    if (!perms.canOperate || !perms.kinds.includes(kind)) return "권한 없음 · 장비 담당자·관리자만 조작합니다";
    if (bench && !benchOk(kind)) return "읽기 전용이라 잠김";
    if (STOP_KINDS.includes(kind)) return local || connected || webOnline || HELD_STOP_KINDS.includes(kind) ? null : "장비 끊김";
    if (inflight[key] || (holdUntil[key] ?? 0) > now) return "결과를 기다리는 중";
    if (!connected) return local && !d.streamUp ? "노트북 프로그램 연결 끊김" : "장비 끊김";
    if (PLC_KINDS.has(kind) && !plcOk) return "PLC 값이 오래됨";
    return null;
  };
  const lock = (kind: string) => lockOf(kind);
  const canStop = !lockOf("ALL_STOP");
  const offPending = offPendingText(st?.offPending, connected);
  const canKey = (kind: string, key: string) => !lockOf(kind, key);
  const cancel = useCallback(() => setAsk(null), []);
  // 장비가 끊긴 때의 정지 — 웹이 맡아 두었다가 돌아오면 보낸다는 것을 확인창에서 먼저 알린다
  const away = !local && !connected && !webOnline;
  const shownAsk = useMemo(() => (ask && away && HELD_STOP_KINDS.includes(ask.kind)
    ? { ...ask, lines: [HELD_STOP_TEXT, ...(ask.lines ?? [])] } : ask), [ask, away]);

  // PLC "전환 중" — 바라는 값이 아직 아니고 10 s 안
  const pending = Object.fromEntries(
    Object.entries(plcPending)
      .filter(([t, p]) => now - p.at < PLC_PENDING_MS
        && (snap?.[`plc.${d.bundle?.plcButtons?.find((b) => b.target === t)?.addr ?? t}`] === true) !== p.want)
      .map(([t, p]) => [t, p.want]),
  );

  // 사건 알림 — 10분 안에 온 것을 닫을 때까지(닫으면 이 브라우저에서 다시 안 보임)
  const [evSeen, setEvSeen] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(EV_SEEN_KEY) ?? "[]"); } catch { return []; }
  });
  const closeEv = (id: string) => {
    const next = [...evSeen, id].slice(-50);
    setEvSeen(next);
    try { localStorage.setItem(EV_SEEN_KEY, JSON.stringify(next)); } catch { /* 저장 못 해도 이번 화면에서는 닫힘 */ }
  };
  const eventNotices: Notice[] = [];
  // 설정 기준 자동 생성(W-23 F — 프로그램 판이 바뀜) 화면 안내 한 번
  const baseEv = [...d.feed].reverse().find((x) => x.type === "event" && x.data.code === AUTO_RESYNC_CODE);
  if (baseEv && !evSeen.includes(baseEv.id) && now - Date.parse(baseEv.ts) < EV_NOTICE_MS) {
    eventNotices.push({ id: baseEv.id, tone: "warn", at: Date.parse(baseEv.ts), title: "설정 기준을 다시 만들었습니다",
      text: "프로그램이 새 판으로 바뀌어 노트북 프로그램 설정으로 다시 만들었습니다." });
  }
  // 받음으로 끝난 조작·적용한 설정이 장비에 가지 않음(W-30 보완 27) — 장비 글 "무슨 일: 어떤 조작 (왜) · 할 일" 그대로, 새것부터 셋. ts 는 장비 시계
  const undelivered = d.feed.filter((x) => x.type === "event" && x.data.code === "COMMAND_WRITE_FAILED" && !evSeen.includes(x.id)
    && now + d.offsetMs + skew - Date.parse(x.ts) < EV_NOTICE_MS).slice(-EV_NOTICE_MAX).reverse();
  for (const e of undelivered) {
    const [title, ...rest] = String(e.data.message ?? "").split(": ");
    eventNotices.push({ id: e.id, tone: "warn", at: Date.parse(e.ts), title, text: rest.join(": ") });
  }
  const notify = (n: Omit<Notice, "id" | "at">, id = `${Date.now()}-${Math.random()}`) =>
    setNotices((l) => [{ ...n, id, at: Date.now() }, ...l].slice(0, 4));

  /** 거부 글(W-21) — 건너뛰기·일시정지가 늦었으면 지금 단계로 말한다. 평소 보기에는 블록 번호·판을 쓰지 않는다(상세 보기에서만) */
  const rejectText = (kind: string, code: string | null, det: string | null): string => {
    const cur = st?.step ? `${st.step.no} ${stepName(d.bundle, { type: st.step.type ?? null, label: st.step.label ?? null })}` : "";
    const plainText = code === "PROCESS_PAUSED" ? "이미 일시정지 중입니다"
      : (code === "SKIP_STALE" || code === "PAUSE_STALE") && cur
        ? `이미 다음 단계(${cur})로 넘어가 ${kind === "PROCESS_PAUSE" ? "일시정지하지" : "건너뛰지"} 않았습니다` : "";
    if (detail) return `${plainText || reasonLabel(d.bundle, code)}${code ? ` (${code})` : ""}${det ? ` — ${det}` : ""}`;
    const showDet = det && !/블록|판 \d|판\d/.test(det) ? ` — ${det}` : "";
    return plainText || `${reasonLabel(d.bundle, code)}${showDet}`;
  };

  const run = async () => {
    if (!ask) return;
    const a = ask;
    const key = a.key ?? (a.plc ? `PLC_BUTTON:${a.plc.target}` : a.kind);
    setAsk(null);
    setInflight((m) => ({ ...m, [key]: (m[key] ?? 0) + 1 }));
    if (a.plc) {
      const p = a.plc;
      setPlcPending((m) => ({ ...m, [p.target]: { want: p.want, at: Date.now() } }));
    }
    const what = `${a.label}${a.detail ? ` ${a.detail}` : ""}`;
    const waitId = `${Date.now()}-${Math.random()}`;                 // 정지의 '기다리는 중' 알림 — 끝 결과가 나오면 바꾼다
    const r = await d.send(a.kind, a.args ?? {}, what.slice(0, 200), (w) => notify({ tone: "warn",
      title: `${what}: ${w.body.offline ? HELD_STOP_TEXT : "결과를 기다리는 중"}`,
      text: w.body.offline ? "웹이 정지 명령을 맡아 두었습니다. 급하면 장비에서 직접 정지하세요." : undefined }, waitId));
    setNotices((l) => l.filter((n) => n.id !== waitId));
    setInflight((m) => {
      const next = { ...m };
      if ((next[key] = (next[key] ?? 1) - 1) <= 0) delete next[key];
      return next;
    });
    const b = r.body;
    const held = HELD_STOP_KINDS.includes(a.kind);                   // STOP·ALL STOP — 닿지 않았으면 장비를 보라고 알린다
    if (r.ok && b.status === "accepted" && HOLD_KINDS.includes(a.kind)) setHoldUntil((m) => ({ ...m, [key]: Date.now() + HOLD_MS }));
    if (!r.ok) {
      notify({ tone: "bad", title: `${what}: 보낼 수 없었음`,
               text: `${local && b.error === "network" ? "노트북 프로그램에 닿지 않음" : SEND_ERROR[b.error ?? ""] ?? b.error ?? `HTTP ${r.status}`}${
                 b.detail ? ` · ${b.detail}` : ""}${held ? " · 장비를 직접 확인하세요" : ""}` });
    } else if (b.status === "accepted") {
      notify({ tone: "ok", title: `${what}: 장비가 받음` });
    } else if (b.status === "rejected") {
      notify({ tone: "bad", title: `${what}: 거부`, text: rejectText(a.kind, b.reasonCode ?? null, b.detail ?? null) });
    } else if (b.status === "expired" && held) {
      notify({ tone: "bad", title: `${what}: 실행하지 않음`, text: "장비가 30초 안에 돌아오지 않았습니다. 장비를 직접 확인하세요." });
    } else if (b.status === "expired") {
      notify({ tone: "warn", title: `${what}: 만료`, text: reasonLabel(d.bundle, b.reasonCode) });
    } else if (held && !local) {
      notify({ tone: "bad", title: `${what}: 결과를 받지 못했습니다`, text: "장비에 닿았는지 알 수 없습니다. 장비를 직접 확인하세요." });
    } else {
      notify({ tone: "warn", title: `${what}: 결과를 기다리는 중`,
               text: "10 s 안에 결과가 오지 않았습니다. 기록 탭의 조작 기록에서 확인하세요." });
    }
    if (a.plc && !(r.ok && b.status === "accepted")) {
      const t = a.plc.target;
      setPlcPending((m) => {
        const next = { ...m };
        delete next[t];
        return next;
      });
    }
  };

  const plcAge = typeof plcLink?.age === "number" ? `${plcLink.age.toFixed(1)} s` : "나이 없음";
  const plcLocal = local && (perms?.kinds ?? []).includes("PLC_BUTTON");
  const mimicNote = local && connected && !plcLocal ? "보기만 가능 · PLC 버튼은 웹에서"
    : local && connected && !unlocked ? "조작 잠김 · 위의 [잠금 풀기]를 누르세요"
    : !connected ? (local && !d.streamUp ? "노트북 프로그램 연결이 끊겨 조작 잠금" : "장비가 끊겨 조작 잠금")
    : !plcOk ? `PLC 응답이 늦어 조작 잠금${detail ? ` · ${plcLink?.q ?? "-"} · ${plcAge}, 기준 ${staleSec} s` : ""}`
    : bench ? "읽기 전용이라 조작 잠금" : !perms?.canOperate ? "조회만" : "기호를 눌러 조작";

  // 진행 중 공정의 시작 시각(웹 시계 ms) — 런 이력의 진행 중 run, 없으면(노트북 화면) stream 의 run_start(장비 시계 − 시계 차)
  const runStart = st?.runId ? [...d.feed].reverse().find((x) => x.type === "run_start" && x.data.runId === st.runId) : undefined;
  const runStartMs = (() => {
    if (!st?.runId) return null;
    const r = d.runs.find((x) => x.runId === st.runId && x.startedAt);
    if (r?.startedAt) return Date.parse(r.startedAt);
    return runStart ? Date.parse(runStart.ts) - skew : null;
  })();
  const elapsedS = runStartMs !== null ? Math.max(0, (nowView - runStartMs) / 1000) : null;
  const runParams = runStart && runStart.data.params && typeof runStart.data.params === "object" ? runStart.data.params as Record<string, unknown> : null;
  const v1Row = !!runParams && runParams.blocks !== true;

  // v2 프로그램이 웹에 붙은 적 없는 장비 — 안내만. hello 만으로 판정(묶음·state 를 받아 오는 사이 안내가 잠깐 보이지 않게)
  const h = d.hello;
  const neverConnected = !!h && !h.instance && !h.webSchemaHash && !h.web?.hasSchema && !h.web?.lastSeenAt && !d.bundle && !d.state;

  // 상태 띠가 스크롤 영역 위로 다 지나가면 그때만 위에 얇은 줄(같은 확인창·같은 동작) — 겹쳐 뜨는 fixed 요소(레이아웃 안 밀림).
  //   W-16: 스크롤 영역 맨 위(top)에 붙고 줄의 위·아래 여백은 바탕색으로 가린다
  const [statusEl, setStatusEl] = useState<HTMLDivElement | null>(null);
  const [bar, setBar] = useState<{ top: number; left: number; width: number } | null>(null);
  useEffect(() => {
    if (!statusEl) return;
    let scroller: HTMLElement | null = statusEl.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    let raf = 0;
    const check = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const top = Math.max(scroller ? scroller.getBoundingClientRect().top : 0, 0);
        const r = statusEl.getBoundingClientRect();
        const next = r.bottom <= top + 1 ? { top, left: Math.round(r.left), width: Math.round(r.width) } : null;
        setBar((b) => (!b && !next) || (b && next && b.top === next.top && b.left === next.left && b.width === next.width) ? b : next);
      });
    };
    check();
    window.addEventListener("scroll", check, true);
    window.addEventListener("resize", check);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", check, true);
      window.removeEventListener("resize", check);
    };
  }, [statusEl]);

  // hello 를 받기 전 — 연결된 적 없는 장비도 전체 화면이 잠깐 보였다 바뀌지 않게 자리표시만(못 받으면 오류 안내)
  if (!d.hello) {
    return (
      <Chk2ModeContext.Provider value={{ local, hmiKinds: [], detail, chkWords: true, chkColors: true, lineIcons: true }}>
        {d.authLost ? <Issue level="alarm"><LogIn size={14} className="mr-1 inline" />로그인이 끊겼습니다. 새로고침하세요. 조작이 잠겼습니다.</Issue>
          : d.error ? <Issue level="alarm">{d.error}</Issue>
          : <section className={`animate-pulse rounded-[12px] border border-[#D9DDE3] bg-white p-6 text-center ${FS.body} text-[#5B6470]`}>장비 정보를 읽는 중…</section>}
      </Chk2ModeContext.Provider>
    );
  }

  const up = st?.uplink;
  // 연결 칩(W-23 B) — 연결됨(초 없음)·늦음 N초·끊김 N초(60초 미만)·끊김 · 18:05부터(마지막으로 값을 받은 시각 — 매초 바뀌지 않음).
  // 노트북 화면은 프로그램 stream 이 끊기면 바로 끊김 — 초는 실제로 지난 시간(W-24 B1, 예전에는 처음 10초 동안 '끊김 10초'로 멈춰 보임)
  const cs = connOf(age, now, LATE_MS, LOST_MS, local && !d.streamUp);
  const conn: ConnInfo = neverConnected ? { label: "연결 대기", tone: "neutral" }
    : { label: <ConnLabel parts={connParts(cs)} />, tone: cs.tone };
  const lostCs = connOf(age, now, LATE_MS, LOST_MS);
  const runMode = d.hello.runMode;
  const modeChip = bench ? "bench" : runMode === "sim" ? "sim" : runMode ? "run" : null;
  const shownTabs = neverConnected ? tabs.filter((t) => t.key === "recipe" || t.key === "log")
    : tabs.filter((t) => t.key !== "manual" || !!d.bundle?.manual);      // 옛 묶음(수동 조작 없음)은 탭을 숨긴다
  const curTab = shownTabs.some((t) => t.key === tab) ? tab : shownTabs[0].key;
  const detailBtn = (
    <button onClick={() => setDetail(!detail)} aria-pressed={detail} title="개발·점검용 정보를 함께 표시합니다."
      className={`flex h-8 items-center gap-1 rounded-[8px] px-2.5 ${FS.small} font-semibold ${
        detail ? "bg-[#3A424D] text-white" : "border border-[#D9DDE3] bg-white text-[#5B6470] hover:bg-[#F5F6F8]"}`}>
      <Code2 size={12} /> 상세 보기 {detail ? "켜짐" : "꺼짐"}
    </button>
  );
  const detailInfo = detail && (
    <span className={`flex flex-wrap items-center gap-2 font-mono ${FS.small} text-[#5B6470]`}>
      {d.hello.version && <span>{d.hello.version}</span>}
      {d.hello.instance && <span>실행 {d.hello.instance.slice(0, 8)}</span>}
      {web && <span>{web.sse ? "명령 통로(SSE)" : "명령 통로 없음(POST 응답으로만)"}</span>}
    </span>
  );

  return (
    <Chk2ModeContext.Provider value={{ local, hmiKinds: perms?.kinds ?? [], detail, chkWords: true, chkColors: true, lineIcons: true }}>
      {local && (
        <div className={`flex flex-wrap items-center gap-2 rounded-[12px] bg-[#3A424D] px-4 py-2 ${FS.body} text-white`}>
          <Laptop size={15} /> <b>노트북 화면</b>
          <span className={`flex items-center gap-1.5 rounded-[8px] bg-white/10 px-2 py-0.5 ${FS.small}`}
            title="노트북에서 받는 조작은 장비 설정의 '노트북 조작'이 정합니다. 정지 버튼은 늘 누를 수 있습니다.">
            {hmiControl === "unlock"
              ? (unlocked
                ? <><LockOpen size={12} /> 조작 가능 · {Math.max(1, Math.ceil((unlockUntil - now) / 60_000))}분 뒤 잠김</>
                : <><Lock size={12} /> 조작 잠김</>)
              : HMI_CONTROL_LABEL[hmiControl] ?? hmiControl}
          </span>
          {canUnlock && (unlocked
            ? <Btn size="sm" kind="ghost" className="text-white hover:bg-white/10" onClick={() => setUnlockUntil(0)}>다시 잠그기</Btn>
            : <Btn size="sm" onClick={() => setUnlockUntil(Date.now() + relockMin * 60_000)}
                title={`${relockMin}분 동안 조작이 없으면 다시 잠깁니다.`}><LockOpen size={12} /> 잠금 풀기</Btn>)}
          <span className={`ml-auto flex items-center gap-1 rounded-[8px] px-2 py-0.5 ${FS.small} ${
            st?.blind || !up?.enabled ? "bg-white/10 text-white/80" : up.connected ? "bg-white/15" : "bg-[#B54708] text-white"}`}
            title={up?.enabled ? `마지막 성공 ${up.lastOkAt ? fmtKst(up.lastOkAt) : "-"}${detail && up.lastError ? ` · ${up.lastError}` : ""}` : undefined}>
            {up?.enabled && up.connected ? <Cloud size={12} /> : <CloudOff size={12} />}
            {st?.blind ? "웹 연결 모름" : !up?.enabled ? "웹 연결 사용하지 않음" : up.connected ? "웹 연결됨" : `웹 끊김${(up.queued ?? 0) > 0 ? ` · 미전송 ${up.queued}건` : ""}`}
            {up?.enabled && detail && ` · 보관 ${up.queued ?? 0} · 버림 ${up.dropped ?? 0}`}
          </span>
        </div>
      )}

      {neverConnected ? (
        <section className="rounded-[12px] border border-dashed border-[#C9CED6] bg-white p-6 text-center">
          <p className={`${FS.card} font-bold text-[#1B1F24]`}>장비 프로그램(v2) 연결 대기</p>
          <p className={`mt-1 ${FS.body} text-[#5B6470]`}>
            장비 노트북에서 프로그램을 실행하면 화면이 채워집니다.
          </p>
        </section>
      ) : (
        <>
          {bar && statusEl && (
            // 스크롤 영역 맨 위에 틈 없이 붙이고 위쪽 여백(8px)·아래 여백까지 화면 바탕색으로 가린다(W-16 — 뒤 글자가 비치지 않게)
            <div className="fixed z-30 bg-[#EEF0F3] pb-2 pt-2" style={{ top: bar.top, left: bar.left, width: bar.width }}>
              <StatusBar bundle={d.bundle} st={st} connected={connected} lock={lock} onAsk={setAsk} />
            </div>
          )}
          <div ref={setStatusEl}>
            <StatusBand bundle={d.bundle} st={st} connected={connected} conn={conn} mode={modeChip} equipment={d.hello.equipment ?? equipment}
              label={web?.label ?? null} lock={lock} onAsk={setAsk} lastRun={d.runs[0] ?? null} startedMs={runStartMs} elapsedS={elapsedS}
              blocks={d.runBlocks?.blocks ?? null} nowMs={nowView} v1Row={v1Row}
              extra={<>{detailInfo}{!d.streamUp && !local && (
                <span className={`flex items-center gap-1 ${FS.small} text-[#5B6470]`}><WifiOff size={12} /> {d.streamEver ? "다시 연결 중…" : "연결 중…"}</span>)}
                {Math.abs(skew) > SKEW_WARN_MS && <span className={`${FS.small} font-semibold text-[#B54708]`}>장비 시계 차 {(skew / 1000).toFixed(1)} s</span>}</>} />
          </div>
        </>
      )}

      {/* 끄기를 보냈지만 꺼진 것을 확인하지 못한 출력(W-30 보완 1) — 모든 탭 위. 끊긴 뒤에도 마지막으로 받은 것을 남긴다 */}
      {offPending && <Issue level="alarm"><b>{offPending}</b></Issue>}
      {bench && (
        <InfoBand icon={<Lock size={15} />}>
          읽기 전용입니다. 값은 실제 장비에서 읽고, 장비로 보내는 버튼은 잠겨 있습니다.
        </InfoBand>
      )}
      {local && !d.streamUp && d.streamEver && (
        <Issue level="alarm">
          <b>노트북 프로그램 연결 끊김</b>. 지금 값은 알 수 없어 표시하지 않으며, 다시 붙는 중이라 조작이 잠겼습니다.
          {canStop && " 정지 버튼은 누를 수 있습니다."}
        </Issue>
      )}
      {d.authLost && <Issue level="alarm">로그인이 끊겼습니다. 새로고침하세요. 조작이 잠겼습니다.</Issue>}
      {/* 노트북 화면이 프로그램과 끊겼을 때는 위 띠 한 줄만(W-24 B2 — hello 를 못 읽은 '닿지 않습니다' 는 같은 일이라 겹쳐 내지 않는다) */}
      {d.error && !(local && !d.streamUp && d.streamEver) && <Issue level="alarm">{d.error}</Issue>}
      {web && !web.hasSchema && !neverConnected && <Issue level="warn">장비 정보를 받는 중입니다. 장비가 연결되면 받아 옵니다.</Issue>}
      {perms && !perms.canOperate && !local && !neverConnected && (
        <InfoBand>조회만 가능합니다. 장비 담당자·관리자만 조작할 수 있습니다.</InfoBand>
      )}
      {d.state && !connected && (!local || d.streamUp) && (
        <Issue level="alarm">
          <b>장비 끊김{lostCs.since ? ` · ${lostCs.since}부터` : <> <span className="inline-block min-w-[2ch] text-right tabular-nums">{ageSec}</span>초</>}</b>. 지금 값은 알 수 없어 표시하지 않으며 조작이 잠겼습니다.
          {canStop && (local ? " 정지 버튼은 누를 수 있습니다." : webOnline ? " 웹은 장비와 이어져 있어 정지 명령은 보낼 수 있습니다."
            : " STOP·ALL STOP 은 누를 수 있고, 장비가 30초 안에 돌아오면 실행합니다.")}
        </Issue>
      )}
      <Float><Notices list={[...eventNotices, ...notices]}
        onClose={(id) => (eventNotices.some((n) => n.id === id) ? closeEv(id) : setNotices((l) => l.filter((n) => n.id !== id)))} /></Float>

      <Tabs tabs={shownTabs} value={curTab} onChange={(t) => goTab(t)} right={detailBtn} wrap />

      {(curTab === "status" || curTab === "run") && (
        <Chk2Run equipment={equipment} bundle={d.bundle} st={st} runBlocks={d.runBlocks} editBase={d.editBase} feed={d.feed} trend={d.trend}
          view={curTab === "status" ? "status" : "run"} onSettings={setDrawer}
          recipes={local ? null : recipes} lock={lock} canKey={canKey} onAsk={setAsk} nowMs={nowView} skewMs={skew}
          layoutSnap={connected ? undefined : d.state?.data?.snapshot}
          onHmi={() => goTab("hmi")} onLog={() => goTab("log")}
          onManual={shownTabs.some((t) => t.key === "manual") ? () => goTab("manual") : undefined}
          onConfig={shownTabs.some((t) => t.key === "config") ? () => goTab("config") : undefined}
          onEditRecipe={local ? undefined : (id) => { setRecipeReq({ id, n: Date.now() }); goTab("recipe"); }} />
      )}
      {curTab === "hmi" && (
        <Chk2Hmi bundle={d.bundle} snapshot={snap} links={st?.links} plcOk={plcOk} lockOf={(t) => lockOf("PLC_BUTTON", `PLC_BUTTON:${t}`)} pending={pending}
          onAsk={setAsk} note={mimicNote} viewOnly={local && !plcLocal} />
      )}
      {curTab === "manual" && (
        <Chk2Manual bundle={d.bundle} st={st} lock={lock} onAsk={setAsk} onHmi={() => goTab("hmi")} onSettings={setDrawer} nowMs={nowView}
          onConfig={shownTabs.some((t) => t.key === "config") ? () => goTab("config") : undefined} />
      )}
      {curTab === "recipe" && !local && (
        <Chk2Recipes bundle={d.bundle} st={st} recipes={recipes} lock={lock} onAsk={setAsk} notify={notify} dirtyRef={dirtyRef}
          listOnly={neverConnected} openReq={recipeReq} />
      )}
      {curTab === "log" && (
        <div className="space-y-3">
          {!local && (
            <Tabs small value={logTab} onChange={setLogTab}
              tabs={[{ key: "events", label: "로그" }, { key: "commands", label: "조작 기록" }, { key: "runs", label: "공정 이력" }]} />
          )}
          {(local || logTab === "events") && <EventFeed bundle={d.bundle} feed={d.feed} fill plain commands={local ? undefined : d.commands} />}
          {!local && logTab === "commands" && <CommandLog bundle={d.bundle} commands={d.commands} plain />}
          {!local && logTab === "runs" && (
            <>
              <RunList bundle={d.bundle} runs={d.runs} plain />
              <Chk2History equipment={equipment} bundle={d.bundle} refreshKey={`${d.runs[0]?.runId ?? ""}-${d.runs[0]?.endedAt ?? ""}`} />
            </>
          )}
          {local && <p className={`${FS.small} text-[#5B6470]`}>레시피·공정 기록·조작 기록은 웹 화면에서</p>}
        </div>
      )}
      {curTab === "config" && !local && !neverConnected && (
        <Chk2Config equipment={equipment} bundle={d.bundle} st={st} perms={perms ?? null} connected={connected}
          reloadSchema={d.loadSchema} notify={notify} startOpen plainHead />
      )}
      {curTab === "config" && local && <Chk2LocalConfig bundle={d.bundle} st={st} />}

      {drawer && <Float>{(
        <Chk2SettingsDrawer dev={drawer} bundle={d.bundle} st={st} onClose={() => setDrawer(null)}
          controller={st?.devParams && ["gas", "pressure", "ig"].includes(drawer) ? (
            <Chk2DevParams dev={drawer === "ig" ? "ig" : "mfc"} bundle={d.bundle} st={st}
              canWrite={!local && !!perms?.isAdmin && (perms?.kinds ?? []).includes("DEVICE_PARAM_WRITE")}
              writeLock={lock("DEVICE_PARAM_WRITE")} readLock={local ? "노트북 화면은 보기만 합니다" : lock("DEVICE_PARAMS_READ")}
              onAsk={setAsk} onRead={() => setAsk({ kind: "DEVICE_PARAMS_READ", label: "컨트롤러 값 다시 읽기",
                note: "MFC 컨트롤러에 질의만 보내 저장된 값을 다시 읽습니다. 공정·수동 조작 중이면 끝난 뒤 읽습니다." })} />
          ) : undefined}
          editor={!local && !neverConnected ? (key) => (
            <Chk2Config equipment={equipment} bundle={d.bundle} st={st} perms={perms ?? null} connected={connected}
              reloadSchema={d.loadSchema} notify={notify} startOpen onlyKeys={[key]} />
          ) : undefined} />
      )}</Float>}
      {/* 떠 있는 상자는 body 포털(W-23 A — 페이지 묶음의 마지막 자식이 되어 여백 12 px 이 붙지 않게) */}
      <Float>
        {tabTo && (
          <SimpleConfirm title="저장하지 않음" ok="버리고 나가기" danger text="레시피에 저장하지 않은 변경이 있습니다. 버리고 탭을 바꿀까요?"
            onCancel={() => setTabTo(null)}
            onOk={() => { dirtyRef.current = false; const t = tabTo; setTabTo(null); goTab(t, true); }} />
        )}
        <ConfirmDialog ask={shownAsk} onOk={run} onCancel={cancel} />
        <TipLayer />
      </Float>
    </Chk2ModeContext.Provider>
  );
}
