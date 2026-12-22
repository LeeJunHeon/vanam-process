"use client";

// 챔버K v2 운전 탭(W-10).
// 공정 중(묶음 states kind active·stopping): 왼쪽 공정 순서(Chk2Seq) · 가운데 주요 값(이번 공정이 쓰는 장비만 — 칸마다 라벨·목표·
//   큰 값·막대: 회색 띠 = 허용 범위(장비 판정과 같은 식), ▲ = 목표, 세로선 = 지금) · 추세(Chk2Trend) · 공정 중 값 바꾸기(Chk2Adjust, 접힘) ·
//   오른쪽 장비 상태 목록(진공·가스 차단밸브·셔터·안전/유틸리티)과 알림(활성 알람 + 최근 사건, '기록 전체 보기' → 기록 탭).
// 대기(W-20): 폭 기준은 운전 탭 영역(컨테이너 run — 웹은 왼쪽 메뉴가 있어 뷰포트와 다름).
//   영역 1360px 이상: 왼쪽 3/4 = 다음 공정(위 — 레시피 고르기·편집·적재·적재 시작·적재 해제·히터 레시피 실행, 고른 레시피 요약) +
//   장비 박스 격자(아래, Chk2Devices — 한 줄 3개, 히터 2칸), 오른쪽 1/4 = 알림 세로 띠(높이는 왼쪽 묶음을 따르고 목록 안에서 스크롤).
//   1360px 미만: 알림은 맨 아래 한 줄 전체(목록 최대 240px). 장비 박스는 950px 이상 3개씩, 650~949px 2개씩, 650px 미만 1개씩
//   (기준 폭은 이름이 잘리지 않는 폭).
// 적재·시작·실행은 저장된 최신 + 웹 검사 오류 없음일 때만 — 막히면 버튼에 자물쇠와 이유(마우스를 올리면).
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { BellRing, ChevronDown, ChevronRight, FileEdit, Flame, Play, Upload, X } from "lucide-react";
import { checkEnvOf, checkHeaterRecipe, checkProcessRecipe, devSpOf, type RecipeCheck, type Row } from "@/lib/ops2/chk/recipe";
import { expectedTime } from "@/lib/ops2/chk/blocks";
import { fmtKst } from "@/lib/ops2/time";
import { FS, Btn, Card, Chip, Empty, KV, RangeBar, Tile, Val, type Ask } from "./kit";
import { StateTag, wordsOf } from "./StateTag";
import { CARD, fieldName, fieldTipOf } from "@/lib/ops2/chk/terms";
import { DeviceGrid } from "./Chk2Devices";
import type { DevKey } from "./Chk2SettingsDrawer";
import Chk2Seq from "./Chk2Seq";
import Chk2Trend from "./Chk2Trend";
import Chk2Adjust from "./Chk2Adjust";
import Chk2LocalNext, { targetMismatch } from "./Chk2LocalNext";
import { MountedRows } from "./Chk2Devices";
import { rfState } from "@/lib/ops2/chk/rf";
import { ExpandedView, fmtSec } from "./Chk2BlockEditor";
import { argRange, paramValue, seenRecipe } from "./logic";
import { enumLabel, fieldText } from "./text";
import { alertLines, reasonText } from "./logView";
import { bandOf, kindOf, pressureTargetCol, scaleMax, usesNow } from "./runview";
import { heaterLines, processLines, rowLine } from "./recipeText";
import { useChk2Mode } from "./mode";
import { type Bundle, type FieldDef, type StateData } from "./types";
import type { EditBase, FeedItem, RunBlocks, TrendPt } from "./useChk2";
import type { RecipeFull, useRecipes } from "./useRecipes";
import type { LockFn } from "./Chk2Status";

type Snap = Record<string, unknown> | undefined;
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const fieldOf = (b: Bundle | null, col: string): FieldDef | undefined =>
  b?.snapshot?.blocks?.flatMap((x) => x.fields).find((f) => f.column === col);
const fmtN = (v: number | null) => (v === null ? "" : String(Number(v.toPrecision(5))));

