"use client";

// 챔버K v2 설정(W-5) — 보기는 장비 담당자·관리자, 적용·되돌리기는 관리자(묶음 CONFIG_APPLY·CONFIG_ROLLBACK role admin).
// 설정 버전은 장비별(CHK2 와 CHK2-SIM 따로). /api/ops2/[equipment]/config(GET 보기·POST 적용·되돌리기), /config/[version].
// 지금 값 = 장비가 쓰는 버전(state.configVersion)의 웹 행 — 없으면 묶음 current + 안내. 그보다 큰 resync 행(관리자
// "장비 저장 값으로 기준 다시 읽기" — 장비에 명령 없이 묶음 stored 로 만든 행)이 있으면 그 값이 기준(5-12).
// 대기 중 = 지금보다 새 웹 버전(ack 없음·pending_*)과 state.configPending(idle·restart 대기 키 → 값).
// 편집: 묶음 params 를 group 별로(라벨·단위·형식·범위·enum·pattern·기본값·safety·apply·desc·v1 출처). 비밀값은 보이지도
// 보내지도 않는다, webLocked 는 읽기만, 노트북 덮어쓰기가 정한 키(hello overriddenKeys·ack overriddenKeys)는
// "노트북 덮어쓰기 — 지금 실행 값 X" — 적용 값은 저장 값 기준(덮어쓰기 값을 config 에 넣지 않는다).
// 적용이 거부되면 거부된 키(errors·detail 에 나온 키)를 표시하고 "편집 비우기".
// W-9: 묶음 고르기 = paramGroups label(v11), 표 첫 칸 = label 굵게·키는 아래 작은 회색, 등급 높음·중간·낮음, 적용 시점은 한글만.
// desc 는 보이고 note·v1 출처·원래 적용 시점 이름은 '상세'에서만.
// 웹 검사는 키 하나씩(lib/ops2/configCheck) — 키 사이 규칙(crossRules)은 설명만, 판단은 장비(CONFIG_INVALID errors 그대로).
// W-11(묶음 15): params[].choices(허용 숫자 목록)가 있으면 int 여도 선택 목록 — 값은 숫자로 보낸다. 지금 값이 목록에 없으면
// "목록 밖" 으로 보이고 다른 값을 고르기 전에는 적용을 막는다(조용히 바꾸지 않음). 묶음 고르기 순서 = paramGroups 순서(장비별
// 통신 묶음 comm_plc·comm_mfc·comm_dc·comm_rfpulse·comm_ig·comm), 통신 묶음 위에 "노트북 쪽 설정" 안내 한 줄.
// 이력: 버전 목록 → 하나(changes·ack) → 두 버전 비교.
// W-10a: 배지·오류·주의는 아이콘 + 글자(kit Tag·ErrText·Issue) — 색만으로 뜻을 전하지 않는다. 바꾼 줄은 '바꿈' 배지, 고른 버전은 표시.
import { useCallback, useEffect, useMemo, useState } from "react";
import { showEquipment } from "@/lib/ops2/display";

import {
  AlertOctagon, ChevronRight, DownloadCloud, Eraser, GitCompare, HardDrive, History, Info, PencilLine, RotateCcw, Save, Settings2,
  Shield, ShieldAlert, ShieldCheck,
} from "lucide-react";
import { CONFIG_REASON, checkParamValue, numChoices } from "@/lib/ops2/configCheck";
import { fmtKst } from "@/lib/ops2/time";
import { FS, Btn, Card, ErrText, Issue, SimpleConfirm, Tag, type Notice } from "./kit";
import { DRIFT_TEXT } from "@/lib/ops2/configDrift";
import { reasonLabel, type Bundle, type ParamDef, type Perms, type StateData } from "./types";
import { useChk2Mode } from "./mode";

/** 설정 화면 이름(W-23 — 키 이름 대신) */
const paramLabelOf = (b: Bundle | null, k: string) => b?.params?.find((p) => p.key === k)?.label ?? k;

const SAFETY_TEXT: Record<string, string> = { H: "높음", M: "중간", L: "낮음" };
const TYPE_TEXT: Record<string, string> = { float: "숫자", int: "정수", str: "글", bool: "켜짐·꺼짐", enum: "선택" };

type Version = {
  version: number; kind: string; createdBy: string; createdAt: string; note: string | null; cmdId: string | null;
  ackStatus: string | null; ackAt: string | null; reasonCode: string | null; errors: unknown; appliedKeys: unknown;
  pendingKeys: unknown; overriddenKeys: unknown; changes: unknown; paramValues?: Record<string, unknown>;
};
type Overview = {
  canApply: boolean; canRollback: boolean; deviceVersion: number | null; current: Record<string, unknown> | null;
  base: { version: number; kind: string } | null;            // 지금 값의 행(장비 버전 행 또는 그보다 큰 resync 행)
  overridden: Record<string, unknown>;                        // hello overriddenKeys → 실행 값(모르면 null)
  resyncPending: boolean;
  drift?: { schema: boolean; missing: string[] } | null;      // W-23 F — 프로그램 판이 바뀌어 기준이 묶음과 어긋남(옛 웹 서버는 없음)
  currentRow: { version: number; kind: string; ackStatus: string | null; overriddenKeys: unknown; pendingKeys: unknown } | null;
  statePending: { idle?: Record<string, unknown>; restart?: Record<string, unknown> } | null;
  pending: { version: number; ackStatus: string | null; values: Record<string, unknown> }[];
  webMaxVersion: number | null; versions: Version[];
};
type ApplyResp = {
  version: number | null; cmdId: string | null; waiting?: boolean; action?: string;
  command: { status: string; reasonCode: string | null; detail: string | null } | null; ack: Version | null;
  error?: string; detail?: string; errors?: string[];
};

const APPLY_TEXT: Record<string, string> = {
  live: "바로(공정 중에도)", idle: "공정·히터가 멈춰 있을 때(그 전에는 대기)", restart: "프로그램을 다시 켤 때",
};
const STATUS_TEXT: Record<string, string> = {
  applied: "적용됨", pending_idle: "대기(공정 끝나면)", pending_restart: "대기(재시작 때)", rejected: "거부",
};
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const show = (v: unknown) => (v === undefined ? "—" : v === null ? "null" : typeof v === "string" ? (v === "" ? '""' : v) : JSON.stringify(v));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 칸 글 → 키 형식의 값 */
function parse(p: ParamDef, text: string): unknown {
  if (p.type === "int" || p.type === "float") {
    const t = text.trim();
    return t !== "" && Number.isFinite(Number(t)) ? Number(t) : text;
  }
  return text;
}

