"use client";

// 챔버K v2 장비 화면 데이터 — hello·schema(묶음)·stream(SSE)·commands·runs. 장비 하나에 하나(장비를 바꾸면 key 로 새로).
// stream 은 다시 붙을 때마다 처음 묶음(hello·state·최근 사건)부터 다시 온다 — envelope id 로 거른다.
// EventSource 는 200 이 아닌 응답(배포 중 502·503, 세션 만료 401)을 받으면 CLOSED 가 되어 스스로 다시 붙지 않는다 —
// 그때는 닫고 1→2→5→10 s 간격으로 새로 연다(열리면 간격 처음으로). hello 가 401 이면 로그인이 끊긴 것: 다시 붙기를 멈춘다.
// 묶음: 가지고 있는 묶음의 hash 와 hello 의 webSchemaHash 가 다르면 schema 를 읽는다(409 면 다음 hello 때 다시) —
// 새 묶음을 받기 전까지는 가지고 있던 묶음을 그대로 쓴다. hello(웹 연결·권한)는 10 s 마다도 다시 읽는다.
// 묶음 params current 는 장비 설정 버전의 값(schema API) — state.configVersion 이 바뀌면(설정 적용·되돌리기) 다시 읽는다.
// mode(W-7): web = /process/api/ops2/[equipment]/v1/*(hello.web·perms·명령 ?wait) /
//   local = 노트북 로컬 화면, 같은 주소의 /api/v1/*(챔버K v2 chk/local_server.py — 로그인 없음·127.0.0.1).
//   local 은 명령 결과가 POST 응답 {id, ok, reason, detail} 로 바로 오고, 명령 기록·공정 기록 API 가 없다.
//   stream 은 브라우저가 스스로 다시 붙으면 Last-Event-ID 로 그 뒤부터 이어 받는다(id = seq).
// W-10: state.run.blocks(묶음 13)는 바뀌었을 때·10 초마다만 온다 — 마지막 목록을 run·blocksVersion 과 함께 기억(runBlocks).
//   state.run.editBase(묶음 14, 순서 고치기 기준 목록)도 판이 바뀔 때·10 초마다만 — run·판과 함께 기억(editBase).
//   추세(15분·1시간)는 받은 state 의 주요 값을 2 초 간격으로 브라우저에 쌓는다(1시간까지 — 화면을 연 뒤부터).
// W-30 보완 31·33: 챔버K 의 정지는 끝 결과가 나올 때까지 같은 id 로 묻는다(followStop). stream 이 끊겼다 다시 붙으면 명령·공정 목록도 다시 읽는다.
//   챔버K 피드는 최근 300줄과 따로 주의가 필요한 줄(feedIsIssue)을 300줄까지 남긴다.
import { useCallback, useEffect, useRef, useState } from "react";
import { rfDisplaySnap } from "@/lib/ops2/chk/rf";
import { HELD_STOP_KINDS, followStop } from "@/lib/ops2/chk/commandRules";
import { isCh12 } from "@/lib/ops2/ch12/ids";
import { newerState } from "./logic";
import type { Bundle, CmdRow, Envelope, EventData, Hello, RunBlock, RunRow, StateData } from "./types";

const BP = process.env.NEXT_PUBLIC_BASE_PATH || "";   // EventSource 는 BasePathFetch 가 고치지 않는다
const FEED_KEEP = 300;
const ISSUE_KEEP = 300;                               // 챔버K — 주의가 필요한 줄은 평범한 줄에 밀리지 않게 따로
const HELLO_EVERY_MS = 10_000;
const RETRY_MS = [1_000, 2_000, 5_000, 10_000];
const FEED_TYPES = ["event", "run_start", "run_end", "cmd_result", "config_ack"] as const;
const TREND_EVERY_MS = 2_000;
const TREND_KEEP_MS = 3_600_000;
/** 추세에 쌓는 열(값·목표) — 압력·유량·파워·히터 */
export const TREND_COLS = [
  "mfc.pressure_mtorr", "mfc.sp_mtorr", "mfc.ar_sccm", "mfc.ar_set", "mfc.o2_sccm", "mfc.o2_set",
  "dc.p", "dc.set_w", "rf.fwd_w", "rf.set_w", "rfp.fwd_w", "rfp.set_w", "heater.pv", "heater.pv2", "heater.sv", "heater.r1",
  "heater.sv2", "mfc.valve_pct",                      // 묶음 15 — TC2 목표선·밸브 위치
  "mfc.sp_sel_mtorr",                                  // 묶음 16 — 압력 목표(선택된 설정점의 값)
] as const;
/** 추세 점 — t 는 장비 시계(ms) */
export type TrendPt = { t: number; v: Record<string, number | null> };
export type RunBlocks = { runId: string | null; version: number | null; blocks: RunBlock[] };
export type EditBase = { runId: string | null; revision: number; blocks: unknown[] };