// ───────────── 주요 값 ─────────────
type KeyDef = { key: "pressure" | "ar" | "o2" | "dc" | "rf" | "rfp" | "heater" | "ig"; label: string; value: string; target: string | null; limit: () => number | null };
const KEYS: KeyDef[] = [
  { key: "pressure", label: "챔버 압력", value: "mfc.pressure_mtorr", target: "mfc.sp_mtorr", limit: () => null },
  { key: "ar", label: "Ar 유량", value: "mfc.ar_sccm", target: "mfc.ar_set", limit: () => null },
  { key: "o2", label: "O₂ 유량", value: "mfc.o2_sccm", target: "mfc.o2_set", limit: () => null },
  { key: "dc", label: "DC Power", value: "dc.p", target: "dc.set_w", limit: () => null },
  { key: "rf", label: "RF Power", value: "rf.fwd_w", target: "rf.set_w", limit: () => null },
  { key: "rfp", label: "RF Pulse", value: "rfp.fwd_w", target: "rfp.set_w", limit: () => null },
  { key: "heater", label: "히터 TC1", value: "heater.pv", target: "heater.sv", limit: () => null },
  { key: "ig", label: CARD.ig, value: "ig.ion_torr", target: null, limit: () => null },
];
const LIMIT_PARAM: Record<string, string> = { dc: "DC_MAX_POWER", rf: "RF_MAX_POWER", rfp: "RFPULSE_MAX_POWER", heater: "HEATER_MAX_TEMP" };

function KeyTile({ d: d0, bundle, snap, st }: { d: KeyDef; bundle: Bundle | null; snap: Snap; st?: StateData | null }) {
  // 묶음 15 — tc2(TC2 단독 제어)에서 히터 칸은 PID 가 따라가는 쪽(TC2 와 TC2 목표 SV2), TC1 은 아래 줄에 "기록"
  // 끊김(W-26)이면 칸 이름은 마지막 제어 구조로(값은 "—")
  const cm = st?.blind ? st.shape?.["heater.ctrl_mode"] : snap?.["heater.ctrl_mode"];
  const tc2Only = d0.key === "heater" && cm === "tc2";
  // 묶음 16 — 압력 칸 목표는 선택된 설정점의 값(SP4·SP5 단계에도), 옛 장비는 SP1 확인값
  const d: KeyDef = tc2Only ? { ...d0, label: "히터 TC2", value: "heater.pv2", target: "heater.sv2" }
    : d0.key === "pressure" ? { ...d0, target: pressureTargetCol(snap, bundle) } : d0;
  const f = fieldOf(bundle, d.value), tf = d.target ? fieldOf(bundle, d.target) : undefined;
  const v = num(snap?.[d.value]), t = d.target ? num(snap?.[d.target]) : null;
  const unit = f?.unit ?? "";
  const txt = f ? fieldText(f, snap?.[d.value], snap, bundle?.snapshot?.blocks) : { text: "", alt: null, warn: false };
  // RF 상한은 묶음 23 의 운전 상한(RF_OPERATING_MAX_W — RF_MAX_POWER 는 환산 기준), 옛 묶음은 RF_MAX_POWER
  const lim = d.key === "rf" && num(paramValue(bundle, "RF_OPERATING_MAX_W")) !== null ? num(paramValue(bundle, "RF_OPERATING_MAX_W"))
    : LIMIT_PARAM[d.key] ? num(paramValue(bundle, LIMIT_PARAM[d.key]))
    : d.key === "ar" ? argRange(bundle, "HEATER_ON", "ar_flow")?.max ?? null : d.key === "o2" ? argRange(bundle, "HEATER_ON", "o2_flow")?.max ?? null : null;
  const band = bandOf(bundle, d.key, t);
  const max = scaleMax(t, v, lim);
  const extra = d.key === "heater" ? (() => {
    const cs = snap?.["heater.casc_state"], csF = fieldOf(bundle, "heater.casc_state");     // 이름은 enumLabelsBy(묶음 16) 먼저
    const mv = num(snap?.["heater.mv"]), amp = num(snap?.["heater.current_est"]);
    const other = tc2Only ? num(snap?.["heater.pv"]) : num(snap?.["heater.pv2"]);
    return [other !== null ? (tc2Only ? `TC1 ${fmtN(other)} °C(기록)` : `TC2 ${fmtN(other)} °C`) : "",
            mv !== null ? (snap?.["heater.run"] === true ? `DAC ${Math.round(mv)}${amp !== null ? ` ≈${amp.toFixed(1)} A` : ""}` : `정지 (DAC ${Math.round(mv)})`) : "",
            typeof cs === "string" && cs && cs !== "idle" ? enumLabel(csF, cs, snap) ?? cs : ""].filter(Boolean).join(" · ");
  })() : "";
  // 끊김(W-26)이면 아래 줄 글은 비우되 줄 자리는 끊기기 전처럼(그 줄 값이 있었으면) — 칸 높이가 바뀌지 않게
  const extraSlot = d.key === "heater" && !!st?.blind && ["heater.pv", "heater.pv2", "heater.mv", "heater.casc_state"].some((k) => st.had?.includes(k));
  return (
    <Tile className="p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className={`truncate ${FS.body} font-semibold text-[#1B1F24]`}>{d.label}</span>
        {t !== null && <span className={`shrink-0 ${FS.small} text-[#5B6470]`}>목표 {tf ? fieldText(tf, t).text || fmtN(t) : fmtN(t)} {unit}</span>}
      </div>
      <div className="mt-1"><Val text={txt.text} unit={unit} size="big" alt={txt.alt} altWarn={txt.warn} keepUnit={!!st?.blind && !!st.had?.includes(d.value)} /></div>
      {d.key !== "ig" && <div className="mt-1"><RangeBar value={v} target={t} band={band} max={max} label={`${d.label} 막대`} /></div>}
      <p className={`mt-0.5 flex justify-between ${FS.small} tabular-nums text-[#8A929D]`}>
        {/* 막대 끝값은 지금 값·목표로 정한다 — 끊김(W-26)이면 비운다(줄은 그대로) */}
        {d.key !== "ig" ? <><span>0</span><span>{st?.blind ? "\u00a0" : `${fmtN(max)} ${unit}`}</span></> : <span>로그 값이라 막대 없음</span>}
      </p>
      {(extra || extraSlot) && <p className={`mt-1 truncate ${FS.small} text-[#5B6470]`}>{extra || "\u00a0"}</p>}
      {d.key === "rf" && rfState(snap) === "uncommanded" && <p className="mt-1"><Chip tone="warn">명령 없이 출력 중</Chip></p>}
    </Tile>
  );
}