function StatusBadge({ s }: { s: string | null }) {
  const kind = !s ? "unknown" : s === "applied" ? "ok" : s === "rejected" ? "alarm" : "wait";
  return <Tag kind={kind}>{s ? STATUS_TEXT[s] ?? s : "응답 없음"}</Tag>;
}

/** 등급 배지 — 높음·중간·낮음(방패 아이콘 모양이 다르다) */
function SafetyBadge({ s, title }: { s?: string; title?: string }) {
  const text = SAFETY_TEXT[s ?? ""] ?? s ?? "-";
  return s === "H" ? <Tag kind="alarmSolid" icon={ShieldAlert} title={title}>{text}</Tag>
    : s === "M" ? <Tag kind="warn" icon={Shield} title={title}>{text}</Tag>
    : <Tag kind="muted" icon={ShieldCheck} title={title}>{text}</Tag>;
}

function ParamInput({ p, value, onChange, readOnly, error }: {
  p: ParamDef; value: unknown; onChange: (v: unknown) => void; readOnly: boolean; error: string | null;
}) {
  const cls = `rounded-md border px-1.5 py-0.5 ${FS.small} disabled:bg-[#F5F6F8] disabled:text-[#5B6470] ${error ? "border-[#B42318] bg-[#FEE4E2]" : "border-[#D9DDE3]"}`;
  if (p.type === "bool") {
    return (
      <select disabled={readOnly} value={value === true ? "true" : value === false ? "false" : ""} className={cls}
        onChange={(e) => onChange(e.target.value === "true")}>
        <option value="true">true</option><option value="false">false</option>
      </select>
    );
  }
  const choices = numChoices(p);
  if (choices && (p.type === "int" || p.type === "float")) {
    // 허용 숫자 목록 — 값은 숫자 그대로. 목록에 없는 지금 값은 지우지 않고 "목록 밖" 항목으로 보인다
    const out = typeof value === "number" && choices.includes(value) ? null : value;
    return (
      <select disabled={readOnly} value={value === undefined || value === null ? "" : String(value)} className={`${cls} tabular-nums`}
        onChange={(e) => onChange(Number(e.target.value))}>
        {out !== null && <option value={out === undefined ? "" : String(out)} disabled>{show(out)} (목록 밖)</option>}
        {choices.map((x) => <option key={x} value={String(x)}>{x}</option>)}
      </select>
    );
  }
  if (p.type === "enum") {
    return (
      <select disabled={readOnly} value={String(value ?? "")} className={cls} onChange={(e) => onChange(e.target.value)}>
        {(p.enum ?? []).map((x) => <option key={String(x)} value={String(x)}>{p.enumLabels?.[String(x)] ?? String(x)}</option>)}
      </select>
    );
  }
  return (
    <input disabled={readOnly} value={value === undefined || value === null ? "" : String(value)}
      inputMode={p.type === "str" ? "text" : "decimal"} onChange={(e) => onChange(parse(p, e.target.value))}
      className={`${cls} ${p.type === "str" ? "w-48" : "w-28 tabular-nums"}`} />
  );
}

function VersionDetail({ v }: { v: Version }) {
  const ch = Array.isArray(v.changes) ? (v.changes as { key: string; old: unknown; new: unknown }[]) : [];
  const errs = arr(v.errors);
  return (
    <div className={`space-y-1.5 rounded-[10px] bg-[#F5F6F8] p-2 ${FS.small}`}>
      <p className="text-[#5B6470]">
        버전 <b>{v.version}</b> · {v.kind} · {v.createdBy} · {fmtKst(v.createdAt)} · <StatusBadge s={v.ackStatus} />
        {v.reasonCode && <ErrText className="ml-1">{CONFIG_REASON[v.reasonCode] ?? v.reasonCode}</ErrText>}
        {v.note && <span className="ml-1 text-[#5B6470]">· 메모 {v.note}</span>}
      </p>
      {errs.length > 0 && <ul className="space-y-0.5">{errs.map((e, i) => <li key={i}><ErrText>{e}</ErrText></li>)}</ul>}
      {[["바로 적용", arr(v.appliedKeys)], ["대기", arr(v.pendingKeys)], ["노트북 덮어쓰기가 이김", arr(v.overriddenKeys)]]
        .filter(([, l]) => (l as string[]).length).map(([t, l]) => (
          <p key={t as string} className="text-[#5B6470]">{t as string}: <span className="font-mono">{(l as string[]).join(", ")}</span></p>
        ))}
      {ch.length ? (
        <table className="w-full"><thead><tr className="text-left text-[#5B6470]"><th className="pr-2 font-medium">키</th><th className="pr-2 font-medium">전</th><th className="font-medium">후</th></tr></thead>
          <tbody>{ch.map((c, i) => (
            <tr key={i} className="border-t border-[#E3E6EA]"><td className="pr-2 font-mono">{c.key}</td><td className="pr-2 text-[#5B6470]">{show(c.old)}</td><td className="font-semibold">{show(c.new)}</td></tr>
          ))}</tbody></table>
      ) : <p className="text-[#5B6470]">바뀐 키 기록 없음{v.kind === "import" ? "(처음 가져온 장비 값)" : ""}</p>}
    </div>
  );
}

