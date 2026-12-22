"use client";

// 인라인 스퍼터 HMI 탭 — 장비 묶음 hmiLayout(예전 Over-View 화면의 칸 좌표 — 장비 v2/inline/hmi_layout.json)으로 그린 계통도.
// 그림은 새로 그린 단순한 모양(네모·글자)뿐이다(제조사 그림·로고는 쓰지 않는다). 칸 색: 켜짐·열림 = 진회색 채움, 꺼짐 = 흰 바탕 회색 테두리,
// 값 없음(끊김·PLC 값 오래됨) = 점선. 칸을 누르면 오른쪽(좁은 화면은 아래)에 그 칸의 값·버튼·설정값 — 버튼은 운전 탭과 같은 확인창·잠금.
import { useMemo, useState } from "react";
import { FS, Btn, Card, Empty, KV, StateBox, Val, type Ask } from "../chk/kit";
import { Pending, SetpointRow } from "./InlineStatus";
import { hmiOn, pendingNote, tagMap, valueText, type HmiItem, type ITag, type InlineBundle, type InlineState } from "./model";

type Lock = (kind: string, key?: string) => string | null;
const PAD = 12;

export default function InlineHmi({ bundle, st, lock, onAsk }: { bundle: InlineBundle | null; st: InlineState | null; lock: Lock; onAsk: (a: Ask) => void }) {
  const tags = useMemo(() => tagMap(bundle), [bundle]);
  const items = useMemo(() => bundle?.hmiLayout?.items ?? [], [bundle]);
  const [sel, setSel] = useState<number | null>(null);
  const snap = st?.snapshot;
  const box = useMemo(() => {
    if (!items.length) return { w: 100, h: 100 };
    return { w: Math.max(...items.map((i) => i.x + i.w)) + PAD, h: Math.max(...items.map((i) => i.y + i.h)) + PAD };
  }, [items]);
  if (!bundle) return <Card><Empty>장비 정보를 받는 중입니다.</Empty></Card>;
  if (!items.length) return <Card><Empty>이 장비 정보에는 HMI 배치가 없습니다.</Empty></Card>;
  const cur = sel !== null ? items[sel] : null;
  const firstValue = (it: HmiItem) => {
    for (const k of it.show ?? []) {
      const t = tags.get(k);
      if (t && t.type !== "bit" && t.kind === "value") return { t, text: valueText(t, snap?.[k]) };
    }
    return null;
  };
  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
      <Card tight title="계통도" right={<span className={`${FS.small} text-[#5B6470]`}>칸을 누르면 값과 버튼</span>}>
        <div className="overflow-x-auto">
          <svg viewBox={`0 0 ${box.w} ${box.h}`} className="h-auto w-full min-w-[720px]" role="img" aria-label="인라인 스퍼터 계통도" data-inline-hmi="">
            <rect x={0} y={0} width={box.w} height={box.h} fill="#FBFBFC" />
            {items.map((it, i) => {
              if (it.t === "text") {
                return <text key={i} x={it.x} y={it.y + it.h - 3} fontSize={12} fill="#5B6470">{it.label}</text>;
              }
              const on = hmiOn(it, tags, snap);
              const pend = [...(it.show ?? []), ...(it.write ?? [])].some((k) => tags.get(k)?.confirmed === false);
              const v = firstValue(it);
              const fill = on === null ? "#FFFFFF" : on ? "#3A424D" : "#FFFFFF";
              const ink = on ? "#FFFFFF" : "#1B1F24";
              const selc = sel === i;
              return (
                <g key={i} onClick={() => setSel(i)} style={{ cursor: "pointer" }} data-hmi-item={it.label}>
                  <rect x={it.x} y={it.y} width={it.w} height={it.h} rx={4} fill={fill}
                    stroke={selc ? "#1D4ED8" : on === null ? "#8A929D" : "#3A424D"} strokeWidth={selc ? 2.5 : 1.2} strokeDasharray={on === null && !v ? "4 3" : undefined} />
                  <text x={it.x + 4} y={it.y + 14} fontSize={11} fontWeight={600} fill={ink}>{it.label.length > Math.floor(it.w / 6.5) ? `${it.label.slice(0, Math.max(3, Math.floor(it.w / 6.5) - 1))}…` : it.label}</text>
                  {v && it.h >= 34 && <text x={it.x + 4} y={it.y + 30} fontSize={12} fill={on ? "#FFFFFF" : "#133A7C"}>{v.text || "—"}{v.text && v.t.unit ? ` ${v.t.unit}` : ""}</text>}
                  {pend && <text x={it.x + it.w - 10} y={it.y + 12} fontSize={11} fontWeight={700} fill="#B54708">?</text>}
                </g>
              );
            })}
          </svg>
        </div>
      </Card>
      <Card tight title={cur ? cur.label : "칸 고르기"}>
        {!cur ? <p className={`${FS.body} text-[#5B6470]`}>계통도에서 칸을 누르세요.</p> : (
          <div className="space-y-2" data-hmi-panel={cur.label}>
            {(cur.show ?? []).map((k) => {
              const t = tags.get(k);
              if (!t) return <KV key={k} k={k}><span className="text-[#8A929D]">태그 표에 없음</span></KV>;
              const v = snap?.[k];
              return (
                <KV key={k} k={<span className="inline-flex items-center gap-1">{t.label}<Pending tags={t.confirmed ? [] : [t]} /></span>}>
                  {t.type === "bit" ? <StateBox on={typeof v === "boolean" ? v : null} label={v === true ? "ON" : v === false ? "OFF" : "—"} /> : <Val text={valueText(t, v)} unit={t.unit} />}
                </KV>
              );
            })}
            <div className="flex flex-wrap gap-2 border-t border-[#E3E6EA] pt-2">
              {(cur.write ?? []).map((k) => tags.get(k)).filter((t): t is ITag => !!t && t.kind === "button").map((t) => {
                const key = `BUTTON:${t.key}`;
                return (
                  <Btn key={t.key} size="sm" kind={/off|close|stop/i.test(t.key) ? "danger" : "neutral"} lock={lock("BUTTON", key)} title={t.confirmed ? undefined : pendingNote(t)}
                    onClick={() => onAsk({ kind: "BUTTON", label: t.label, args: { tag: t.key }, key, note: bundle.plcHazardText })}>
                    {t.label}{!t.confirmed && <span className="text-[#B54708]">?</span>}
                  </Btn>
                );
              })}
            </div>
            {(cur.write ?? []).map((k) => tags.get(k)).filter((t): t is ITag => !!t && t.kind === "setpoint" && t.type === "word").map((t) => (
              <SetpointRow key={t.key} t={t} snap={snap} lock={lock} onAsk={onAsk} />
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