function KeyValues({ bundle, st, blocks, layoutSnap }: { bundle: Bundle | null; st: StateData | null; blocks: RunBlocks | null; layoutSnap?: Snap }) {
  const snap = st?.snapshot;
  const u = usesNow(st, blocks?.blocks ?? null);
  const used = (k: KeyDef["key"]) => (k === "pressure" ? u.mfc || u.ar || u.o2 : u[k]);
  const on = KEYS.filter((d) => used(d.key));
  const off = KEYS.filter((d) => !used(d.key));
  return (
    <Card title="주요 값" right={<span className={`${FS.small} text-[#5B6470]`}>이번 공정이 쓰는 장비</span>}>
      {on.length ? (
        <div className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
          {on.map((d) => <KeyTile key={d.key} d={d} bundle={bundle} snap={snap} st={st} />)}
        </div>
      ) : <Empty>이번 공정이 쓰는 장비 값을 아직 모릅니다</Empty>}
      <p className={`mt-2 ${FS.small} text-[#5B6470]`} title="허용 범위는 장비 판정과 같은 식으로 그립니다. 모르면 띠가 없습니다.">회색 = 허용 범위 · ▲ 목표 · │ 현재</p>
      {off.length > 0 && (() => {
        const line = (s: Snap) => `이번 공정에서 쓰지 않는 장비: ${off.map((d) => {
          const f = fieldOf(bundle, d.value);
          const t = f ? fieldText(f, s?.[d.value], s, bundle?.snapshot?.blocks) : { text: "", alt: null, warn: false };
          return `${d.label} ${t.text || t.alt || "—"}${t.text && f?.unit ? ` ${f.unit}` : ""}`;
        }).join(" · ")}`;
        // 끊김(W-26) — 글은 "—", 줄 수는 끊기기 전 글로 잡는다(보이지 않는 글 + 그 위에 "—" 글 — 좁은 폭에서 줄이 줄지 않게)
        return st?.blind && layoutSnap ? (
          <p className={`relative mt-1 ${FS.small} text-[#5B6470]`}>
            <span className="invisible" aria-hidden>{line(layoutSnap)}</span>
            <span className="absolute inset-0">{line(snap)}</span>
          </p>
        ) : <p className={`mt-1 ${FS.small} text-[#5B6470]`}>{line(snap)}</p>;
      })()}
    </Card>
  );
}

