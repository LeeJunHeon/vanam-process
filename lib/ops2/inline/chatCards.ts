// 인라인 스퍼터 구글챗 카드·글(순수 — DB·환경 변수 없음. lib/ops2/inline/chat.ts 가 쓰고, scripts/ops2-inline-ui-check.mjs 가 바로 확인한다).
// 카드 머리는 "In-Line Sputter"(챔버K v1 카드 머리·문구는 쓰지 않는다). 글에 대문자 코드는 넣지 않는다(사유는 묶음 reasons 이름).
// 보내는 것: 구역(ll·pc·auto) 공정 시작·끝(run_start·run_end), PLC 알람(plc/alarm — 래더 FIFO 의 알람 번호·글),
//   PLC 연결 끊김·복구(PLC_DISCONNECTED·PLC_RECOVERED), 오류 수준 사건. 동작 로그(plc/oplog)·통신 시간(plc/timing)은 보내지 않는다.
import { INLINE_NAME, INLINE_ZONE_LABEL, isInlineZone } from "./ids";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export type InlineChatKind = "run_start" | "run_end" | "alert" | "plc_link";
export type InlineEnv = { id: string; ts: Date; type: string; data: Obj };
export type InlineChatItem = { kind: InlineChatKind; msgId: string; title: string; body: Obj; key?: string; late?: boolean };
export type InlineLabels = { reason: (code: string | null) => string; zone: (z: string) => string; equipment: string };

export const CARD_HEADER = INLINE_NAME;
export const CARD_SUBTITLE = "장비 알림";
const RESULT: Record<string, string> = { done: "정상", aborted: "중단", error: "오류" };

/** 카드 한 장(Google Chat cardsV2) — 머리 In-Line Sputter · 장비 알림, 굵은 제목·부제·칸 */
export function card(cardId: string, title: string, subtitle: string, icon: string, fields: [string, string][]): Obj {
  const widgets: Obj[] = [{ textParagraph: { text: `<b>${icon} ${title}</b>` } }];
  if (subtitle) widgets.push({ textParagraph: { text: subtitle } });
  for (const [k, v] of fields) widgets.push({ decoratedText: { topLabel: k, text: v } });
  return { cardsV2: [{ cardId, card: { header: { title: CARD_HEADER, subtitle: CARD_SUBTITLE }, sections: [{ widgets }] } }] };
}

export const zoneName = (bundle: Obj | null, z: unknown): string => {
  const list = Array.isArray(bundle?.chambers) ? (bundle!.chambers as unknown[]) : [];
  const hit = list.filter(isObj).find((c) => c.key === z);
  if (hit && typeof hit.label === "string") return hit.label;
  return isInlineZone(z) ? INLINE_ZONE_LABEL[z] : "장비";
};

const dur = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}시간 ${m}분 ${x}초` : m ? `${m}분 ${x}초` : `${x}초`;
};

/** 챗으로 보내는 사건인가(사건 envelope data) */
export function isInlineAlert(d: Obj): boolean {
  const code = str(d.code);
  const c = isObj(d.context) ? d.context : {};
  if (code === "PLC_DISCONNECTED" || code === "PLC_RECOVERED") return true;
  if (c.source === "plc" && c.kind === "alarm") return true;
  return d.level === "error" || d.level === "critical";
}

/** envelope 들 → 챗 항목. runs = run id → {name, startedAt, endedAt}(DB 에서), kst = 시각 글 */
export function buildInlineItems(envs: InlineEnv[], L: InlineLabels, runs: Map<string, { name: string | null; recipeName: string | null; startedAt: Date | null; endedAt: Date | null }>,
  kst: (d: Date | null | undefined) => string): InlineChatItem[] {
  const out: InlineChatItem[] = [];
  for (const e of envs) {
    const d = e.data;
    if (e.type === "run_start") {
      const z = L.zone(String(d.chamber ?? ""));
      const r = runs.get(str(d.runId) ?? "");
      const name = r?.name || str(d.name) || "공정";
      out.push({ kind: "run_start", msgId: e.id, title: `공정 시작 · ${z} · ${name}`,
        body: card("inline-run", "공정 시작", `${z} · ${name}`, "ℹ️", [
          ["구역", z], ["장비", L.equipment], ["레시피", str(d.recipeName) ?? "—"], ["시작 시각", kst(r?.startedAt ?? e.ts)],
        ]) });
    } else if (e.type === "run_end") {
      const z = L.zone(String(d.chamber ?? ""));
      const r = runs.get(str(d.runId) ?? "");
      const result = str(d.result) ?? "";
      const ok = result === "done";
      const code = str(d.reasonCode);
      const fields: [string, string][] = [["구역", z], ["결과", RESULT[result] ?? (result || "—")]];
      fields.push(["소요", r?.startedAt && r.endedAt ? dur(r.endedAt.getTime() - r.startedAt.getTime()) : "알 수 없음(시작 기록 없음)"]);
      if (code) fields.push([ok ? "사유" : "원인", L.reason(code)]);
      // 장비 run_end summary.errorText — 오류·중단이면 마지막 PLC 알람 글(기록 탭 공정 이력과 같은 글)
      const sm = isObj(d.summary) ? d.summary : {};
      const err = str(sm.errorText);
      if (!ok && err) fields.push(["알람", err.slice(0, 300)]);
      out.push({ kind: "run_end", msgId: e.id, title: `공정 끝 · ${z} · ${RESULT[result] ?? "끝"}`,
        body: card("inline-run", "공정 끝", `${z} · ${r?.name || "공정"}`, ok ? "✅" : "❌", fields) });
    } else if (e.type === "event" && isInlineAlert(d)) {
      const code = str(d.code) ?? "";
      const c = isObj(d.context) ? d.context : {};
      const msg = String(d.message ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
      if (code === "PLC_DISCONNECTED" || code === "PLC_RECOVERED") {
        const up = code === "PLC_RECOVERED";
        const t = up ? "PLC 연결 복구" : "PLC 연결 끊김";
        out.push({ kind: "plc_link", msgId: e.id, title: `${t} · ${L.equipment}`,
          body: card("inline-plc", t, L.equipment, up ? "✅" : "❌", msg ? [["내용", msg]] : []) });
        continue;
      }
      // 장비 허브는 사건 값(dict)을 context 에 바로 펼친다(context.no·text — PLC 알람 번호), dict 가 아니면 context.data
      const no = c.no ?? (isObj(c.data) ? c.data.no : undefined);
      const alarm = c.source === "plc" && c.kind === "alarm";
      const head = alarm ? "PLC 알람" : L.reason(code) || "장비 오류";
      const text = `${d.level === "error" || d.level === "critical" ? "❌" : "⚠️"} ${INLINE_NAME} ${head}: ${msg || "—"}`;
      out.push({ kind: "alert", msgId: e.id, title: text, body: { text },
                 key: alarm ? `alarm|${String(no ?? msg)}` : `${code || "error"}|${String(c.chamber ?? "")}` });
    }
  }
  return out;
}