export default function Chk2Config({ equipment, bundle, st, perms, connected, reloadSchema, notify, startOpen = false, plainHead = false, term, keyInDetail = false, valueText, onlyKeys }: {
  equipment: string; bundle: Bundle | null; st: StateData | null; perms: Perms | null; connected: boolean;
  reloadSchema: () => Promise<void>; notify: (n: Omit<Notice, "id" | "at">) => void;
  startOpen?: boolean;     // W-15 챔버K — 탭을 열면 바로 펼침(기본: 접힘, 지금 동작)
  plainHead?: boolean;     // W-15 챔버K — 맨 위 한 줄 "설정 버전 n · 바꾼 값은 관리자가 적용합니다"(기본: 없음)
  term?: (t: string) => string;   // W-19 CH1&2 — 설정 이름·설명을 용어표 말로(기본: 묶음 글 그대로 — 챔버K 그대로)
  keyInDetail?: boolean;          // W-19 CH1&2 — 설정 키(대문자 이름) 줄을 상세 보기에서만(기본: 늘 — 챔버K 그대로)
  onlyKeys?: string[];            // W-21 챔버K 장비 설정 서랍 — 이 키만 편집 표에 보인다(적용·검사·확인창·기록은 그대로). 기본: 모든 키
  valueText?: (key: string, v: unknown) => string | null;   // W-19 CH1&2 — 지금 값·기본값 칸의 보이는 글(null 이면 원래 표시, 기본: 없음 — 챔버K 그대로)
}) {
  const { detail, chkWords: ck } = useChk2Mode();        // ck = 챔버K 문구(W-23 E2) — 챔버12 는 예전 글 그대로
  const [open, setOpen] = useState(startOpen);
  const [tab, setTab] = useState<"edit" | "history">("edit");
  const [ov, setOv] = useState<Overview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, unknown>>({});
  const [group, setGroup] = useState<string>("process");
  const [q, setQ] = useState("");
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [ask, setAsk] = useState<"apply" | "rollback" | "resync" | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [lastResult, setLastResult] = useState<ApplyResp | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  const [picked, setPicked] = useState<Version | null>(null);
  const [cmp, setCmp] = useState<[number | null, number | null]>([null, null]);
  const [cmpRows, setCmpRows] = useState<[Version, Version] | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/ops2/${encodeURIComponent(equipment)}/config?limit=100`, { cache: "no-store" }).catch(() => null);
    if (!r) return setErr("웹 서버에 닿지 않습니다");
    if (r.status === 403) return setErr("설정은 장비 담당자·관리자만 볼 수 있습니다");
    if (!r.ok) return setErr(`설정을 읽지 못했습니다(${r.status})`);
    setErr(null);
    setOv(await r.json());
  }, [equipment]);
  const cfgVer = st?.configVersion;
  const pendKey = JSON.stringify(st?.configPending ?? null);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [open, load, cfgVer, pendKey]);

  const fetchVersion = useCallback(async (v: number): Promise<Version | null> => {
    const r = await fetch(`/api/ops2/${encodeURIComponent(equipment)}/config/${v}`, { cache: "no-store" }).catch(() => null);
    return r?.ok ? (await r.json()).version : null;
  }, [equipment]);
  useEffect(() => {
    if (pick === null) return;
    let off = false;
    void fetchVersion(pick).then((v) => { if (!off) setPicked(v); });
    return () => { off = true; };
  }, [pick, fetchVersion]);
  useEffect(() => {
    const [a, b] = cmp;
    if (a === null || b === null) return;
    let off = false;
    void Promise.all([fetchVersion(a), fetchVersion(b)]).then(([x, y]) => { if (!off && x && y) setCmpRows([x, y]); });
    return () => { off = true; };
  }, [cmp, fetchVersion]);

  // 아무 동작도 하지 않는 설정(묶음 25 unused — W-25 C2)은 상세 보기에서만('쓰지 않음' 표시). 그 밖의 묶음(챔버12·옛 장비)은 unused 가 없어 그대로
  const params = useMemo(() => (bundle?.params ?? []).filter((p) => p.scope !== "secret" && (detail || !p.unused)), [bundle, detail]);
  // 묶음 고르기 순서 = 묶음 paramGroups 순서(v15 — 장비별 통신 묶음이 장비 순서대로), 거기 없는 묶음은 뒤에 나온 순서대로
  const groups = useMemo(() => {
    const have = [...new Set(params.map((p) => p.group ?? "기타"))];
    const order = (bundle?.paramGroups ?? []).map((g) => g.key).filter((k) => have.includes(k));
    return [...order, ...have.filter((g) => !order.includes(g))];
  }, [params, bundle]);
  // 고른 묶음이 이 장비에 없으면(기본 "process" — 인라인 스퍼터에는 없음) 첫 묶음. 있으면 그대로(챔버K·챔버12 는 "process" 가 있어 바뀌지 않음)
  const curGroup = groups.includes(group) ? group : groups[0] ?? group;
  const nowVal = (p: ParamDef) => (ov?.current ? ov.current[p.key] : p.current);
  const changed = Object.keys(edits).filter((k) => {
    const p = params.find((x) => x.key === k);
    return p && !same(edits[k], nowVal(p));
  });
  const errors = Object.fromEntries(changed.map((k) => [k, checkParamValue(params.find((x) => x.key === k)!, edits[k])]));
  // 허용 숫자 목록 밖(옛 설정의 MFC_BAUD 1200 등) — 바꾸지 않은 키도 오류로 보이고 적용을 막는다(장비가 버전 전체를 거부한다)
  const listErrors: Record<string, string> = {};
  for (const p of params) {
    if (changed.includes(p.key) || !numChoices(p)) continue;
    const v = nowVal(p);
    const e = v === undefined ? null : checkParamValue(p, v);
    if (e) listErrors[p.key] = e;
  }
  const bad = [...changed.filter((k) => errors[k]), ...Object.keys(listErrors)];
  const canApply = !!ov?.canApply && connected;
  const readOnly = !ov?.canApply;
  const idleP = ov?.statePending?.idle ?? {}, restartP = ov?.statePending?.restart ?? {};
  const overridden = new Set([...arr(ov?.currentRow?.overriddenKeys), ...Object.keys(ov?.overridden ?? {})]);
  // 마지막 적용이 거부됐으면 그 오류 글에 나온 키
  const rejected = useMemo(() => {
    const r = lastResult;
    if (!r || r.action !== "apply" || !(r.ack?.ackStatus === "rejected" || r.command?.status === "rejected")) return new Set<string>();
    const text = [...arr(r.ack?.errors), r.command?.detail ?? ""].join(" ");
    const keys = params.map((p) => p.key).filter((k) => new RegExp(`(^|[^A-Z0-9_])${k}([^A-Z0-9_]|$)`).test(text));
    // 키 사이 규칙 오류는 "[X08] MAX < START" 처럼 규칙 id 만 — 묶음 crossRules 의 키로
    for (const m of text.matchAll(/\[([A-Z]+\d+)\]/g)) keys.push(...(bundle?.crossRules?.find((c) => c.id === m[1])?.keys ?? []));
    return new Set(keys);
  }, [lastResult, params, bundle]);
  const pendingWeb = new Map<string, number[]>();
  for (const pv of ov?.pending ?? []) {
    for (const p of params) if (ov?.current && !same(pv.values?.[p.key], ov.current[p.key])) {
      pendingWeb.set(p.key, [...(pendingWeb.get(p.key) ?? []), pv.version]);
    }
  }
  const busyNow = !!st && (bundle?.states?.find((s) => s.name === st.procState)?.kind === "active" || !!st.heaterRecipe);

  const shown = params.filter((p) => {
    if (onlyKeys) return onlyKeys.includes(p.key);
    if (onlyChanged) return changed.includes(p.key);
    if (q.trim()) {
      const t = q.trim().toLowerCase();
      return p.key.toLowerCase().includes(t) || (p.label ?? "").toLowerCase().includes(t);
    }
    return (p.group ?? "기타") === curGroup;
  });
  const rules = (bundle?.crossRules ?? []).filter((r) => r.keys.some((k) => changed.includes(k)));

  const post = async (body: Record<string, unknown>) => {
    setBusy(true);
    const r = await fetch(`/api/ops2/${encodeURIComponent(equipment)}/config?wait=12`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }).catch(() => null);
    setBusy(false);
    const b: ApplyResp = r ? await r.json().catch(() => ({})) : { error: "network" } as ApplyResp;
    b.action = String(body.action);
    setLastResult(b);
    const what = { apply: "적용", rollback: "되돌리기", resync: "기준 다시 읽기" }[String(body.action)] ?? "";
    if (!r || !r.ok) {
      notify({ tone: "bad", title: `설정 ${what}: 보내지 못함`, text: `${b.error ?? `HTTP ${r?.status}`}${b.detail ? ` · ${b.detail}` : ""}` });
      return;
    }
    if (body.action === "resync") {
      notify(b.ack ? (ck ? { tone: "ok", title: `설정 기준 v${b.ack.version}: 노트북 프로그램 설정을 다시 받음`, text: "다음 적용은 이 값 위에 만듭니다. 장비와는 통신하지 않았습니다." }
        : { tone: "ok", title: `설정 기준 v${b.ack.version}: 장비 저장 값으로 다시 읽음`, text: "다음 적용은 이 값 위에 만듭니다(장비에는 보내지 않음)" })
        : { tone: "warn", title: "설정 기준 다시 읽기: 장비 정의를 기다리는 중", text: "장비가 다음에 연락하면 만들어집니다(1분 안)" });
      await load();
      return;
    }
    const a = b.ack, c = b.command;
    const reason = a?.reasonCode ?? c?.reasonCode ?? null;
    if (a?.ackStatus && a.ackStatus !== "rejected") {
      notify({ tone: a.ackStatus === "applied" ? "ok" : "warn", title: `설정 버전 ${a.version}: ${STATUS_TEXT[a.ackStatus] ?? a.ackStatus}`,
               text: [arr(a.appliedKeys).length && `바로 적용 ${arr(a.appliedKeys).length}`, arr(a.pendingKeys).length && `대기 ${arr(a.pendingKeys).join(", ")}`,
                      arr(a.overriddenKeys).length && `노트북 덮어쓰기가 이김 ${arr(a.overriddenKeys).join(", ")}`].filter(Boolean).join(" · ") || undefined });
      setEdits({});
    } else if (a?.ackStatus === "rejected" || c?.status === "rejected") {
      notify({ tone: "bad", title: `설정 버전 ${b.version ?? "-"}: 거부`,
               text: `${reason ? CONFIG_REASON[reason] ?? reasonLabel(bundle, reason) : ""}${reason ? ` (${reason})` : ""}${arr(a?.errors).length ? ` — ${arr(a?.errors).slice(0, 3).join(" / ")}` : c?.detail ? ` — ${c.detail}` : ""}` });
    } else {
      notify({ tone: "warn", title: `설정 버전 ${b.version ?? "-"}: 결과를 기다리는 중`, text: `명령 ${c?.status ?? "-"}. 이력에서 확인하세요` });
    }
    await load();
    await reloadSchema();
  };

  if (!perms?.canOperate) return null;           // 보기는 담당자·관리자만(서버도 403)

  return (
    <Card title={<><Settings2 size={15} /> 설정</>}
      right={
        <span className="flex items-center gap-1.5">
          {open && (
            <span className="flex rounded-[10px] bg-[#EEF0F3] p-0.5">
              {([["edit", "편집"], ["history", "이력"]] as const).map(([k, l]) => (
                <button key={k} onClick={() => setTab(k)}
                  className={`rounded-lg px-2.5 py-1 ${FS.body} font-semibold ${tab === k ? "bg-white text-[#1B1F24] shadow-sm" : "text-[#5B6470]"}`}>{l}</button>
              ))}
            </span>
          )}
          <button onClick={() => setOpen((o) => !o)} className={`rounded-lg px-2 py-1 ${FS.small} font-semibold text-[#1D4ED8] hover:bg-[#E8EEFC]`}>
            {open ? "접기" : "열기"}
          </button>
        </span>
      }>
      {!open ? (
        <p className={`${FS.small} text-[#5B6470]`}>장비 설정 버전 v{st?.configVersion ?? "-"}
          {st?.configPending && ` · 대기 중 ${Object.keys(st.configPending.idle ?? {}).length + Object.keys(st.configPending.restart ?? {}).length}개 키`}
          {" "}· 장비별 버전({ck ? "CHK·CHK-SIM" : "CHK2·CHK2-SIM"} 따로) · 적용·되돌리기는 관리자</p>
      ) : err ? <p className={`${FS.body}`}><ErrText>{err}</ErrText></p> : !ov ? <p className={`${FS.body} text-[#5B6470]`}>읽는 중…</p> : (
        <div className="space-y-2">
          {plainHead && (
            <p className={`${FS.body} text-[#5B6470]`}>
              설정 버전 <b className="text-[#1B1F24]">{ov.deviceVersion ?? st?.configVersion ?? "-"}</b> · 바꾼 값은 관리자가 적용합니다
            </p>
          )}
          <div className={`flex flex-wrap items-center gap-2 ${FS.small} text-[#5B6470]`}>
            <span>장비 버전 <b className="text-[#1B1F24]">v{ov.deviceVersion ?? "-"}</b>{detail && ov.currentRow && ` (${ov.currentRow.kind})`}</span>
            {ov.base && ov.base.version !== ov.deviceVersion && (
              <Tag kind="info" title="장비에 보내지 않은 기준이며 다음 적용이 이 값 위에 만들어진다">
                기준 v{ov.base.version}({ck ? "노트북 프로그램 설정" : "장비 저장 값"}{detail ? ` · ${ov.base.kind}` : ""})
              </Tag>
            )}
            <span>웹 최대 v{ov.webMaxVersion ?? "-"}</span>
            {ov.pending.length > 0 && <Tag kind="wait">대기 중 웹 버전 {ov.pending.map((p) => `v${p.version}(${p.ackStatus ? STATUS_TEXT[p.ackStatus] ?? p.ackStatus : "응답 없음"})`).join(", ")}</Tag>}
            {(Object.keys(idleP).length > 0 || Object.keys(restartP).length > 0) && (
              <Tag kind="wait">장비 대기 키 — 공정 끝나면 {Object.keys(idleP).length} · 재시작 때 {Object.keys(restartP).length}</Tag>
            )}
            {!ov.canApply && <Tag kind="lock">보기만 가능(적용은 관리자)</Tag>}
            {Object.keys(ov.overridden ?? {}).length > 0 && (
              <Tag kind="info" title={ck ? Object.keys(ov.overridden).map((k) => paramLabelOf(bundle, k)).join(", ") : Object.keys(ov.overridden).join(", ")}>
                노트북 설정 파일이 정한 값 {Object.keys(ov.overridden).length}개
                {detail && <span className="ml-1 font-mono font-normal">{Object.keys(ov.overridden).join(", ")}</span>}
              </Tag>
            )}
            <span className="ml-auto flex gap-1.5">
              {ov.canApply && (
                <button disabled={!connected || busy || ov.resyncPending} onClick={() => setAsk("resync")}
                  title={ck ? "PLC·MFC 등 장비와는 통신하지 않고, 노트북 프로그램이 갖고 있는 설정 값으로 다음 적용의 기준을 다시 만듭니다."
                    : "장비에 명령을 보내지 않고, 장비에 저장된 값으로 다음 적용의 기준을 다시 만든다"}
                  className={`flex items-center gap-1 rounded-[10px] border border-[#D9DDE3] px-2.5 py-1 ${FS.body} font-semibold text-[#1B1F24] hover:bg-[#F5F6F8] disabled:opacity-40`}>
                  <DownloadCloud size={13} /> {ck ? (ov.resyncPending ? "다시 받는 중…" : "노트북 프로그램 설정 다시 받기")
                    : (ov.resyncPending ? "기준 다시 읽는 중…" : "장비 저장 값으로 기준 다시 읽기")}
                </button>
              )}
              {ov.canRollback && (
                <button disabled={!connected || busy} onClick={() => setAsk("rollback")}
                  className={`flex items-center gap-1 rounded-[10px] border border-[#D9DDE3] px-2.5 py-1 ${FS.body} font-semibold text-[#1B1F24] hover:bg-[#F5F6F8] disabled:opacity-40`}>
                  <RotateCcw size={13} /> 이전 버전으로 되돌리기
                </button>
              )}
            </span>
          </div>
          {ov.drift ? (
            // 프로그램 판이 바뀌어 기준이 어긋남(W-23 F, 챔버K) — 적용·되돌리기가 답을 기다리는 동안은 자동으로 만들지 않아 여기서 다시 받는다
            <Issue level="warn">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>{DRIFT_TEXT}. 지금 값은 노트북 프로그램이 보낸 값입니다.</span>
                {ov.canApply && (
                  <Btn size="sm" lock={!connected ? "장비 연결이 끊겼습니다" : busy || ov.resyncPending ? "다시 받는 중" : null} onClick={() => setAsk("resync")}>
                    <DownloadCloud size={13} /> 노트북 프로그램 설정 다시 받기
                  </Btn>
                )}
                {detail && <span className="font-mono text-[12px]">{ov.drift.schema ? "paramSchemaHash 다름" : ""}{ov.drift.missing.length ? ` 없는 키 ${ov.drift.missing.join(", ")}` : ""}</span>}
              </span>
            </Issue>
          ) : !ov.current && (
            <Issue level="warn">
              장비 버전 v{ov.deviceVersion ?? "-"} 의 값이 웹에 없습니다(노트북에서 생긴 버전 등) — 장비가 지금 쓰는 값을 보여 줍니다. 적용하려면 먼저 되돌리기나 장비 확인.
            </Issue>
          )}

          {tab === "edit" ? (
            <>
              <div className={`flex flex-wrap items-center gap-2 ${FS.small}`}>
                {!onlyKeys && (<>
                <select value={curGroup} onChange={(e) => { setGroup(e.target.value); setQ(""); setOnlyChanged(false); }}
                  className="rounded-md border border-[#D9DDE3] px-1 py-0.5">
                  {groups.map((g) => (
                    <option key={g} value={g}>
                      {bundle?.paramGroups?.find((x) => x.key === g)?.label ?? g} ({params.filter((p) => (p.group ?? "기타") === g).length})
                    </option>
                  ))}
                </select>
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="키·라벨 찾기" className="w-40 rounded-md border border-[#D9DDE3] px-1.5 py-0.5" />
                </>)}
                <label className="flex items-center gap-1"><input type="checkbox" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} /> 바꾼 것만({changed.length})</label>
                {busyNow && <Tag kind="warn" className={ck ? "!whitespace-normal" : ""}>공정·히터 운전 중이라 등급 높음 값은 장비가 거부하고, 멈춰 있을 때 적용하는 값은 끝난 뒤 적용</Tag>}
                <span className="ml-auto flex items-center gap-1.5">
                  {changed.length > 0 && <button onClick={() => setEdits({})} className="px-1 text-[#5B6470] underline">되돌림</button>}
                  {ov.canApply && (
                    <button disabled={!canApply || busy || !changed.length || bad.length > 0 || !ov.current}
                      title={bad.length ? `웹 검사 오류 ${bad.length}개` : !connected ? "장비 끊김" : undefined}
                      onClick={() => setAsk("apply")}
                      className={`flex items-center gap-1 rounded-[10px] bg-[#1D4ED8] px-2.5 py-1.5 ${FS.body} font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-40`}>
                      <Save size={13} /> 적용({changed.length})
                    </button>
                  )}
                </span>
              </div>
              {!onlyChanged && !q.trim() && /^comm(_|$)/.test(curGroup) && (
                <p className={`flex items-start gap-1.5 rounded-lg bg-[#EEF3FF] px-2 py-1.5 ${FS.small} text-[#1D4ED8]`}>
                  <Info size={14} className="mt-px shrink-0" aria-hidden />
                  여기 값은 노트북 쪽 설정입니다. 장비 쪽도 같은 값이어야 하고, 프로그램을 다시 켜야 적용됩니다.
                </p>
              )}
              {Object.keys(listErrors).length > 0 && (
                <Issue level="warn">
                  지금 값이 허용값 목록에 없는 키가 있습니다({Object.keys(listErrors).join(", ")}) — 목록에서 값을 골라야 적용할 수 있습니다.
                </Issue>
              )}
              <div className="overflow-x-auto rounded-[10px] border border-[#E3E6EA]">
                <table className={`min-w-full ${FS.small}`}>
                  <thead className="bg-[#F5F6F8] text-[#5B6470]">
                    <tr>{["키", "지금 값", "새 값", "형식·범위", "기본값", "등급·적용", "설명"].map((h) => <th key={h} className="px-2 py-1.5 text-left font-semibold">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {shown.map((p) => {
                      const v = p.key in edits ? edits[p.key] : nowVal(p);
                      const e = changed.includes(p.key) ? errors[p.key] : listErrors[p.key] ?? null;
                      const choices = numChoices(p);
                      const range = choices ? "" : p.type === "int" || p.type === "float" ? `${p.min ?? ""}~${p.max ?? ""}` : "";
                      return (
                        <tr key={p.key} className={`border-t border-[#E3E6EA] align-top ${rejected.has(p.key) ? "bg-[#FEE4E2]/60" : changed.includes(p.key) ? "bg-[#E8EEFC]/40" : ""}`}>
                          <td className="px-2 py-1.5">
                            <p className={`${FS.body} font-bold text-[#1B1F24]`}>{p.label ? (term ? term(p.label) : p.label) : p.key}</p>
                            {(!keyInDetail || detail) && <p className={`font-mono ${FS.small} text-[#5B6470]`}>{p.key}</p>}
                            <span className="flex flex-wrap gap-0.5">
                              {p.webLocked && <Tag kind="lock">노트북 설정 파일로만</Tag>}
                              {p.unused && <Tag kind="info" title="프로그램이 이 값을 쓰지 않습니다. 저장된 설정이 깨지지 않게 남겨 둔 설정입니다.">쓰지 않음</Tag>}
                              {overridden.has(p.key) && (
                                <Tag kind="info" title="노트북 local_override.json 이 정한 키라 웹 적용 값은 저장 값 기준이고 실행은 덮어쓰기 값">
                                  노트북 덮어쓰기 — 지금 실행 값 {ov.overridden && p.key in ov.overridden && ov.overridden[p.key] !== null ? show(ov.overridden[p.key]) : "?"}
                                </Tag>
                              )}
                              {rejected.has(p.key) && <Tag kind="alarmSolid">거부됨</Tag>}
                              {listErrors[p.key] && <Tag kind="alarm" title="지금 값이 허용값 목록에 없어 다른 값을 골라야 적용할 수 있다">목록 밖</Tag>}
                              {!rejected.has(p.key) && changed.includes(p.key) && <Tag kind="info" icon={PencilLine}>바꿈</Tag>}
                              {p.key in idleP && <Tag kind="wait" title={`대기 값 ${show(idleP[p.key])}`}>대기(공정 끝나면) → {show(idleP[p.key])}</Tag>}
                              {p.key in restartP && <Tag kind="wait" title={`대기 값 ${show(restartP[p.key])}`}>대기(재시작) → {show(restartP[p.key])}</Tag>}
                              {pendingWeb.has(p.key) && <Tag kind="wait">웹 v{pendingWeb.get(p.key)!.join("·v")} 에서 바뀜</Tag>}
                            </span>
                          </td>
                          <td className="px-2 py-1.5 tabular-nums text-[#1B1F24]">
                            {valueText?.(p.key, nowVal(p)) ?? (typeof nowVal(p) === "string" && p.enumLabels?.[nowVal(p) as string] ? p.enumLabels[nowVal(p) as string] : show(nowVal(p)))}
                            {p.unit && <span className="text-[#5B6470]"> {p.unit}</span>}
                          </td>
                          <td className="px-2 py-1.5">
                            <ParamInput p={p} value={v} readOnly={readOnly || !!p.webLocked} error={e}
                              onChange={(x) => setEdits((m) => ({ ...m, [p.key]: x }))} />
                            {e && <p className="mt-0.5"><ErrText>{e}</ErrText></p>}
                          </td>
                          <td className="px-2 py-1.5 text-[#5B6470]">
                            {detail ? p.type : TYPE_TEXT[p.type ?? ""] ?? p.type}{range && ` · ${range}`}{p.unit && ` ${p.unit}`}
                            {choices && <p className={`${FS.small} tabular-nums`}>{choices.join(" · ")}</p>}
                            {p.enum && <p className={`${FS.small}`}>{p.enum.map((x) => p.enumLabels?.[String(x)] ?? String(x)).join(" · ")}</p>}
                            {p.pattern && <p className={`font-mono ${FS.small}`}>/{p.pattern}/</p>}
                          </td>
                          <td className="px-2 py-1.5 tabular-nums text-[#5B6470]">{valueText?.(p.key, p.default) ?? show(p.default)}</td>
                          <td className="px-2 py-1.5">
                            <SafetyBadge s={p.safety} title={p.safety === "H" ? "공정 중 변경 금지·관리자 전용" : undefined} />
                            <p className={`mt-0.5 ${FS.small} text-[#5B6470]`}>{APPLY_TEXT[p.apply ?? ""] ?? p.apply}</p>
                            {detail && <p className={`font-mono ${FS.small} text-[#8A929D]`}>{p.safety} · {p.apply}</p>}
                          </td>
                          <td className="max-w-xs px-2 py-1.5 text-[#5B6470]">
                            {term && p.desc ? term(p.desc) : p.desc}{detail && p.note && <p className={`${FS.small} text-[#5B6470]`}>{p.note}</p>}
                            {detail && p.v1Source && <p className={`${FS.small} text-[#5B6470]`}>v1 {p.v1Key ?? ""} · {p.v1Source}</p>}
                          </td>
                        </tr>
                      );
                    })}
                    {!shown.length && <tr><td colSpan={7} className="p-3 text-center text-[#5B6470]">해당 키 없음</td></tr>}
                  </tbody>
                </table>
              </div>
              {rules.length > 0 && (
                <div className={`rounded-lg bg-[#F5F6F8] p-2 ${FS.small} text-[#5B6470]`}>
                  <p className="font-semibold">바꾼 키가 걸린 키 사이 규칙(판단은 장비가 하며 어기면 CONFIG_INVALID)</p>
                  <ul className="list-disc pl-4">{rules.map((r) => <li key={r.id}><span className="font-mono">{r.id}</span> {r.desc} <span className="text-[#5B6470]">({r.keys.join(", ")})</span></li>)}</ul>
                </div>
              )}
              {lastResult?.action === "apply" && (lastResult.ack?.ackStatus === "rejected" || lastResult.command?.status === "rejected") && (
                <div className={`rounded-lg bg-[#FEE4E2] p-2 ${FS.small} text-[#B42318]`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="flex items-center gap-1 font-semibold">
                      <AlertOctagon size={13} className="shrink-0" aria-hidden /> 버전 {lastResult.version ?? "-"} 거부 — {(() => { const rc = lastResult.ack?.reasonCode ?? lastResult.command?.reasonCode; return rc ? `${CONFIG_REASON[rc] ?? reasonLabel(bundle, rc)} (${rc})` : ""; })()}
                    </p>
                    <span>거부된 키: {rejected.size ? <span className="font-mono">{[...rejected].join(", ")}</span> : "오류 글에 키 이름 없음"}</span>
                    <button onClick={() => { setEdits({}); setLastResult(null); }}
                      className="ml-auto flex items-center gap-1 rounded-lg border border-[#B42318] bg-white px-2 py-0.5 font-semibold text-[#B42318] hover:bg-[#FEE4E2]">
                      <Eraser size={12} /> 편집 비우기
                    </button>
                  </div>
                  <p className="mt-0.5 text-[#B42318]">편집한 값은 그대로 남아 있습니다 — 고쳐서 다시 적용하거나 편집 비우기({changed.length}개 키).</p>
                  {arr(lastResult.ack?.errors).length > 0 && <ul className="list-disc pl-4">{arr(lastResult.ack?.errors).map((x, i) => <li key={i}>{x}</li>)}</ul>}
                  {!arr(lastResult.ack?.errors).length && lastResult.command?.detail && <p>{lastResult.command.detail}</p>}
                </div>
              )}
            </>
          ) : (
            <div className="grid gap-3 xl:grid-cols-2">
              <div className="space-y-1.5">
                <div className={`flex items-center gap-2 ${FS.small} text-[#5B6470]`}>
                  <History size={13} /> 버전 {ov.versions.length}개(새것부터)
                  <span className="ml-auto flex items-center gap-1"><GitCompare size={12} /> 비교
                    {[0, 1].map((i) => (
                      <select key={i} value={cmp[i] ?? ""} className="rounded-md border border-[#D9DDE3] px-1 py-0.5"
                        onChange={(e) => setCmp((c) => { const n = [...c] as [number | null, number | null]; n[i] = e.target.value === "" ? null : Number(e.target.value); return n; })}>
                        <option value="">v?</option>
                        {ov.versions.map((v) => <option key={v.version} value={v.version}>v{v.version}</option>)}
                      </select>
                    ))}
                  </span>
                </div>
                <div className="max-h-[480px] overflow-y-auto rounded-[10px] border border-[#E3E6EA]">
                  <table className={`min-w-full ${FS.small}`}>
                    <thead className="bg-[#F5F6F8] text-[#5B6470]"><tr>{["버전", "종류", "누가", "언제", "상태", "사유", "바뀐 키", "메모"].map((h) => <th key={h} className="px-2 py-1.5 text-left font-semibold">{h}</th>)}</tr></thead>
                    <tbody>
                      {ov.versions.map((v) => (
                        <tr key={v.version} onClick={() => setPick(v.version)}
                          aria-selected={pick === v.version}
                          className={`cursor-pointer border-t border-[#E3E6EA] hover:bg-[#E8EEFC]/40 ${pick === v.version ? "bg-[#E8EEFC]/60" : ""}`}>
                          <td className="whitespace-nowrap px-2 py-1 font-semibold">
                            {pick === v.version && <ChevronRight size={11} className="-ml-1 inline" aria-label="보는 버전" />}
                            v{v.version}{v.version === ov.deviceVersion && <Tag kind="muted" icon={HardDrive} className="ml-1">장비</Tag>}
                          </td>
                          <td className="px-2 py-1 text-[#5B6470]">{v.kind}</td>
                          <td className="px-2 py-1 text-[#5B6470]">{v.createdBy}</td>
                          <td className="px-2 py-1 tabular-nums text-[#5B6470]">{fmtKst(v.createdAt)}</td>
                          <td className="whitespace-nowrap px-2 py-1"><StatusBadge s={v.ackStatus} /></td>
                          <td className="px-2 py-1">{v.reasonCode ? <ErrText>{v.reasonCode}</ErrText> : ""}</td>
                          <td className="px-2 py-1 tabular-nums">{Array.isArray(v.changes) ? v.changes.length : "-"}</td>
                          <td className="px-2 py-1 text-[#5B6470]">{v.note ?? ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="space-y-2">
                {picked ? <VersionDetail v={picked} /> : <p className={`${FS.small} text-[#5B6470]`}>버전을 누르면 바뀐 키(전 → 후)와 장비 결과</p>}
                {cmpRows && (
                  <div className={`rounded-[10px] border border-[#E3E6EA] p-2 ${FS.small}`}>
                    <p className="mb-1 font-semibold text-[#1B1F24]">v{cmpRows[0].version} ↔ v{cmpRows[1].version} 다른 키</p>
                    {(() => {
                      const a = cmpRows[0].paramValues ?? {}, b = cmpRows[1].paramValues ?? {};
                      const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !same(a[k], b[k])).sort();
                      return keys.length ? (
                        <table className="w-full"><thead><tr className="text-left text-[#5B6470]"><th className="pr-2 font-medium">키</th><th className="pr-2 font-medium">v{cmpRows[0].version}</th><th className="font-medium">v{cmpRows[1].version}</th></tr></thead>
                          <tbody>{keys.map((k) => <tr key={k} className="border-t border-[#E3E6EA]"><td className="pr-2 font-mono">{k}</td><td className="pr-2">{show(a[k])}</td><td>{show(b[k])}</td></tr>)}</tbody></table>
                      ) : <p className="text-[#5B6470]">값이 같음</p>;
                    })()}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {ask === "apply" && ov && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-[12px] bg-white p-4">
            <p className={`${FS.card} font-bold text-[#1B1F24]`}>설정 적용 확인 — 장비 {showEquipment(equipment)}</p>
            <p className={`mt-1 ${FS.body} text-[#5B6470]`}>지금 v{ov.deviceVersion} → 새 버전 v{Math.max(ov.webMaxVersion ?? 0, ov.deviceVersion ?? 0) + 1} · 바뀐 키 {changed.length}개(비밀값은 보내지 않음)</p>
            <table className={`mt-2 w-full ${FS.small}`}>
              <thead><tr className="text-left text-[#5B6470]"><th className="pr-2 font-medium">키</th><th className="pr-2 font-medium">전 → 새</th><th className="font-medium">등급·적용</th></tr></thead>
              <tbody>{changed.map((k) => {
                const p = params.find((x) => x.key === k)!;
                return (
                  <tr key={k} className="border-t border-[#E3E6EA] align-top">
                    <td className="pr-2 font-mono">{k}</td>
                    <td className="pr-2">{show(nowVal(p))} → <b>{show(edits[k])}</b>{p.unit && ` ${p.unit}`}</td>
                    <td><SafetyBadge s={p.safety} /> {APPLY_TEXT[p.apply ?? ""]}</td>
                  </tr>
                );
              })}</tbody>
            </table>
            {busyNow && changed.some((k) => params.find((x) => x.key === k)?.safety === "H") && (
              <div className="mt-2"><Issue level="alarm">공정·히터 운전 중이고 H 등급 키가 있어 장비가 거부합니다(CONFIG_H_IN_PROCESS).</Issue></div>
            )}
            <label className={`mt-2 block ${FS.small} text-[#5B6470]`}>메모(선택)
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={`mt-0.5 w-full rounded-md border border-[#D9DDE3] px-2 py-1 ${FS.body}`} />
            </label>
            <p className={`mt-2 ${FS.small} text-[#5B6470]`}>이 조작은 실행자 계정과 함께 기록됩니다.</p>
            <div className="mt-3 flex justify-end gap-2">
              <button onClick={() => setAsk(null)} className={`rounded-[10px] px-3 py-1.5 ${FS.body} font-semibold text-[#5B6470] hover:bg-[#F5F6F8]`}>취소</button>
              <button disabled={busy} onClick={() => {
                setAsk(null);
                void post({ action: "apply", baseVersion: ov.deviceVersion, changes: Object.fromEntries(changed.map((k) => [k, edits[k]])), note });
              }} className={`rounded-[10px] bg-[#1D4ED8] px-3 py-1.5 ${FS.body} font-semibold text-white`}>적용</button>
            </div>
          </div>
        </div>
      )}
      {ask === "rollback" && ov && (
        <SimpleConfirm title="설정 되돌리기" ok="되돌리기" danger
          text={<>장비 {showEquipment(equipment)} 의 설정을 장비에 저장된 <b>직전 버전</b> 값으로 되돌립니다. 새 버전 번호
            v{Math.max(ov.webMaxVersion ?? 0, ov.deviceVersion ?? 0) + 1} 로 기록됩니다. 공정 중이면 등급 높음 값의 변경은 장비가 거부합니다.</>}
          onCancel={() => setAsk(null)} onOk={() => { setAsk(null); void post({ action: "rollback" }); }} />
      )}
      {ask === "resync" && ov && (
        ck ? <SimpleConfirm title="노트북 프로그램 설정 다시 받기" ok="다시 받기"
          text={<>장비 노트북의 프로그램이 갖고 있는 설정 값을 다시 받아 웹의 기준(v{Math.max(ov.webMaxVersion ?? 0, ov.deviceVersion ?? 0) + 1})을
            새로 만듭니다. PLC·MFC 등 장비와는 통신하지 않습니다. 다음 적용은 이 값 위에 만들어집니다.
            {detail && <span className={`block font-mono ${FS.small} text-[#5B6470]`}>{showEquipment(equipment)} · 묶음 params[].stored(노트북 설정 파일이 정한 값 제외) · kind resync</span>}</>}
          onCancel={() => setAsk(null)} onOk={() => { setAsk(null); void post({ action: "resync" }); }} />
        : <SimpleConfirm title="장비 저장 값으로 기준 다시 읽기" ok="다시 읽기"
          text={<>장비 {equipment} 에 저장된 설정 값(노트북 설정 파일이 정한 값은 빼고)을 다시 받아 새 버전
            v{Math.max(ov.webMaxVersion ?? 0, ov.deviceVersion ?? 0) + 1}을 만듭니다. <b>장비에는 아무 명령도 보내지 않습니다.</b>{" "}
            다음 적용은 이 값 위에 만들어집니다.{detail && <span className={`block font-mono ${FS.small} text-[#5B6470]`}>묶음 params[].stored · kind resync</span>}</>}
          onCancel={() => setAsk(null)} onOk={() => { setAsk(null); void post({ action: "resync" }); }} />
      )}
    </Card>
  );
}