// ───────────── 장비 상태 목록 ─────────────
function DeviceStates({ bundle, snap }: { bundle: Bundle | null; snap: Snap }) {
  const { detail } = useChk2Mode();
  // 이름은 묶음 스냅샷 필드(terms.fieldName — 옛 묶음이면 용어표 이름), 마우스 설명은 help
  const box = (n: string) => <StateTag key={n} on={snap?.[`plc.${n}`] as boolean | undefined} label={fieldName(bundle, `plc.${n}`)} words={wordsOf(n)}
    title={fieldTipOf(bundle, `plc.${n}`, detail)} />;
  const group = (title: string, items: ReactNode[]) => (
    <div>
      <p className={`mb-1 ${FS.small} font-semibold text-[#5B6470]`}>{title}</p>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1">{items}</div>
    </div>
  );
  return (
    <Card title="장비 상태">
      <div className="space-y-3">
        {group(CARD.vacuum, ["rotary", "turbo", "mv", "fv", "rv", "vent"].map(box))}
        {group(CARD.gasValves, ["ar_valve", "o2_valve"].map(box))}
        {group(CARD.shutters, ["ms", "s1", "s2"].map(box))}
        {group(CARD.interlock, ["air", "g1", "g2", "atm", "water", "mv_interlock", "door_up", "door_down"].map(box))}
      </div>
    </Card>
  );
}

// ───────────── 알림 ─────────────
/** 알림 — 공정 중(기본): 높이는 내용만큼, 최근 20줄, 목록 최대 320px 안에서 스크롤.
 *  대기(idle, W-20): 최근 60줄. 영역 1360px 이상이면 오른쪽 띠 — 높이는 왼쪽 묶음을 따르고(페이지를 늘이지 않음) 목록이 남은 높이를 채워
 *  스크롤, 그보다 좁으면 맨 아래 한 줄 전체 · 목록 최대 240px */
function Alerts({ bundle, st, feed, onLog, idle, bottom, nowMs }: { bundle: Bundle | null; st: StateData | null; feed: FeedItem[]; onLog?: () => void; idle?: boolean;
  bottom?: boolean; nowMs: number }) {            // W-21 운전 탭 대기 — 알림은 늘 아래 한 줄(목록 최대 240px)
  const alarms = st?.alarms ?? [];
  // 알림은 주의가 필요한 것만(W-23 C — 경고·오류 사건, 거부·실패한 명령, 24시간 안, 최근 20줄). 평범한 줄은 기록 탭에서
  const minute = Math.floor(nowMs / 60_000);                 // 24시간 판단은 분 단위로(매초 다시 만들지 않게)
  const lines = useMemo(() => alertLines(bundle, feed, minute * 60_000), [bundle, feed, minute]);
  return (
    <Card title={<><BellRing size={15} /> 알림</>} right={onLog && <Btn size="sm" kind="ghost" onClick={onLog}>기록 전체 보기</Btn>}
      className={idle && !bottom ? "flex flex-col @min-[1360px]/run:absolute @min-[1360px]/run:inset-0" : ""}>
      <p className={`mb-2 ${FS.body} text-[#5B6470]`}>
        활성 알람 {st?.blind ? <b className="text-[#8A929D]">모름</b>       /* 끊김(W-26) — 지금 알람을 알 수 없음 */
          : alarms.length ? <Chip tone="alarm">{alarms.length}개</Chip> : <b className="text-[#1B1F24]">없음</b>}
      </p>
      {alarms.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {alarms.map((a) => <Chip key={a.ruleId} tone="alarm">{reasonText(bundle, a.code, "알람")}</Chip>)}
        </div>
      )}
      {lines.length ? (
        <ul className={idle && bottom ? "max-h-[240px] space-y-1.5 overflow-y-auto pr-1"
          : idle ? "max-h-[240px] space-y-1.5 overflow-y-auto pr-1 @min-[1360px]/run:min-h-0 @min-[1360px]/run:max-h-none @min-[1360px]/run:flex-1"
          : "max-h-[320px] space-y-1.5 overflow-y-auto pr-1"}>
          {lines.map((r) => (
            <li key={r.e.id} className={`${FS.body} leading-snug`} title={r.desc}>
              <span className={`mr-1.5 tabular-nums text-[#5B6470] ${FS.small}`}>{whenText(r.e.ts)}</span>
              <span className={`mr-1.5 text-[#5B6470] ${FS.small}`}>{r.source}</span>
              {r.level === "warn" ? <Chip tone="warn">{r.kind}</Chip> : r.level === "error" || r.level === "critical"
                ? <Chip tone="alarm">{r.kind}</Chip> : <b className="text-[#1B1F24]">{r.kind}</b>}
              <span className={`ml-1 ${r.level === "warn" ? "text-[#B54708]" : r.level === "error" || r.level === "critical" ? "text-[#B42318]" : "text-[#5B6470]"}`}>{r.text}</span>
            </li>
          ))}
        </ul>
      ) : !alarms.length ? <Empty>알림 없음</Empty> : null}
    </Card>
  );
}