export type FeedItem = Envelope<Record<string, unknown>>;
export type FeedEvent = Envelope<EventData>;
export type SendResult = {
  ok: boolean; status: number;
  body: { id?: string; status?: string; reasonCode?: string; detail?: string; error?: string;
          offline?: boolean };                        // 장비가 끊긴 때 웹이 맡아 둔 정지(챔버K) — 돌아오면 보낸다
};

export type Chk2Mode = "web" | "local";

const webApi = (eq: string, path: string) => `/api/ops2/${encodeURIComponent(eq)}/v1/${path}`;

/** 명령 id(32 hex) — randomUUID 는 https·localhost 에서만 있으므로 getRandomValues 로 */
function newId(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** 로그 목록 자르기 — mainKeep 이 0 이면 최근 keep 개(챔버K, 예전 그대로). 0 보다 크면 기본 보기 줄(isMain)은 최근 mainKeep 개,
 *  나머지(상세 줄)는 최근 keep 개를 남긴다(순서 그대로) — 연결 때 다시 온 앞선 공정 진행 줄이 상세 줄에 밀려 잘리지 않게(챔버12, 2026-11-19). */
export function trimFeed(cur: FeedItem[], keep: number, mainKeep: number, isMain: (e: FeedItem) => boolean): FeedItem[] {
  if (mainKeep <= 0) return cur.length > keep ? cur.slice(-keep) : cur;
  if (cur.length <= keep) return cur;
  const flags = cur.map(isMain);
  let nMain = 0, nOther = 0;
  const out: FeedItem[] = [];
  for (let i = cur.length - 1; i >= 0; i--) {
    if (flags[i] ? nMain++ < mainKeep : nOther++ < keep) out.push(cur[i]);
  }
  return out.reverse();
}

/** 주의가 필요한 줄 — 알림(logView alertLines)에 나오는 것과 같은 기준: 경고·오류 사건, 거부된 명령·설정, 정상이 아니게 끝난 공정 */
export function feedIsIssue(e: FeedItem): boolean {
  const d = e.data;
  if (e.type === "event") return d.level === "warn" || d.level === "error" || d.level === "critical";
  if (e.type === "run_end") return d.result !== "done";
  if (e.type === "cmd_result") return d.status !== "accepted";
  return e.type === "config_ack" && d.status === "rejected";
}

/** 묶음 eventKinds 로 기본 보기 줄 판정(run_*·cmd_result·config_ack·경고·오류·main 종류) — 묶음을 아직 못 받았으면 모두 기본 보기로(자르지 않게) */
export function feedIsMain(mainSet: Set<string> | null): (e: FeedItem) => boolean {
  return (e) => {
    if (e.type !== "event") return true;
    if (!mainSet) return true;
    const d = e.data as { level?: unknown; context?: { source?: unknown; kind?: unknown } };
    return d.level === "warn" || d.level === "error" || d.level === "critical" || mainSet.has(`${String(d.context?.source)}|${String(d.context?.kind)}`);
  };
}

/** trendCols — 추세에 쌓을 열(기본 TREND_COLS = 챔버K). 챔버12 화면은 챔버별 열을 넘긴다(값이 바뀌지 않는 상수로)
 *  mainKeep — 로그 목록에 기본 보기 줄을 따로 남길 개수(챔버12 화면은 장비 허브 보관(챔버 5 × 300)만큼). 기본 0 — 챔버K 는 최근 300 + 주의가
 *  필요한 줄 300, 챔버12 카드는 최근 300 */
export function useChk2(equipment: string, mode: Chk2Mode = "web", trendCols: readonly string[] = TREND_COLS, mainKeep = 0) {
  const local = mode === "local";
  const ch12 = isCh12(equipment);
  const api = useCallback((_eq: string, path: string) => (local ? `/api/v1/${path}` : webApi(_eq, path)), [local]);
  const [hello, setHello] = useState<Hello | null>(null);
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const mainSet = useRef<Set<string> | null>(null);         // 묶음 eventKinds 의 main — mainKeep 이 있을 때만 쓴다
  const [state, setState] = useState<Envelope<StateData> | null>(null);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [commands, setCommands] = useState<CmdRow[]>([]);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [runBlocks, setRunBlocks] = useState<RunBlocks | null>(null);
  const [editBase, setEditBase] = useState<EditBase | null>(null);
  const [trend, setTrend] = useState<TrendPt[]>([]);
  const [streamUp, setStreamUp] = useState(false);
  const [streamEver, setStreamEver] = useState(false);  // 한 번이라도 붙었나("연결 중…" / "다시 연결 중…")
  const [offsetMs, setOffsetMs] = useState(0);         // 웹 서버 시계 − 이 브라우저 시계
  const [error, setError] = useState<string | null>(null);
  const [authLost, setAuthLost] = useState(false);     // hello 401 — 새로고침해야 한다
  const bundleHash = useRef<string | null>(null);      // 가지고 있는 묶음의 hash
  const schemaBusy = useRef(false);
  const seen = useRef(new Set<string>());

  const loadSchema = useCallback(async () => {
    if (schemaBusy.current) return;
    schemaBusy.current = true;
    try {
      const r = await fetch(api(equipment, "schema"), { cache: "no-store" }).catch(() => null);
      if (!r?.ok) return;                               // 409(아직 없음) 등 — 가지고 있던 묶음 그대로, 다음 hello 때 다시
      const b = (await r.json()) as Bundle;
      bundleHash.current = b.hash ?? null;
      // 로컬 묶음에는 deviceConfigVersion 이 없다 — 묶음 머리 configVersion 이 같은 뜻
      setBundle(local && b.deviceConfigVersion === undefined ? { ...b, deviceConfigVersion: b.configVersion ?? null } : b);
    } finally {
      schemaBusy.current = false;
    }
  }, [equipment, api, local]);

  const loadHello = useCallback(async () => {
    const t0 = Date.now();
    const r = await fetch(api(equipment, "hello"), { cache: "no-store" }).catch(() => null);
    const t1 = Date.now();
    if (r?.status === 401) {
      setAuthLost(true);
      return;
    }
    if (!r?.ok) {
      setError(local ? (!r ? "노트북 프로그램에 닿지 않습니다." : `장비 정보를 읽지 못했습니다(${r.status}).`)
        : !r ? "웹 서버에 닿지 않습니다." : r.status === 404 ? "등록되지 않았거나 꺼진 장비입니다."
        : `장비 정보를 읽지 못했습니다(${r.status}).`);
      return;
    }
    setError(null);
    const h = (await r.json()) as Hello;
    setHello(h);
    if (h.web?.serverNow) setOffsetMs(Date.parse(h.web.serverNow) - (t0 + t1) / 2);
    if (h.webSchemaHash && h.webSchemaHash !== bundleHash.current) await loadSchema();
  }, [equipment, loadSchema, api, local]);

  const loadCommands = useCallback(async () => {
    if (local) return;                                  // 로컬 서버에는 명령 기록 API 가 없다
    const r = await fetch(api(equipment, "commands?limit=20"), { cache: "no-store" }).catch(() => null);
    if (r?.ok) setCommands((await r.json()).commands ?? []);
  }, [equipment, api, local]);

  const loadRuns = useCallback(async () => {
    if (local) return;                                  // 공정 기록은 웹에만
    const r = await fetch(api(equipment, "runs?limit=10"), { cache: "no-store" }).catch(() => null);
    if (r?.ok) setRuns((await r.json()).runs ?? []);
  }, [equipment, api, local]);

  useEffect(() => {
    if (authLost) return;
    const first = setTimeout(() => {
      void loadHello();
      void loadCommands();
      void loadRuns();
    }, 0);
    const t = setInterval(() => void loadHello(), HELLO_EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [authLost, loadHello, loadCommands, loadRuns]);

  // stream — CLOSED 가 되면 간격을 늘려 새로 연다
  useEffect(() => {
    if (authLost) return;
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let cmdTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let stopped = false;
    let broken = false;                    // 한 번 끊겼다 — 다시 붙으면 그 사이 바뀌었을 목록을 다시 읽는다
    let inst: string | null = null;        // 마지막 hello 의 실행

    const parse = (ev: Event) => {
      try {
        return JSON.parse((ev as MessageEvent).data as string) as Envelope<Record<string, unknown>>;
      } catch {
        return null;
      }
    };
    const fresh = (env: Envelope<Record<string, unknown>> | null): env is Envelope<Record<string, unknown>> => {
      if (!env || seen.current.has(env.id)) return false;
      seen.current.add(env.id);
      if (seen.current.size > 5000) seen.current = new Set([...seen.current].slice(-2000));
      return true;
    };

    const open = () => {
      if (stopped) return;
      const s = new EventSource(local ? api(equipment, "stream") : `${BP}${api(equipment, "stream")}`);
      es = s;
      s.onopen = () => {
        attempt = 0;
        setStreamUp(true);
        setStreamEver(true);
        void loadHello();
        if (broken) {
          broken = false;
          void loadCommands();
          void loadRuns();
        }
      };
      s.onerror = () => {
        broken = true;
        setStreamUp(false);
        if (s.readyState !== EventSource.CLOSED || stopped) return;   // CONNECTING 이면 브라우저가 다시 붙는다
        s.close();
        void loadHello();                                              // 401 이면 authLost 로 멈춘다
        const wait = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)];
        attempt += 1;
        retry = setTimeout(open, wait);
      };
      s.addEventListener("state", (ev) => {
        const env = parse(ev) as Envelope<StateData> | null;
        if (!env) return;
        // RF 표시 규칙(W-22) — 명령이 없고 명령 없는 출력도 아니면 Forward·Reflected 0(읽은 값은 *_raw). 화면·추세가 같은 값을 쓴다
        if (env.data?.snapshot) env.data.snapshot = rfDisplaySnap(env.data.snapshot);
        setState((cur) => (newerState(cur, env) ? env : cur));
        const run = env.data.run;
        if (run && Array.isArray(run.blocks)) {
          setRunBlocks({ runId: env.data.runId ?? null, version: run.blocksVersion ?? null, blocks: run.blocks });
        }
        const eb = run?.editBase;
        if (eb && typeof eb.revision === "number" && Array.isArray(eb.blocks)) {
          setEditBase({ runId: env.data.runId ?? null, revision: eb.revision, blocks: eb.blocks });
        }
        const snap = env.data.snapshot, t = Date.parse(env.ts);
        if (snap && Number.isFinite(t)) {
          setTrend((cur) => {
            const last = cur[cur.length - 1];
            if (last && t - last.t < TREND_EVERY_MS && t >= last.t) return cur;
            const v: Record<string, number | null> = {};
            for (const c of trendCols) v[c] = typeof snap[c] === "number" && Number.isFinite(snap[c]) ? (snap[c] as number) : null;
            const keep = cur.filter((p) => p.t > t - TREND_KEEP_MS && p.t < t);
            return [...keep, { t, v }];
          });
        }
      });
      s.addEventListener("hello", (ev) => {
        const env = parse(ev);
        if (!fresh(env)) return;
        void loadHello();
        if (inst && inst !== env.instance) void loadRuns();   // 새 실행이 붙음 — 끝 기록 없이 끊긴 공정을 웹이 닫았다
        inst = env.instance;
      });
      for (const type of FEED_TYPES) {
        s.addEventListener(type, (ev) => {
          const env = parse(ev);
          if (!fresh(env)) return;
          setFeed((cur) => (mainKeep > 0 ? trimFeed([...cur, env], FEED_KEEP, mainKeep, feedIsMain(mainSet.current))
                                          : ch12 ? [...cur, env].slice(-FEED_KEEP)
                                          : trimFeed([...cur, env], FEED_KEEP, ISSUE_KEEP, feedIsIssue)));
          if (type === "run_start" || type === "run_end") void loadRuns();
          if (type === "cmd_result") {
            if (cmdTimer) clearTimeout(cmdTimer);
            cmdTimer = setTimeout(() => void loadCommands(), 300);
          }
        });
      }
    };
    open();
    return () => {
      stopped = true;
      es?.close();
      if (retry) clearTimeout(retry);
      if (cmdTimer) clearTimeout(cmdTimer);
    };
  }, [equipment, authLost, loadHello, loadCommands, loadRuns, api, local, trendCols, mainKeep, ch12]);

  // 묶음을 받으면 기본 보기 줄 기준을 바꾸고 로그 목록을 다시 자른다(묶음 전에 온 줄은 모두 남겨 두었으므로) — mainKeep 이 있을 때만
  useEffect(() => {
    if (mainKeep <= 0) return;
    const kinds = bundle?.eventKinds;
    mainSet.current = Array.isArray(kinds) ? new Set(kinds.filter((k) => k.level === "main").map((k) => `${k.source}|${k.kind}`)) : null;
    setFeed((cur) => trimFeed(cur, FEED_KEEP, mainKeep, feedIsMain(mainSet.current)));
  }, [bundle, mainKeep]);

  /** 명령 보내기 — web: ?wait=10 으로 결과(accepted·rejected·expired)까지 / local: POST 응답 {ok, reason, detail} 이 곧 결과.
   *  챔버K 의 정지(HELD_STOP_KINDS)는 장비가 끊겨 있어도 웹이 맡아 두므로 끝 결과까지 묻는다 — onWait = 아직이면 바로 한 번 */
  const send = useCallback(async (kind: string, args: Record<string, unknown>, label?: string,
                                  onWait?: (r: SendResult) => void): Promise<SendResult> => {
    const id = newId();
    if (local) {
      try {
        const r = await fetch(api(equipment, "command"), {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, kind, args }),
        });
        const b = (await r.json().catch(() => ({}))) as { id?: string; ok?: boolean; reason?: string | null; detail?: string; error?: string };
        if (typeof b.ok !== "boolean") return { ok: false, status: r.status, body: { error: b.error ?? `HTTP ${r.status}` } };
        return { ok: true, status: r.status, body: { id: b.id, status: b.ok ? "accepted" : "rejected",
                                                      reasonCode: b.reason ?? undefined, detail: b.detail ?? "" } };
      } catch {
        return { ok: false, status: 0, body: { error: "network" } };
      }
    }
    const post = async (): Promise<SendResult> => {
      try {
        const r = await fetch(`${api(equipment, "command")}?wait=10`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, kind, args, label }),
        });
        if (r.status === 401) setAuthLost(true);
        return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) };
      } catch {
        return { ok: false, status: 0, body: { error: "network" } };
      }
    };
    const first = await post();
    void loadCommands();
    if (ch12 || !HELD_STOP_KINDS.includes(kind)) return first;
    const last = await followStop(first, post, (r) => onWait?.(r));
    if (last !== first) void loadCommands();
    return last;
  }, [equipment, loadCommands, api, local, ch12]);

  // 장비 설정 버전이 바뀌면 묶음(current)을 다시 — 같은 버전은 한 번만
  const cfgVer = state?.data.configVersion;
  const askedVer = useRef<number | null>(null);
  useEffect(() => {
    if (typeof cfgVer !== "number" || !bundle || bundle.deviceConfigVersion === cfgVer || askedVer.current === cfgVer) return;
    askedVer.current = cfgVer;
    void loadSchema();
  }, [cfgVer, bundle, loadSchema]);

  return { hello, bundle, state, feed, commands, runs, runBlocks, editBase, trend, streamUp, streamEver, offsetMs, error, authLost, send,
           loadSchema, loadRuns };
}
