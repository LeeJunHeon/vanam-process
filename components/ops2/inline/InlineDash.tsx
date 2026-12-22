"use client";

// 운전 대시보드의 In-Line Sputter 박스 — 다른 작은 박스와 같은 크기. 데이터는 인라인 화면과 같은 웹 스트림(useChk2 — 웹 서버가 가진 마지막 state,
// 장비에 새 요청 없음), 2초마다만 다시 그린다. 상태: 미연결(끊김 10 s) / 오류(활성 PLC 알람) / 가동(구역 시퀀스 진행 중) / 대기.
// 읽기 전용(쓰기 잠금)이면 칩 하나 더. 끊기면 값(구역 상태·알람)은 그리지 않는다.
import { useEffect, useRef, useState } from "react";
import { FS, Btn, Card, Chip } from "../chk/kit";
import { ConnLabel } from "../chk/Chk2Status";
import { useChk2 } from "../chk/useChk2";
import { connOf, connParts } from "@/lib/ops2/chk/conn";
import { deviceChoiceOf } from "@/lib/ops2/display";
import { INLINE_NAME } from "@/lib/ops2/inline/ids";
import { asInline, writeLockOf, zoneLabel, type InlineState } from "./model";

export type DashState = "가동" | "대기" | "경고" | "오류" | "미연결";
export type InlineReport = { state: DashState; online: boolean; alarms: string[] };
const LOST_MS = 10_000;
const REDRAW_MS = 2_000;

/** In-Line Sputter 장비 ID — 켜진 인라인 장비 중 INLINE, 없으면 첫 인라인 장비(INLINE-SIM). 없으면 "" */
export function useInlineId(): string | null {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    void fetch("/api/ops2/devices", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => {
      const ds = (j?.devices ?? []) as { equipment: string }[];
      if (!off) setId(deviceChoiceOf("inline", ds, null).picked ?? "");
    }).catch(() => { if (!off) setId(""); });
    return () => { off = true; };
  }, []);
  return id;
}

function useEvery<T>(v: T, ms: number): T {
  const ref = useRef(v);
  useEffect(() => { ref.current = v; }, [v]);
  const [shown, setShown] = useState(v);
  useEffect(() => { const t = setInterval(() => setShown(ref.current), ms); return () => clearInterval(t); }, [ms]);
  return shown;
}

export function InlineBox({ id, onOpen, onReport }: { id: string; onOpen?: () => void; onReport: (r: InlineReport) => void }) {
  const d = useChk2(id, "web");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), REDRAW_MS); return () => clearInterval(t); }, []);
  const state = useEvery(d.state, REDRAW_MS);
  const bundle = asInline(d.bundle);
  const st = (state?.data ?? null) as InlineState | null;
  const skew = d.hello?.web?.clockSkewMs ?? 0;
  const age = state ? now + d.offsetMs - (Date.parse(state.ts) - skew) : null;
  const online = age !== null && age <= LOST_MS;
  const busy = online ? Object.entries(st?.chambers ?? {}).filter(([, z]) => (z.procState ?? "IDLE") !== "IDLE").map(([k]) => k) : [];
  const alarms = online ? (st?.alarms ?? []).map((a) => `${a.no !== undefined ? `[${a.no}] ` : ""}${a.text ?? a.code ?? "알람"}`) : [];
  const s: DashState = !online ? "미연결" : alarms.length ? "오류" : busy.length ? "가동" : "대기";
  const ro = online && !!writeLockOf(st, d.hello?.writesAllowed, bundle);
  const sig = JSON.stringify([s, online, alarms]);
  const report = useRef(onReport);
  useEffect(() => { report.current = onReport; }, [onReport]);
  useEffect(() => { report.current({ state: s, online, alarms }); }, [sig]);   // eslint-disable-line react-hooks/exhaustive-deps
  const c = connOf(age, now);
  return (
    <Card className="flex flex-col gap-2" tight title={<span className="truncate">{INLINE_NAME}</span>}>
      <p className={`flex flex-wrap items-center gap-1.5 ${FS.small} text-[#5B6470]`} data-dash-inline={s}>
        <Chip tone={s === "오류" ? "alarm" : s === "가동" ? "dark" : "neutral"}>{s}</Chip>
        <Chip tone={c.tone} className="tabular-nums"><ConnLabel parts={connParts(c)} /></Chip>
        {ro && <Chip tone="warn">읽기 전용</Chip>}
      </p>
      {online && (busy.length > 0 || alarms.length > 0) && (
        <p className={`min-w-0 truncate ${FS.small} text-[#1B1F24]`}>
          {busy.map((z) => zoneLabel(bundle, z)).join("·")}{busy.length && alarms.length ? " · " : ""}{alarms.length ? `알람 ${alarms.length}개` : ""}
        </p>
      )}
      <div className="mt-auto border-t border-[#E3E6EA] pt-2">
        <Btn size="sm" kind="ghost" onClick={onOpen}>열기</Btn>
      </div>
    </Card>
  );
}