/** 알림 시각 — 오늘(한국 시각) 것은 시각만, 아니면 날짜까지(W-14) */
function whenText(iso: string): string {
  const full = fmtKst(iso), today = fmtKst(new Date().toISOString());
  return full.slice(0, 5) === today.slice(0, 5) ? full.slice(-8) : full;
}

// ───────────── 다음 공정(대기) ─────────────
function NextProcess({ bundle, st, recipes, lock, onAsk, onEdit }: {
  bundle: Bundle | null; st: StateData | null; recipes: ReturnType<typeof useRecipes>; lock: LockFn; onAsk: (a: Ask) => void;
  onEdit: (id: string | null) => void;
}) {
  // 묶음 17 — 기본 템플릿이 장비 값 출처 단계를 고를 때 장비에 저장된 설정점 값(스냅샷 mfc.sp{n}_dev_mtorr)을 쓴다
  const devKey = JSON.stringify(devSpOf(st?.snapshot ?? null));
  const env = useMemo(() => {
    const e = checkEnvOf(bundle);
    return e ? { ...e, devSp: JSON.parse(devKey) as Record<string, number | null> | null } : e;
  }, [bundle, devKey]);
  const [pid, setPid] = useState("");
  const [hid, setHid] = useState("");
  const [full, setFull] = useState<RecipeFull | null>(null);
  const [hfull, setHfull] = useState<RecipeFull | null>(null);
  const [showSeq, setShowSeq] = useState(false);
  const list = recipes.list ?? [];
  const loaded = st?.recipe ?? null;
  const hr = st?.heaterRecipe ?? null;
  // 고른 레시피의 내용 — 고를 때와 목록의 수정 시각이 바뀔 때(이 화면에서 저장)만 읽는다. recipes 는 그릴 때마다 새 객체라 get 만 본다(W-30 보완 33)
  const getRecipe = recipes.get;
  const verOf = (id: string) => list.find((r) => r.id === id)?.updatedAt ?? null;
  const pver = verOf(pid), hver = verOf(hid);
  useEffect(() => {
    if (!pid) return;
    let off = false;
    void getRecipe(pid).then((r) => { if (!off) setFull(r.ok ? r.data.recipe : null); });
    return () => { off = true; };
  }, [pid, pver, getRecipe]);
  useEffect(() => {
    if (!hid) return;
    let off = false;
    void getRecipe(hid).then((r) => { if (!off) setHfull(r.ok ? r.data.recipe : null); });
    return () => { off = true; };
  }, [hid, hver, getRecipe]);
  /** 확인창을 띄우기 전에 저장된 최신을 읽는다 — 고른 뒤 다른 사람이 고쳤을 수 있다. 읽지 못하면 고른 때의 것, 지워졌으면 null */
  const latest = async (cur: RecipeFull, set: (r: RecipeFull | null) => void): Promise<RecipeFull | null> => {
    const r = await getRecipe(cur.id);
    const now = r.ok ? r.data.recipe : r.status === 404 ? null : cur;
    if (now?.updatedAt !== cur.updatedAt) set(now);
    return now;
  };
  const chk: RecipeCheck | null = useMemo(() => (env && full && pid ? checkProcessRecipe(full.rows as Row[], env) : null), [env, full, pid]);
  const hchk = useMemo(() => (env && hfull && hid ? checkHeaterRecipe(hfull.rows as Row[], hfull.gas, env) : null), [env, hfull, hid]);
  const exp = chk?.rows.flatMap((r) => r.expanded ?? []) ?? [];
  const t = exp.length ? expectedTime(exp) : null;
  const steps = exp.reduce((n, b) => n + b.steps.filter((s) => !s.internal).length, 0);
  const first = full?.rows.find((r) => r && Object.keys(r).length && !("blocks" in r)) as Row | undefined;
  const loadLock = !full || !pid ? "레시피를 고르세요" : !env ? "장비 정보를 받는 중" : chk?.errors ? `검사 오류 ${chk.errors}개를 [레시피 열기]에서 고친 뒤 할 수 있음` : lock("RECIPE_LOAD");
  const runLock = !hfull || !hid ? "히터 레시피를 고르세요" : !env ? "장비 정보를 받는 중" : hchk?.errors.length ? `검사 오류 ${hchk.errors.length}개를 [레시피 열기]에서 고친 뒤 할 수 있음` : lock("HEATER_RECIPE_RUN");
  // 적재된 것의 웹 레시피 — 장비가 아는 id 로(묶음 30), 모르면 이름으로
  const loadedWeb = loaded ? list.find((r) => r.kind === "process" && (loaded.id ? r.id === loaded.id : !!loaded.name && r.name === loaded.name)) : undefined;

  const askLoad = async () => {
    const f = full && await latest(full, setFull);
    if (!f) return;
    const rows = f.rows as Row[];
    const c = env ? checkProcessRecipe(rows, env) : null;
    if (c?.errors) return;                              // 그 사이 고친 것에 오류 — 고른 레시피 요약이 보여 준다
    onAsk({ kind: "RECIPE_LOAD", label: "공정 레시피 적재", detail: `'${f.name}'`,
      // id·updatedAt — 공정 기록에 웹 레시피·웹 수정 시각이 남는다(W-22, 옛 장비는 모르는 인자라 무시)
      args: { name: f.name, rows: f.rows, id: f.id, updatedAt: f.updatedAt },
      lines: [...processLines(f.name, rows, c), ...targetMismatch(f.rows as Record<string, unknown>[], st)],
      note: "장비에 행 목록을 올립니다(검사 뒤 적재). 시작은 '적재 시작'." });
  };
  const askHeater = async () => {
    const f = hfull && await latest(hfull, setHfull);
    if (!f || (env && checkHeaterRecipe(f.rows as Row[], f.gas, env).errors.length)) return;
    onAsk({ kind: "HEATER_RECIPE_RUN", label: "히터 레시피 실행", detail: `'${f.name}'`,
      args: { name: f.name, steps: f.rows, gas: f.gas }, red: true,
      lines: heaterLines(f.name, f.rows as Row[], f.gas as Row | null), note: "히터를 켜고 단계대로 온도를 올립니다." });
  };
  const askStart = async () => {
    if (!loaded) return;
    const args = seenRecipe(loaded);                    // 누른 때의 것 — 아래에서 웹을 읽는 사이나 확인창이 뜬 사이 바뀌면 장비가 거부한다
    let lines = [`장비에 적재된 '${loaded.name || "이름 없음"}' · ${loaded.rows ?? "-"}행`, "웹 목록에서 찾을 수 없어 내용을 보여 줄 수 없음"];
    if (loadedWeb) {
      const r = await getRecipe(loadedWeb.id);
      if (r.ok) {
        const web = r.data.recipe, rows = web.rows as Row[], at = fmtKst(web.updatedAt);
        const same = loaded.updatedAt ? Date.parse(loaded.updatedAt) === Date.parse(web.updatedAt) : null;
        lines = [...processLines(web.name, rows, env ? checkProcessRecipe(rows, env) : null),
                 same === null ? `웹 레시피 마지막 수정 ${at} (적재 뒤 고쳤다면 장비 것과 다를 수 있음)`
                 : same ? `웹 레시피 마지막 수정 ${at} · 장비에 적재된 것과 같음`
                 : `적재한 뒤 웹에서 고친 레시피(${at}) · 시작하는 것은 장비에 적재된 이전 내용`];
      }
    }
    onAsk({ kind: "RECIPE_START", label: "적재 레시피 시작", detail: `'${loaded.name ?? ""}'`, args, red: true, lines,
            note: "공정을 시작합니다. 가스·파워·셔터가 움직입니다." });
  };
  const sel = `h-10 min-w-0 flex-1 rounded-[10px] border border-[#D9DDE3] bg-white px-2 ${FS.body}`;
  return (
    <Card title="다음 공정" right={!loaded && <span className={`${FS.body} text-[#5B6470]`}>장비에 적재된 공정 레시피 없음</span>}>
      <div className="@container/next space-y-3">
        {st?.targets && <MountedRows st={st} compact />}
        {loaded && (
          <div className={`flex flex-wrap items-center gap-2 rounded-[10px] border border-[#E3E6EA] px-3 py-2 ${FS.body}`}>
            <span className="text-[#5B6470]">장비에 적재됨</span><b className="text-[#1B1F24]">{loaded.name || "이름 없음"}</b>
            <span className="text-[#5B6470]">· {loaded.rows ?? "-"}행</span>
            {!loadedWeb && <Chip>웹 목록에 없는 이름</Chip>}
            <span className="ml-auto flex gap-2">
              <Btn size="lg" kind="primary" lock={loaded.listActive ? "진행 중" : lock("RECIPE_START")} onClick={() => void askStart()}>
                <Play size={14} /> 적재 시작
              </Btn>
              <Btn lock={lock("RECIPE_CLEAR")}
                onClick={() => onAsk({ kind: "RECIPE_CLEAR", label: "적재 해제", detail: `'${loaded.name}'`, note: "장비에 올린 행 목록을 내립니다." })}>
                <X size={14} /> 적재 해제
              </Btn>
            </span>
          </div>
        )}

        {/* 고르기 줄 — 박스가 넓으면 공정 레시피(넓게) | 히터 레시피 나란히, 좁으면 위아래(W-20) */}
        <div className="grid grid-cols-1 gap-3 @min-[700px]/next:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="min-w-0">
            <p className={`mb-1 ${FS.small} text-[#5B6470]`}>공정 레시피</p>
            <div className="flex flex-wrap items-center gap-2">
              <select value={pid} onChange={(e) => { setPid(e.target.value); if (!e.target.value) setFull(null); }} aria-label="공정 레시피 고르기" className={sel}>
                <option value="">공정 레시피 고르기…</option>
                {list.filter((r) => r.kind === "process").map((r) => <option key={r.id} value={r.id}>{r.name}{r.check?.errors ? ` (오류 ${r.check.errors})` : ""}</option>)}
              </select>
              <Btn onClick={() => onEdit(pid || null)}><FileEdit size={14} /> {pid ? "레시피 편집" : "레시피 열기"}</Btn>
              <Btn size="lg" kind="primary" lock={loadLock} onClick={() => void askLoad()}>
                <Upload size={14} /> 적재
              </Btn>
            </div>
          </div>
          <div className="min-w-0">
            <p className={`mb-1 ${FS.small} text-[#5B6470]`}>히터 레시피</p>
            <div className="flex flex-wrap items-center gap-2">
              {hr ? <span className={`${FS.body} text-[#5B6470]`}>실행 중 <b className="text-[#1B1F24]">{hr.name}</b> · 단계 {hr.step ?? "-"}/{hr.steps ?? "-"} · 조작은 히터 카드에서</span> : (
                <>
                  <select value={hid} onChange={(e) => { setHid(e.target.value); if (!e.target.value) setHfull(null); }} aria-label="히터 레시피 고르기" className={sel}>
                    <option value="">히터 레시피 고르기…</option>
                    {list.filter((r) => r.kind === "heater").map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                  <Btn kind="primary" lock={runLock} onClick={() => void askHeater()}>
                    <Flame size={14} /> 실행
                  </Btn>
                </>
              )}
            </div>
          </div>
        </div>

        {full && pid && (
          <div className="space-y-2 rounded-[10px] border border-[#E3E6EA] p-3">
            <div className="flex flex-wrap gap-1.5">
              {chk ? (chk.errors ? <Chip tone="alarm">검사 오류 {chk.errors}</Chip> : chk.warnings ? <Chip tone="warn">경고 {chk.warnings}</Chip> : <Chip>검사 통과</Chip>)
                : <Chip>검사 없음</Chip>}
              <Chip>{full.rows.length}행</Chip>
              {steps > 0 && <Chip>단계 {steps}개</Chip>}
              {t && <Chip>예상 {fmtSec(t.sec)}{t.open ? ` + 도달 대기 ${t.open}개` : ""}</Chip>}
            </div>
            {first && <p className={`${FS.body} text-[#1B1F24]`}>{rowLine(first)}</p>}
            {chk?.first && chk.errors > 0 && <p className={`${FS.small} text-[#B42318]`}>{chk.first}</p>}
            {exp.length > 0 && (
              <div>
                <button onClick={() => setShowSeq((o) => !o)} className={`flex items-center gap-1 ${FS.small} font-semibold text-[#1D4ED8]`}>
                  {showSeq ? <ChevronDown size={12} /> : <ChevronRight size={12} />} 공정 순서 보기
                </button>
                {showSeq && <div className="mt-1 max-h-80 overflow-y-auto rounded-[10px] bg-[#F5F6F8] p-2"><ExpandedView exp={exp} bundle={bundle} /></div>}
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

export default function Chk2Run({ equipment, bundle, st, runBlocks, editBase, feed, trend, recipes, lock, canKey, onAsk, onHmi, onLog, onEditRecipe, onManual, onConfig, onSettings, nowMs, skewMs, view = "run", layoutSnap }: {
  equipment: string; bundle: Bundle | null; st: StateData | null; runBlocks: RunBlocks | null; editBase: EditBase | null;
  feed: FeedItem[]; trend: TrendPt[];
  recipes: ReturnType<typeof useRecipes> | null; lock: LockFn; canKey: (kind: string, key: string) => boolean; onAsk: (a: Ask) => void;
  onHmi: () => void; onLog?: () => void; onEditRecipe?: (id: string | null) => void; nowMs: number; skewMs: number;
  view?: "status" | "run";                               // W-21 — 상태 탭(장비 박스 + 알림 띠) / 운전 탭(대기: 다음 공정 + 알림, 공정 중: 공정 화면)
  onSettings?: (dev: DevKey) => void;                    // W-21 장비 박스 [⚙ 설정] → 장비 설정 서랍
  onManual?: () => void; onConfig?: () => void;          // W-20 장비 박스 [수동 조작 열기]·[설정 열기] — 탭이 없으면 넘기지 않는다
  layoutSnap?: Snap;     // W-26 끊김 때만 — 끊기기 전 스냅숏. 보이지 않는 자리 잡기(줄 수 유지)에만 쓰고 글로 그리지 않는다
}) {
  const { local } = useChk2Mode();
  const [wide, setWide] = useState(false);       // 순서 고치기 중 — 공정 순서 칸을 한 줄 전체로
  const kind = kindOf(bundle, st);
  const snap = st?.snapshot;
  // 상태 탭(W-21) — 공정·수동 조작 여부와 상관없이 같은 화면: 영역 1360px 이상 왼쪽 3/4 장비 박스 | 오른쪽 1/4 알림 띠, 좁으면 알림 아래
  if (view === "status") {
    return (
      <div className="@container/run">
        <div className="grid grid-cols-1 gap-3 @min-[1360px]/run:grid-cols-4">
          <div className="min-w-0 @min-[1360px]/run:col-span-3">
            <DeviceGrid bundle={bundle} st={st} snap={snap} lock={lock} onAsk={onAsk} onHmi={onHmi} onManual={onManual} onConfig={onConfig} onSettings={onSettings} />
          </div>
          <div className="relative min-w-0">
            <Alerts bundle={bundle} st={st} feed={feed} onLog={onLog} nowMs={nowMs} idle />
          </div>
        </div>
      </div>
    );
  }
  if (kind === "active" || kind === "stopping") {
    return (
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(300px,1fr)_minmax(0,2fr)] 2xl:grid-cols-[minmax(320px,1fr)_minmax(0,2fr)_minmax(260px,0.9fr)]">
        <div className={`min-w-0 ${wide ? "lg:col-span-2 2xl:col-span-3" : ""}`}>
          <Chk2Seq bundle={bundle} st={st} runBlocks={runBlocks} editBase={editBase} lock={lock} onAsk={onAsk} local={local} onWide={setWide} />
        </div>
        <div className="min-w-0 space-y-3">
          <KeyValues bundle={bundle} st={st} blocks={runBlocks} layoutSnap={layoutSnap} />
          <Chk2Trend trend={trend} equipment={equipment} runId={st?.runId ?? null} local={local} nowMs={nowMs}
            pressureTarget={pressureTargetCol(snap, bundle)} fitLegend edgeTicks blind={!!st?.blind} />
          <Chk2Adjust bundle={bundle} st={st} skewMs={skewMs} canKey={canKey} onAsk={onAsk} plain feed={feed} />
        </div>
        <div className="grid min-w-0 items-start gap-3 lg:col-span-2 lg:grid-cols-2 2xl:col-span-1 2xl:grid-cols-1">
          <DeviceStates bundle={bundle} snap={snap} />
          <Alerts bundle={bundle} st={st} feed={feed} onLog={onLog} nowMs={nowMs} />
        </div>
      </div>
    );
  }
  // 운전 탭 대기(W-21) — 다음 공정(한 줄 전체) + 아래 알림(맨 아래 배치 모양). 장비 박스는 상태 탭
  return (
    <div className="@container/run space-y-3">
      {recipes && onEditRecipe ? <NextProcess bundle={bundle} st={st} recipes={recipes} lock={lock} onAsk={onAsk} onEdit={onEditRecipe} />
        : local ? <Chk2LocalNext bundle={bundle} st={st} lock={lock} onAsk={onAsk} />
        : <Card title="다음 공정">
            <KV k="장비에 적재됨"><b className={`${FS.body}`}>{st?.recipe?.name || "없음"}</b></KV>
            <p className={`mt-2 ${FS.small} text-[#5B6470]`}>레시피 고르기·적재는 웹 화면에서 합니다</p>
          </Card>}
      <Alerts bundle={bundle} st={st} feed={feed} onLog={onLog} nowMs={nowMs} idle bottom />
    </div>
  );
}
