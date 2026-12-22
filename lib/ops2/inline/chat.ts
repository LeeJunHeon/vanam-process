// 인라인 스퍼터(INLINE·INLINE-SIM) 구글챗 outbox 넣기 — ingest 가 커밋한 envelope 묶음 → 카드(lib/ops2/inline/chatCards.ts) → ops2_chat_outbox.
// 보내기·다시 보내기(30 s·2 분·10 분)·장비 연결 끊김은 챔버K 와 같은 lib/ops2/chat.ts 가 한다(같은 표·같은 타이머).
// 챔버K·챔버12 규칙 그대로: runMode prod 일 때만 보낸다(INLINE-SIM·sim·bench 는 skipped "보내지 않음(모드 …)"),
// 주소 환경변수가 없으면 skipped "주소 없음"(보내지 않음), 10 분 넘게 늦게 받은 원인은 skipped "늦게 받음"(공정 끝만 예외 — 카드에 표시).
// 같은 원인 envelope id 는 한 번만(msg_id UNIQUE). 같은 알람(번호)·오류는 공정당 한 번, 공정 밖은 10 분에 한 번.
// 주소(서버 환경변수, 커밋하지 않음): OPS2_CHAT_WEBHOOK_INLINE(공정 시작·끝), OPS2_CHAT_ALERT_WEBHOOK_INLINE(알람·PLC 끊김 — 없으면 공정용).
import type { Prisma } from "@/app/generated/prisma/client";
import { ops2Db } from "@/lib/ops2/db";
import { deviceBundle } from "@/lib/ops2/browser";
import { sendsChat, wakeChat, webhookOf, LATE_MS, type Channel } from "@/lib/ops2/chat";
import { fmtKst } from "@/lib/ops2/time";
import { INLINE_NAME } from "./ids";
import { buildInlineItems, isInlineAlert, zoneName, type InlineChatKind, type InlineEnv } from "./chatCards";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const REPEAT_MS = 10 * 60_000;
const CHANNEL: Record<InlineChatKind, Channel> = { run_start: "process", run_end: "process", alert: "alert", plc_link: "alert" };
const kst = (d: Date | null | undefined) => (d ? fmtKst(d.toISOString()) : "-");

export async function enqueueChatInline(equipment: string, envs: (InlineEnv & { instance: string; seq: number })[], now: Date): Promise<number> {
  const want = envs.filter((e) => e.type === "run_start" || e.type === "run_end" || (e.type === "event" && isInlineAlert(e.data)));
  if (!want.length) return 0;
  const dev = await ops2Db.ops2Device.findUnique({
    where: { equipment }, select: { runMode: true, label: true, clockSkewMs: true, webSchemaHash: true },
  });
  if (!dev) return 0;
  const bundle = (await deviceBundle(dev.webSchemaHash)) as Obj | null;
  const reasons = Array.isArray(bundle?.reasons) ? (bundle!.reasons as { code?: string; label?: string }[]) : [];
  const runIds = [...new Set(want.flatMap((e) => (str(e.data.runId) ? [e.data.runId as string] : [])))];
  const runs = new Map((runIds.length ? await ops2Db.ops2Run.findMany({
    where: { runId: { in: runIds } }, select: { runId: true, name: true, recipeName: true, startedAt: true, endedAt: true },
  }) : []).map((r) => [r.runId, r]));
  const evRuns = new Map((await ops2Db.ops2Event.findMany({
    where: { msgId: { in: want.filter((e) => e.type === "event").map((e) => e.id) } }, select: { msgId: true, runId: true },
  })).map((x) => [x.msgId, x.runId]));
  const items = buildInlineItems(want, {
    reason: (code) => (code ? reasons.find((r) => r.code === code)?.label ?? "장비 사유" : ""),
    zone: (z) => zoneName(bundle, z),
    equipment: `${INLINE_NAME}${equipment.endsWith("-SIM") ? " 시뮬레이터" : ""}${dev.label ? ` (${dev.label})` : ""}`,
  }, runs, kst);
  const byId = new Map(want.map((e) => [e.id, e]));
  const late = (id: string) => {
    const e = byId.get(id);
    return !!e && now.getTime() - (e.ts.getTime() - (dev.clockSkewMs ?? 0)) > LATE_MS;
  };
  // 반복 — 같은 key 가 이미 outbox 에 있으면(공정당 한 번, 공정 밖은 10 분 안) skipped
  const keys = [...new Set(items.flatMap((i) => (i.key ? [i.key] : [])))];
  const seen = new Map<string, { at: number; runId: string | null }>();
  if (keys.length) {
    const prev = await ops2Db.ops2ChatOutbox.findMany({
      where: { equipment, kind: "alert", status: { in: ["queued", "sent", "failed"] }, OR: keys.map((k) => ({ payload: { path: ["key"], equals: k } })) },
      select: { payload: true, createdAt: true },
    });
    for (const p of prev) {
      const k = isObj(p.payload) ? str(p.payload.key) : null;
      const r = isObj(p.payload) ? str(p.payload.runId) : null;
      if (k && (seen.get(k)?.at ?? 0) < p.createdAt.getTime()) seen.set(k, { at: p.createdAt.getTime(), runId: r });
    }
  }
  const mode = sendsChat(equipment, dev.runMode);
  const rows: Prisma.Ops2ChatOutboxCreateManyInput[] = [];
  for (const i of items) {
    const runId = i.kind === "alert" ? evRuns.get(i.msgId) ?? null : null;
    const isLate = late(i.msgId);
    let skip = !mode ? `보내지 않음(모드 ${dev.runMode ?? "?"})` : !webhookOf(equipment, CHANNEL[i.kind]) ? "주소 없음"
      : isLate && i.kind !== "run_end" ? "늦게 받음" : null;
    if (!skip && i.key) {
      const last = seen.get(i.key);
      if (last && (runId ? last.runId === runId : now.getTime() - last.at < REPEAT_MS)) skip = runId ? "반복(공정당 한 번)" : "반복(10 분 안)";
      else seen.set(i.key, { at: now.getTime(), runId });
    }
    const title = isLate && i.kind === "run_end" ? `${i.title} · 늦게 받음` : i.title;
    rows.push({ equipment, kind: i.kind, msgId: i.msgId,
                payload: { title, body: i.body, channel: CHANNEL[i.kind], ...(i.key ? { key: i.key } : {}), ...(runId ? { runId } : {}), ...(isLate ? { late: true } : {}) } as Prisma.InputJsonValue,
                status: skip ? "skipped" : "queued", lastError: skip, nextAt: skip ? null : now, createdAt: now });
  }
  const r = await ops2Db.ops2ChatOutbox.createMany({ data: rows, skipDuplicates: true });
  if (rows.some((x) => x.status === "queued")) wakeChat();
  return r.count;
}
