// 챔버K v2 장비 → 웹 받기(POST /api/ops2/uplink/ingest). 계약은 챔버K v2 common/messages.py 독스트링.
// - lease(같은 장비 ID 두 실행): 배치 전에 조건부 UPDATE 한 문장으로. 주인이 없거나·같은 실행이거나·
//   주인이 LEASE_MS 넘게 조용하면 받는다. 그 밖은 hello 가 있어도 409(v2 는 다시 연결할 때마다 hello 를 보낸다).
// - 배치 하나 = 트랜잭션 하나, 받은 순서대로. 표마다 한 번에 넣는다(메시지마다 왕복하지 않음).
//   같은 id 는 한 번만 저장(msg_id PK·UNIQUE), 이미 있던 것도 acked. 뒤따르는 처리는 새로 들어간 것에만.
// - 받지 못하는 envelope 은 ops2_bad_message 에 넣고 ack(안 하면 장비가 계속 다시 보낸다).
// - 배치가 데이터 오류(SQLSTATE 22xxx·23xxx)로 실패하면 하나씩 따로 — 혼자서도 데이터 오류인 것만 bad_message 로
//   (하나 때문에 보관함이 막히지 않게). 그 밖(연결 끊김·시간 초과·직렬화 충돌 …)은 버리지 않고 500(장비가 다시 보낸다).
// - 이미 bad_message 에 있는 id 는 다시 처리하지 않고 바로 acked(같은 묶음이 다시 와도 빠르게).
// - 같은 state(msgId)가 되풀이해 오면 저장도 시계 차 계산도 하지 않는다(W-30 보완 31) — 장비는 POST 마다 최신 state 하나를 싣는데,
//   1초 처리가 멈추면 같은 것이 계속 온다. 그 옛 시각으로 시계 차를 재면 옛 값이 지금 값으로 보이고 명령 만료(장비 시계)가 지난 시각이 된다.
// 챔버12(CH12·CH12-SIM — 같은 계약, 장비 v2/ch12/hub.py·uplink.py)만 더 하는 것(챔버K 동작은 그대로):
// - run_* 의 chamber(ch1·ch2·pc·tsp)·owner·recipeRev 를 ops2_run 열에. CH1·CH2 가 동시에 돌므로 사건이 붙을 열린 run 은
//   (실행, context.chamber) 마다 — shared 사건은 run 에 붙이지 않는다(context.data.run_id 가 있으면 그것).
// - snapshot_summary.runIds(챔버별 마지막 run id)를 ops2_summary.run_ids 에, run_id 는 data.runId(없으면 runIds 의 마지막).
// - 구글챗은 lib/ops2/ch12/chat.ts(v1 챔버12 카드)로.
// 챔버K 만 하는 것(W-30 보완 — 챔버12 는 그대로): 끊긴 때 받아 둔 정지는 다시 켠 실행에도 보내고(31), 끝 기록이 없는 앞 실행의 공정을 닫는다(34, closeLostRuns).
import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@/app/generated/prisma/client";
import { ops2Db } from "@/lib/ops2/db";
import { closeOthers, eventEnvelope, publishBrowser, type WireEnvelope } from "@/lib/ops2/hub";
import { clearResync, inFlightVersion, overriddenCurrent, pendingResync, storedValues } from "@/lib/ops2/config";
import { AUTO_RESYNC_BY, AUTO_RESYNC_CODE, autoResyncAction, autoResyncNote, baseDrift } from "@/lib/ops2/configDrift";
import { enqueueChat } from "@/lib/ops2/chat";
import { enqueueChatCh12 } from "@/lib/ops2/ch12/chat";
import { isCh12, isCh12Chamber } from "@/lib/ops2/ch12/ids";
import { HELD_STOP_KINDS } from "@/lib/ops2/chk/commandRules";

export const LEASE_MS = 30_000;
/** 끝 기록이 없는 공정을 웹이 닫을 때의 사유(화면 글은 components/ops2/chk/types.ts WEB_REASONS) */
export const RUN_END_MISSING = "RUN_END_MISSING";
const SCHEMA_RETRY_MS = 10 * 60_000;   // 해시가 다른 webSchema 를 받은 뒤 다시 달라고 하지 않는 시간
const RAW_MAX = 64 * 1024;

export function ingestMaxBytes(): number {
  const v = Number(process.env.OPS2_INGEST_MAX_BYTES);
  return Number.isInteger(v) && v > 0 ? v : 2 * 1024 * 1024;
}

type Obj = Record<string, unknown>;
type Tx = Prisma.TransactionClient;

export type Envelope = { id: string; instance: string; seq: number; ts: Date; type: string; data: Obj };
type Bad = { id: string; ackId: string | null; instance: string | null; reason: string; raw: unknown };

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
// 정수 칸은 int4 — 범위 밖이면 null(필수 칸이면 bad).
const int = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= -2147483648 && v <= 2147483647 ? v : null;
const json = (v: unknown) => v as Prisma.InputJsonValue;
const webId = () => `web-${randomUUID().replace(/-/g, "")}`;

// 시각은 1900~2200년 안만(밖이면 null — 필수 칸이면 bad).
const TS_MIN = Date.UTC(1900, 0, 1);
const TS_MAX = Date.UTC(2200, 0, 1);
function parseIso(v: unknown): Date | null {
  if (typeof v !== "string" || !v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) && t >= TS_MIN && t < TS_MAX ? new Date(t) : null;
}

/** 문자열(객체 키 포함)의 NUL(\u0000)을 지운다 — text·jsonb 가 받지 못해 묶음 전체가 실패하므로. JSON.parse 직후에. */
export function stripNul(v: unknown): unknown {
  if (typeof v === "string") return v.includes("\u0000") ? v.replaceAll("\u0000", "") : v;
  if (Array.isArray(v)) return v.map(stripNul);
  if (isObj(v)) {
    const out: Obj = {};
    for (const [k, x] of Object.entries(v)) out[k.includes("\u0000") ? k.replaceAll("\u0000", "") : k] = stripNul(x);
    return out;
  }
  return v;
}

/** Prisma·드라이버 어댑터 오류의 SQLSTATE(없으면 null — 연결 끊김·시간 초과 등). */
export function sqlState(e: unknown): string | null {
  const x = e as { cause?: { originalCode?: unknown }; meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } } };
  const c = x?.cause?.originalCode ?? x?.meta?.driverAdapterError?.cause?.originalCode;
  return typeof c === "string" ? c : null;
}
const isDataError = (code: string | null) => !!code && /^2[23][0-9A-Z]{3}$/.test(code);

// type 별로 저장에 꼭 필요한 것만 본다(계약의 required 중 장비가 null 을 보내기도 하는 것 — id 없는
// 노트북 명령의 cmd_result.cmdId 등 — 은 허용).
type FT = "str" | "int" | "obj" | "iso";
const REQUIRED: Record<string, [string, FT][]> = {
  hello: [["equipment", "str"], ["instance", "str"], ["webSchemaHash", "str"]],
  state: [],
  event: [["level", "str"], ["code", "str"], ["message", "str"]],
  run_start: [["runId", "str"]],
  run_end: [["runId", "str"]],
  snapshot_summary: [["from", "iso"], ["to", "iso"], ["rows", "int"], ["values", "obj"], ["quality", "obj"]],
  cmd_result: [["kind", "str"], ["status", "str"]],
  config_ack: [["status", "str"]],
};

function fieldOk(v: unknown, t: FT): boolean {
  if (t === "str") return typeof v === "string";
  if (t === "int") return int(v) !== null;
  if (t === "obj") return isObj(v);
  return parseIso(v) !== null;
}

function badOf(raw: unknown, reason: string): Bad {
  const rawId = isObj(raw) ? str(raw.id) : null;
  const id = rawId && rawId.length <= 200
    ? rawId
    : `bad-${createHash("sha256").update(JSON.stringify(raw) ?? "").digest("hex").slice(0, 32)}`;
  return { id, ackId: rawId, instance: isObj(raw) ? str(raw.instance) : null, reason, raw };
}

/** envelope 하나 검사. */
export function parseEnvelope(raw: unknown, equipment: string): { env: Envelope } | { bad: Bad } {
  const fail = (reason: string) => ({ bad: badOf(raw, reason) });
  if (!isObj(raw)) return fail("envelope 이 객체가 아님");
  const id = str(raw.id);
  if (!id || id.length > 64) return fail("id 형식(문자열 1~64)");
  const instance = str(raw.instance);
  if (!instance) return fail("instance 없음");
  const seq = int(raw.seq);
  if (seq === null) return fail("seq 형식(int32 정수)");
  const ts = parseIso(raw.ts);
  if (!ts) return fail("ts 형식(ISO, 1900~2200년)");
  const type = str(raw.type);
  const req = type ? REQUIRED[type] : undefined;
  if (!type || !req) return fail(`모르는 type ${String(raw.type).slice(0, 40)}`);
  if (!isObj(raw.data)) return fail("data 가 객체가 아님");
  for (const [k, t] of req) {
    if (!fieldOk(raw.data[k], t)) return fail(`${type}.data.${k} 형식(${t})`);
  }
  if (type === "hello" && raw.data.equipment !== equipment) {
    return fail(`hello.data.equipment(${String(raw.data.equipment).slice(0, 20)}) ≠ ${equipment}`);
  }
  return { env: { id, instance, seq, ts, type, data: raw.data } };
}

function rawText(raw: unknown): string {
  const s = typeof raw === "string" ? raw : JSON.stringify(raw) ?? String(raw);
  return s.length > RAW_MAX ? s.slice(0, RAW_MAX) : s;
}

// ───────────── lease ─────────────
export type Lease =
  | { ok: true; prev: string | null; prevSeen: Date | null }
  | { ok: false; holder: string | null; quietMs: number | null };

/** 정상 종료 끝 표시(W-25 C1 — 장비 마지막 POST 의 "bye": true) — 그 실행이 아직 주인이면 주인 자리를 바로 비운다.
 *  다시 켠 실행이 조용한 시간(LEASE_MS)을 기다리지 않고 바로 받아들여진다. 다른 실행이 주인이면 아무것도 하지 않는다.
 *  끝 표시가 없으면(죽은 실행·옛 장비·챔버12) 부르지 않으므로 지금과 같다. 돌려주는 값 = 비웠는가 */
export async function releaseLease(equipment: string, instance: string): Promise<boolean> {
  const n = await ops2Db.$executeRaw`
    UPDATE "process"."ops2_device" SET holder_instance = NULL, holder_seen_at = NULL
     WHERE equipment = ${equipment} AND holder_instance = ${instance}`;
  return n > 0;
}

/** 조건부 UPDATE 한 문장 — 동시에 와도 주인은 하나(경합하면 PostgreSQL 이 바뀐 행으로 조건을 다시 본다). */
export async function claimLease(equipment: string, instance: string, now: Date): Promise<Lease> {
  const stale = new Date(now.getTime() - LEASE_MS);
  const won = await ops2Db.$queryRaw<{ prev: string | null; prev_seen: Date | null }[]>`
    WITH prev AS (SELECT holder_instance, holder_seen_at FROM "process"."ops2_device" WHERE equipment = ${equipment})
    UPDATE "process"."ops2_device" d
       SET holder_instance = ${instance}, holder_seen_at = ${now}, last_seen_at = ${now}
     WHERE d.equipment = ${equipment}
       AND (d.holder_instance IS NULL OR d.holder_instance = ${instance}
            OR d.holder_seen_at IS NULL OR d.holder_seen_at < ${stale})
    RETURNING (SELECT holder_instance FROM prev) AS prev, (SELECT holder_seen_at FROM prev) AS prev_seen`;
  if (won.length) {
    const { prev, prev_seen } = won[0];
    closeOthers(equipment, instance);                  // 주인이 바뀌었으면(넘겨받음·주인 비우기 뒤) 다른 실행의 SSE 를 닫는다
    if (prev && prev !== instance) {
      const silentSec = prev_seen ? Math.round((now.getTime() - prev_seen.getTime()) / 1000) : null;
      const ev = await ops2Db.ops2Event.create({
        data: {
          msgId: webId(), equipment, instance, seq: 0, ts: now, receivedAt: now, level: "info",
          code: "INSTANCE_TAKEOVER",
          message: `실행 ${prev.slice(0, 8)} → ${instance.slice(0, 8)} 넘겨받음(이전 실행 ${silentSec ?? "?"} s 조용)`,
          source: "web", kind: "lease", context: { from: prev, to: instance, silentSec },
        },
      });
      publishBrowser(equipment, [eventEnvelope(ev)]);
    }
    return { ok: true, prev, prevSeen: prev_seen };
  }
  // 409 — 사건은 남기지 않는다(장비가 10 s 마다 다시 오므로). 마지막 409 만 장비 행에.
  const cur = await ops2Db.$queryRaw<{ holder_instance: string | null; holder_seen_at: Date | null }[]>`
    UPDATE "process"."ops2_device" SET conflict_instance = ${instance}, conflict_at = ${now}
     WHERE equipment = ${equipment}
    RETURNING holder_instance, holder_seen_at`;
  const seen = cur[0]?.holder_seen_at ?? null;
  return { ok: false, holder: cur[0]?.holder_instance ?? null, quietMs: seen ? now.getTime() - seen.getTime() : null };
}

// ───────────── 배치 ─────────────
// 해시가 다른 webSchema 를 받았을 때 그 해시로는 한동안 needWebSchema 를 주지 않는다(200 KB 무한 반복 방지).
const g = globalThis as unknown as { __ops2SchemaHold?: Map<string, number> };
const schemaHold = (g.__ops2SchemaHold ??= new Map<string, number>());

type Ctx = { equipment: string; instance: string; now: Date };

/** 브라우저로 보낼 envelope — hello 는 webSchema 를 뺀다 */
function wireOf(e: Envelope): WireEnvelope {
  let data = e.data;
  if (e.type === "hello" && "webSchema" in data) {
    data = { ...data };
    delete data.webSchema;
  }
  return { id: e.id, instance: e.instance, seq: e.seq, ts: e.ts.toISOString(), type: e.type, data };
}

type Applied = { acked: string[]; wire: WireEnvelope[]; ok: Envelope[]; resynced: string[] };

/** 장비 버전의 기준 행(그보다 큰 resync 행이 있으면 그것) — currentConfig 와 같은 규칙(트랜잭션 안) */
async function baseRowOf(tx: Tx, equipment: string, cv: number | null) {
  if (cv === null) return null;
  const sel = { version: true, paramSchemaHash: true, paramValues: true } as const;
  const [row, rs] = await Promise.all([
    tx.ops2ConfigVersion.findUnique({ where: { equipment_version: { equipment, version: cv } }, select: sel }),
    tx.ops2ConfigVersion.findFirst({ where: { equipment, kind: "resync", version: { gt: cv } }, orderBy: { version: "desc" }, select: sel }),
  ]);
  return rs ?? row;
}

/** 끝 기록(run_end)이 없는 앞 실행의 공정을 닫는다(W-30 보완 34, 챔버K) — 정전 등으로 프로그램이 끝을 남기지 못한 것.
 *  끝 시각 = 그 실행의 마지막 연락·그 공정의 마지막 사건·1분 요약 중 가장 늦은 것(보관함에 남은 것이 더 오면 그만큼 뒤로).
 *  end_msg_id 를 비워 두므로 진짜 run_end 가 늦게 오면 그 값으로 바뀐다. 알림(구글챗)은 보내지 않는다 */
async function closeLostRuns(tx: Tx, ctx: Ctx, all: boolean, instances: string[]): Promise<void> {
  const { equipment } = ctx;
  const lost = await tx.ops2Run.findMany({
    where: { equipment, NOT: { instance: ctx.instance }, startedAt: { not: null }, endMsgId: null,
             OR: [...(all ? [{ endedAt: null }] : []), { instance: { in: instances } }] },
    select: { runId: true, instance: true, startedAt: true, endedAt: true },
  });
  if (!lost.length) return;
  const dev = await tx.ops2Device.findUnique({ where: { equipment }, select: { clockSkewMs: true } });
  const seen = new Map((await tx.ops2Instance.findMany({
    where: { instance: { in: [...new Set(lost.map((r) => r.instance))] } }, select: { instance: true, lastSeenAt: true },
  })).map((i) => [i.instance, i.lastSeenAt.getTime() + (dev?.clockSkewMs ?? 0)]));      // 웹 시계 → 장비 시계(공정 시각과 같게)
  for (const r of lost) {
    const [ev, sum] = await Promise.all([
      tx.ops2Event.aggregate({ where: { equipment, runId: r.runId }, _max: { ts: true } }),
      tx.ops2Summary.aggregate({ where: { equipment, runId: r.runId }, _max: { toTs: true } }),
    ]);
    const at = Math.max(r.startedAt!.getTime(), seen.get(r.instance) ?? 0, ev._max.ts?.getTime() ?? 0, sum._max.toTs?.getTime() ?? 0);
    if (r.endedAt && r.endedAt.getTime() >= at) continue;
    await tx.ops2Run.updateMany({ where: { runId: r.runId, endMsgId: null },
                                  data: { endedAt: new Date(at), result: "error", reasonCode: RUN_END_MISSING } });
  }
}

/** 메시지 묶음 하나를 트랜잭션 하나로. 돌려주는 값 = acked·브라우저로 보낼 envelope(커밋되면 유효) */
async function applyBatch(tx: Tx, ctx: Ctx, raws: unknown[]): Promise<Applied> {
  const { equipment, now } = ctx;
  const ok: Envelope[] = [];
  const bads: Bad[] = [];
  for (const raw of raws) {
    const r = parseEnvelope(raw, equipment);
    if ("env" in r) ok.push(r.env);
    else bads.push(r.bad);
  }
  const of = (t: string) => ok.filter((e) => e.type === t);
  const hellos = of("hello");
  const states = of("state");
  const runMsgs = ok.filter((e) => e.type === "run_start" || e.type === "run_end");
  const events = of("event");
  const sums = of("snapshot_summary");
  const results = of("cmd_result");
  const acks = of("config_ack");
  const devicePatch: Prisma.Ops2DeviceUpdateInput = {};
  const resynced: string[] = [];
  const extraWire: WireEnvelope[] = [];                 // 웹이 만든 사건(자동 기준 행 — W-23 F)

  // ── hello: 실행·장비 정보, 웹 묶음, 설정 첫 기준값(장비 저장 값 — 묶음 params[].stored)·resync ──
  // lastHello._overriddenCurrent = 덮어쓴 키의 실행 값(묶음 current — 묶음이 올 때만 알 수 있어 다음 hello 로 이어 간다)
  for (const h of hellos) {
    const { webSchema, ...d } = h.data;
    const helloKeys = Array.isArray(d.overriddenKeys) ? d.overriddenKeys.map(String) : [];
    let ovCur: Obj = {};
    if (isObj(webSchema) && webSchema.hash === d.webSchemaHash) ovCur = overriddenCurrent(webSchema);
    else {
      const prev = await tx.ops2Device.findUnique({ where: { equipment }, select: { lastHello: true } });
      const was = isObj(prev?.lastHello) && isObj(prev.lastHello._overriddenCurrent) ? prev.lastHello._overriddenCurrent : {};
      for (const k of helloKeys) if (k in was) ovCur[k] = was[k];
    }
    const fields = {
      program: str(d.program), version: str(d.version), runMode: str(d.runMode), schemaHash: str(d.schemaHash),
      webSchemaHash: d.webSchemaHash as string, configVersion: int(d.configVersion),
      snapshotColumns: Array.isArray(d.snapshotColumns) ? json(d.snapshotColumns) : undefined,
      commandKinds: Array.isArray(d.commandKinds) ? json(d.commandKinds) : undefined,
      writesAllowed: typeof d.writesAllowed === "boolean" ? d.writesAllowed : null,
      helloAt: now, lastSeenAt: now,
    };
    // 다른 실행 앞으로 만든 pending 은 보내지 않는다(sent 는 그대로 — 그 실행의 cmd_result 가 보관함에서 늦게 올 수 있음).
    // 챔버K 의 PROCESS_STOP·ALL_STOP 은 남겨 둔다 — 유효 시간 안에 다시 켠 프로그램이면 그 실행에 보낸다
    await tx.ops2Command.updateMany({
      where: { equipment, status: "pending", NOT: { targetInstance: h.instance },
               ...(isCh12(equipment) ? {} : { kind: { notIn: [...HELD_STOP_KINDS] } }) },
      data: { status: "expired", reasonCode: "INSTANCE_CHANGED", resultAt: now },
    });
    await tx.ops2Instance.upsert({
      where: { instance: h.instance },
      create: { instance: h.instance, equipment, firstSeenAt: now, ...fields },
      update: fields,
    });
    const deviceUtc = parseIso(d.deviceUtc);
    Object.assign(devicePatch, {
      runMode: fields.runMode, program: fields.program, version: fields.version, schemaHash: fields.schemaHash,
      webSchemaHash: fields.webSchemaHash, configVersion: fields.configVersion, writesAllowed: fields.writesAllowed,
      lastHello: json({ ...d, _overriddenCurrent: ovCur }), lastHelloAt: now,
      ...(deviceUtc ? { clockSkewMs: deviceUtc.getTime() - now.getTime() } : {}),
    });

    if (isObj(webSchema)) {
      const hash = d.webSchemaHash as string;
      if (webSchema.hash === hash) {
        await tx.ops2WebSchema.createMany({
          data: [{ hash, version: int(webSchema.version), paramSchemaHash: str(webSchema.paramSchemaHash),
                   bundle: json(webSchema), firstEquipment: equipment, receivedAt: now }],
          skipDuplicates: true,
        });
        const top = await tx.ops2ConfigVersion.findFirst({ where: { equipment }, orderBy: { version: "desc" }, select: { version: true } });
        const rs = pendingResync(equipment);
        if (!top) {
          await tx.ops2ConfigVersion.createMany({
            data: [{ equipment, version: int(d.configVersion) ?? 0, kind: "import", paramValues: json(storedValues(webSchema)),
                     paramSchemaHash: str(webSchema.paramSchemaHash), createdBy: "device", createdAt: now,
                     note: "장비 저장 값" }],
            skipDuplicates: true,
          });
        } else if (rs) {
          // 장비 저장 값으로 기준 다시 읽기 — 장비 버전·웹 최대보다 큰 번호(명령은 보내지 않음)
          const cv = int(d.configVersion);
          await tx.ops2ConfigVersion.create({
            data: { equipment, version: Math.max(top.version, cv ?? 0) + 1, kind: "resync", paramValues: json(storedValues(webSchema)),
                    paramSchemaHash: str(webSchema.paramSchemaHash), createdBy: rs.by, createdAt: now,
                    note: `장비 저장 값으로 기준 다시 읽기(장비 v${cv ?? "?"})${rs.note ? ` — ${rs.note}` : ""}` },
          });
        }
        else if (!isCh12(equipment)) {
          // W-23 F: 프로그램 판이 바뀌어 묶음이 기준 행과 어긋나면 그 stored 로 기준 행을 자동으로(적용·되돌리기 대기 중이면 화면 띠만)
          const cv = int(d.configVersion);
          const base = await baseRowOf(tx, equipment, cv);
          const drift = baseDrift(base, webSchema);
          if (drift && autoResyncAction(drift, await inFlightVersion(tx, equipment, cv, now)) === "create") {
            const version = Math.max(top.version, cv ?? 0) + 1;
            const note = autoResyncNote(drift, cv);
            await tx.ops2ConfigVersion.create({
              data: { equipment, version, kind: "resync", paramValues: json(storedValues(webSchema)),
                      paramSchemaHash: str(webSchema.paramSchemaHash), createdBy: AUTO_RESYNC_BY, createdAt: now, note },
            });
            const ev = await tx.ops2Event.create({
              data: { msgId: webId(), equipment, instance: h.instance, seq: 0, ts: now, receivedAt: now, level: "info",
                      code: AUTO_RESYNC_CODE, message: note, source: "web", kind: "config_base",
                      context: json({ data: { version, from: base?.version ?? null, deviceVersion: cv, schema: drift.schema, missing: drift.missing } }) },
            });
            extraWire.push(eventEnvelope(ev));
          }
        }
        if (rs) resynced.push(equipment);
      } else {
        schemaHold.set(hash, now.getTime() + SCHEMA_RETRY_MS);
        bads.push({ id: `schema-${h.id}`, ackId: null, instance: h.instance,
                    reason: `장비 정의 해시 불일치(받은 정의 ${String(webSchema.hash).slice(0, 12)} ≠ hello ${hash.slice(0, 12)}) — 저장하지 않음`,
                    raw: { id: h.id, bundleHash: webSchema.hash, helloHash: hash } });
      }
    }
  }

  // ── 받지 못한 것 ──
  if (bads.length) {
    await tx.ops2BadMessage.createMany({
      data: bads.map((b) => ({ id: b.id, equipment, instance: b.instance, receivedAt: now, reason: b.reason,
                               raw: rawText(b.raw) })),
      skipDuplicates: true,
    });
  }

  // ── 사건이 붙을 열린 run: 배치 전 DB 상태에서 시작해 배치 순서대로 따라간다 ──
  //    챔버12 는 (실행, 챔버)마다 — 열쇠 "실행|챔버"(챔버K 는 "실행|" 하나 — 예전과 같다)
  const ch12 = isCh12(equipment);
  const chamberOf = (v: unknown) => (ch12 && isCh12Chamber(v) ? v : "");
  const evChamber = (e: Envelope) => chamberOf(isObj(e.data.context) ? e.data.context.chamber : null);
  const evInstances = [...new Set(events.map((e) => e.instance))];
  const openRun = new Map<string, string>();
  if (evInstances.length) {
    const open = await tx.ops2Run.findMany({
      // 끝 기록(run_end)을 받지 못한 것 — 웹이 닫은 공정(endMsgId 없음)에도 보관함에서 늦게 온 사건을 붙인다
      where: { equipment, instance: { in: evInstances }, endMsgId: null, startedAt: { not: null } },
      orderBy: { startedAt: "desc" },
      select: { runId: true, instance: true, chamber: true },
    });
    for (const r of open) {
      const k = `${r.instance}|${chamberOf(r.chamber)}`;
      if (!openRun.has(k)) openRun.set(k, r.runId);
    }
  }
  const eventRun = new Map<string, string | null>();
  for (const e of ok) {
    const k = `${e.instance}|${e.type === "event" ? evChamber(e) : chamberOf(e.data.chamber)}`;
    if (e.type === "run_start") openRun.set(k, e.data.runId as string);
    else if (e.type === "run_end" && openRun.get(k) === e.data.runId) openRun.delete(k);
    else if (e.type === "event") {
      const ctxObj = isObj(e.data.context) ? e.data.context : null;
      const cd = ctxObj && isObj(ctxObj.data) ? ctxObj.data : null;
      // 챔버12 shared 사건(PLC·카메라·웹 연결 …)은 run 에 붙이지 않는다
      const shared = ch12 && !evChamber(e);
      eventRun.set(e.id, (cd && str(cd.run_id)) || (shared ? null : openRun.get(k)) || null);
    }
  }

  // ── 공정(run): run_start·run_end 가 어느 순서로 와도 한 행 ──
  if (runMsgs.length) {
    const ids = [...new Set(runMsgs.map((e) => e.data.runId as string))];
    const have = new Map((await tx.ops2Run.findMany({
      where: { runId: { in: ids } }, select: { runId: true, startMsgId: true, endMsgId: true },
    })).map((r) => [r.runId, r]));
    const creates = new Map<string, Prisma.Ops2RunCreateManyInput>();
    const updates = new Map<string, Prisma.Ops2RunUpdateInput>();
    for (const e of runMsgs) {
      const runId = e.data.runId as string;
      const d = e.data;
      const isStart = e.type === "run_start";
      const fields = isStart
        ? { startMsgId: e.id, recipeName: str(d.recipeName), startedBy: str(d.by), name: str(d.name),
            stepNo: int(d.stepNo), params: isObj(d.params) ? json(d.params) : undefined,
            blocks: Array.isArray(d.blocks) ? json(d.blocks) : undefined, configVersion: int(d.configVersion),
            startedAt: e.ts,
            // 챔버12 — 챔버K 메시지에는 없는 칸(undefined 면 쓰지 않음)
            ...(str(d.chamber) ? { chamber: str(d.chamber) } : {}), ...(str(d.owner) ? { owner: str(d.owner) } : {}),
            ...(int(d.recipeRev) !== null ? { recipeRev: int(d.recipeRev) } : {}) }
        : { endMsgId: e.id, endedAt: e.ts, result: str(d.result), reasonCode: str(d.reasonCode),
            summary: isObj(d.summary) ? json(d.summary) : undefined,
            ...(str(d.chamber) ? { chamber: str(d.chamber) } : {}) };
      const cur = have.get(runId);
      if (cur) {
        if (isStart ? cur.startMsgId : cur.endMsgId) continue;              // 이미 받음(같은 메시지 다시 등)
        if (isStart) cur.startMsgId = e.id; else cur.endMsgId = e.id;
        updates.set(runId, { ...updates.get(runId), ...fields });
      } else {
        const c = creates.get(runId);
        if (c && (isStart ? c.startMsgId : c.endMsgId)) continue;
        creates.set(runId, { ...(c ?? { runId, equipment, instance: e.instance }), ...fields });
      }
    }
    if (creates.size) await tx.ops2Run.createMany({ data: [...creates.values()], skipDuplicates: true });
    for (const [runId, data] of updates) await tx.ops2Run.update({ where: { runId }, data });
  }

  // ── 사건 ──
  if (events.length) {
    await tx.ops2Event.createMany({
      data: events.map((e) => {
        const d = e.data;
        const c = isObj(d.context) ? d.context : null;
        return {
          msgId: e.id, equipment, instance: e.instance, seq: e.seq, runId: eventRun.get(e.id) ?? null, ts: e.ts,
          receivedAt: now, level: d.level as string, code: d.code as string, ruleId: str(d.ruleId),
          message: d.message as string, source: c ? str(c.source) : null, kind: c ? str(c.kind) : null,
          context: c ? json(c) : undefined,
        };
      }),
      skipDuplicates: true,
    });
  }

  // ── 1분 요약: 공정 중인 것만(같은 장비·instance 의 run 중 started_at < to, 끝 기록이 없거나 ended_at > from) ──
  if (sums.length) {
    const span = sums.map((e) => ({ e, from: parseIso(e.data.from)!, to: parseIso(e.data.to)! }));
    const maxTo = new Date(Math.max(...span.map((s) => s.to.getTime())));
    const minFrom = new Date(Math.min(...span.map((s) => s.from.getTime())));
    const runs = await tx.ops2Run.findMany({
      where: { equipment, instance: { in: [...new Set(sums.map((e) => e.instance))] },
               startedAt: { lt: maxTo }, OR: [{ endMsgId: null }, { endedAt: { gt: minFrom } }] },
      orderBy: { startedAt: "desc" },
      select: { runId: true, instance: true, startedAt: true, endedAt: true, endMsgId: true },
    });
    const keep = span.flatMap(({ e, from, to }) => {
      // 챔버12 — runIds(챔버별 마지막 run id)가 있으면 그 run 들에(run_id = data.runId, 없으면 마지막 것)
      const ids = ch12 && isObj(e.data.runIds)
        ? [...new Set(Object.values(e.data.runIds).filter((v): v is string => typeof v === "string" && !!v))] : [];
      if (ids.length) {
        return [{ msgId: e.id, equipment, instance: e.instance, runId: str(e.data.runId) ?? ids[ids.length - 1], fromTs: from, toTs: to,
                  rowCount: e.data.rows as number, stats: json(e.data.values), quality: json(e.data.quality), runIds: json(ids) }];
      }
      const r = runs.find((x) => x.instance === e.instance && x.startedAt! < to && (!x.endMsgId || !x.endedAt || x.endedAt > from));
      return r ? [{ msgId: e.id, equipment, instance: e.instance, runId: r.runId, fromTs: from, toTs: to,
                    rowCount: e.data.rows as number, stats: json(e.data.values), quality: json(e.data.quality) }] : [];
    });
    if (keep.length) await tx.ops2Summary.createMany({ data: keep, skipDuplicates: true });
  }

  // ── 끝 기록이 없는 앞 실행의 공정 닫기(W-30 보완 34, 챔버K) — 새 실행의 hello 때 모두, 앞 실행이 남긴 메시지가 오면 그 실행 것 ──
  if (!ch12) {
    const left = [...new Set(ok.map((e) => e.instance).filter((i) => i !== ctx.instance))];
    if (hellos.length || left.length) await closeLostRuns(tx, ctx, hellos.length > 0, left);
  }

  // ── 명령 결과: 같은 장비·id 의 명령이 있으면 결과 칸(결과가 아직 없을 때만 — 처음 것), 없으면 새 행(노트북 명령 등).
  //    다시 보낸 명령에 장비가 같은 cmd_result 를 새 envelope 으로 다시 보내도 처음 결과·시각을 덮지 않는다 ──
  if (results.length) {
    const idOf = (e: Envelope) => str(e.data.cmdId) || `hmi-${e.id}`;
    const have = new Map((await tx.ops2Command.findMany({
      where: { equipment, id: { in: [...new Set(results.map(idOf))] } },
      select: { id: true, resultMsgId: true },
    })).map((c) => [c.id, c]));
    const creates = new Map<string, Prisma.Ops2CommandCreateManyInput>();
    for (const e of results) {
      const d = e.data;
      const id = idOf(e);
      const result = { status: d.status as string, reasonCode: str(d.reasonCode), detail: str(d.detail),
                       resultAt: e.ts, resultMsgId: e.id, resultInstance: e.instance, resultReceivedAt: now };
      const cur = have.get(id);
      if (cur) {
        if (cur.resultMsgId) continue;                                 // 이미 결과 있음(같은 결과의 반복)
        cur.resultMsgId = e.id;
        await tx.ops2Command.updateMany({ where: { id, equipment, resultMsgId: null }, data: result });
      } else if (!creates.has(id)) {
        creates.set(id, { id, equipment, targetInstance: e.instance, origin: str(d.source) ?? "hmi",
                          kind: d.kind as string, args: {}, requestedBy: str(d.by) ?? "local", requestedAt: e.ts,
                          ...result });
      }
    }
    if (creates.size) await tx.ops2Command.createMany({ data: [...creates.values()], skipDuplicates: true });
    // CONFIG_APPLY 가 명령 검사(조건)에서 거부되면 config_ack 가 오지 않는다 — 그 명령의 버전 행에 거부를 적는다
    // (ackAt 은 비워 둔다: 같은 배치의 config_ack 가 있으면 그것이 덮는다)
    for (const e of results) {
      const d = e.data;
      if (d.kind !== "CONFIG_APPLY" || d.status !== "rejected" || !str(d.cmdId)) continue;
      await tx.ops2ConfigVersion.updateMany({
        where: { equipment, cmdId: str(d.cmdId)!, ackStatus: null },
        data: { ackStatus: "rejected", reasonCode: str(d.reasonCode), errors: str(d.detail) ? json([str(d.detail)]) : undefined },
      });
    }
  }

  // ── 설정 결과(config_ack) — (장비, 버전) 행에 ack 칸(W-5) ──
  // - 행이 있으면 마지막 ack 로(장비 시각이 더 이른 ack 는 건너뜀). 같은 버전 두 번째 ack(pending_idle → kind idle applied)는
  //   상태를 바꾸고 appliedKeys 는 합치고 changes 는 덮지 않고 이어 붙인다.
  // - 행이 없는 버전(되돌리기 — 장비가 지금 + 1 로 새로 매김, 노트북에서 생긴 버전)은 values 가 실려 오면 행을 만든다
  //   (kind = ack kind, createdBy = by). values 가 없으면 지금처럼 사건 CONFIG_ACK 만(warn).
  // - 되돌리기가 웹의 거부·미응답 버전과 같은 번호를 쓰면(웹 번호가 장비보다 앞서 있을 때) 장비 값으로 그 행을 고쳐 쓴다.
  // 결과마다 사건 CONFIG_ACK 도 남긴다(사건 표·공정 기록에서 보이게).
  if (acks.length) {
    const versions = [...new Set(acks.map((e) => int(e.data.version)).filter((v): v is number => v !== null))];
    type Have = { version: number; ackMsgId: string | null; ackAt: Date | null; ackStatus: string | null; kind: string;
                  changes: unknown; appliedKeys: unknown; cmdId: string | null };
    const have = new Map<number, Have>((await tx.ops2ConfigVersion.findMany({
      where: { equipment, version: { in: versions } },
      select: { version: true, ackMsgId: true, ackAt: true, ackStatus: true, kind: true, changes: true, appliedKeys: true, cmdId: true },
    })).map((r) => [r.version, r]));
    const evs: Prisma.Ops2EventCreateManyInput[] = [];
    const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
    for (const e of [...acks].sort((a, b) => a.ts.getTime() - b.ts.getTime() || a.seq - b.seq)) {
      const d = e.data;
      const v = int(d.version);
      const kind = str(d.kind) ?? "apply";
      const ackCols = {
        ackStatus: d.status as string, ackAt: e.ts, reasonCode: str(d.reasonCode), ackMsgId: e.id,
        errors: Array.isArray(d.errors) && d.errors.length ? json(d.errors) : undefined,
        pendingKeys: Array.isArray(d.pendingKeys) ? json(d.pendingKeys) : undefined,
        overriddenKeys: Array.isArray(d.overriddenKeys) && d.overriddenKeys.length ? json(d.overriddenKeys) : undefined,
      };
      const cur = v === null ? undefined : have.get(v);
      let note = "";
      if (cur && cur.ackMsgId === e.id) continue;                       // 같은 ack 다시
      const rewrite = cur && kind === "rollback" && isObj(d.values)
        && (cur.ackStatus === "rejected" || (cur.ackStatus === null && cur.kind !== "rollback"));
      if (cur && !rewrite) {
        if (cur.ackAt && e.ts < cur.ackAt) continue;                     // 늦게 온 옛 ack
        const seenCh = new Set<string>();                               // 웹이 적은 바꿈과 장비 changes 가 겹치면 하나만
        const changes = [...list(cur.changes), ...list(d.changes)].filter((c) => {
          const k = JSON.stringify(isObj(c) ? [c.key, c.old, c.new] : c);
          return !seenCh.has(k) && !!seenCh.add(k);
        });
        const applied = [...new Set([...list(cur.appliedKeys), ...list(d.appliedKeys)].map(String))];
        await tx.ops2ConfigVersion.update({
          where: { equipment_version: { equipment, version: v! } },
          data: { ...ackCols, appliedKeys: json(applied), changes: changes.length ? json(changes) : undefined },
        });
        Object.assign(cur, { ackMsgId: e.id, ackAt: e.ts, ackStatus: d.status as string, changes, appliedKeys: applied });
      } else if (v !== null && isObj(d.values)) {
        const row = {
          kind, paramValues: json(d.values), createdBy: str(d.by) ?? "device", createdAt: e.ts, cmdId: null,
          note: rewrite ? `장비 되돌리기가 웹 버전 ${v}(${cur!.ackStatus ?? "응답 없음"})와 같은 번호 — 장비 값으로 고쳐 씀` : null,
          ...ackCols, appliedKeys: json(list(d.appliedKeys)), changes: list(d.changes).length ? json(d.changes) : undefined,
        };
        await tx.ops2ConfigVersion.upsert({
          where: { equipment_version: { equipment, version: v } },
          create: { equipment, version: v, ...row },
          update: row,
        });
        have.set(v, { version: v, ackMsgId: e.id, ackAt: e.ts, ackStatus: d.status as string, kind, changes: d.changes,
                      appliedKeys: d.appliedKeys, cmdId: null });
        note = rewrite ? " — 웹 버전 행을 장비 값으로 고침" : " — 웹에 없던 버전, 행을 만듦";
      } else {
        note = " — 웹에 그 버전 행이 없고 값도 없어 사건으로만";
      }
      evs.push({ msgId: e.id, equipment, instance: e.instance, seq: e.seq, ts: e.ts, receivedAt: now,
                 level: d.status === "rejected" || note.includes("사건으로만") ? "warn" : "info", code: "CONFIG_ACK",
                 message: `설정 버전 ${v ?? "?"} ${kind} ${String(d.status)}${d.reasonCode ? ` (${String(d.reasonCode)})` : ""}${note}`,
                 source: "config", kind, context: json(d) });
    }
    if (evs.length) await tx.ops2Event.createMany({ data: evs, skipDuplicates: true });
  }

  // ── 최신 state(배치의 마지막 것) — 이미 저장한 것이 되풀이해 온 것이면 아무것도 하지 않는다(시계 차도 다시 재지 않는다) ──
  const st = states.length ? states[states.length - 1] : null;
  const same = st ? (await tx.ops2State.findUnique({ where: { equipment }, select: { msgId: true } }))?.msgId === st.id : false;
  if (st && !same) {
    const row = { instance: st.instance, msgId: st.id, seq: st.seq, ts: st.ts, receivedAt: now,
                  procState: str(st.data.procState), runId: str(st.data.runId), data: json(st.data) };
    await tx.ops2State.upsert({ where: { equipment }, create: { equipment, ...row }, update: row });
    // 시계 차: hello 가 없으면 state ts 로(state 는 최대 1 s 늦게 만들어진 것)
    if (!hellos.length) devicePatch.clockSkewMs = st.ts.getTime() - now.getTime();
  }

  if (Object.keys(devicePatch).length) await tx.ops2Device.update({ where: { equipment }, data: devicePatch });
  await tx.ops2Instance.updateMany({ where: { instance: ctx.instance }, data: { lastSeenAt: now } });

  return {
    acked: [
      ...ok.filter((e) => e.type !== "state" && e.type !== "hello").map((e) => e.id),
      ...bads.map((b) => b.ackId).filter((v): v is string => !!v),
    ],
    wire: [...ok.map(wireOf), ...extraWire],
    ok, resynced,
  };
}

const TX_OPTS = { timeout: 10_000, maxWait: 5_000 };

export type IngestResult = { acked: string[]; needWebSchema: boolean; fallback: number };

export async function processIngest(ctx: Ctx, all: unknown[]): Promise<IngestResult> {
  // 이미 bad_message 에 있는 id 는 다시 처리하지 않고 acked
  const rawIds = [...new Set(all.flatMap((m) => (isObj(m) && typeof m.id === "string" ? [m.id] : [])))];
  const known = new Set(rawIds.length
    ? (await ops2Db.ops2BadMessage.findMany({ where: { id: { in: rawIds } }, select: { id: true } })).map((b) => b.id)
    : []);
  const messages = known.size ? all.filter((m) => !(isObj(m) && known.has(m.id as string))) : all;

  let acked: string[] = [...known];
  let wire: WireEnvelope[] = [];
  let done: Envelope[] = [];
  let fallback = 0;
  const take = (r: Applied) => {
    acked.push(...r.acked);
    wire.push(...r.wire);
    done.push(...r.ok);
    for (const e of r.resynced) clearResync(e);
  };
  try {
    take(await ops2Db.$transaction((tx) => applyBatch(tx, ctx, messages), TX_OPTS));
  } catch (batchErr) {
    // 데이터 오류일 때만 하나씩 따로. 혼자서도 데이터 오류면 bad_message 로 넣고 ack.
    // 그 밖(연결 끊김·시간 초과·40001·40P01·코드 없음)은 던진다(500 — 장비가 나중에 다시 보낸다).
    const code = sqlState(batchErr);
    if (!isDataError(code)) throw batchErr;
    console.error("[ops2/ingest] 배치 실패 — 하나씩 처리", ctx.equipment, code);
    acked = [...known];
    wire = [];
    done = [];
    for (const raw of messages) {
      try {
        take(await ops2Db.$transaction((tx) => applyBatch(tx, ctx, [raw]), TX_OPTS));
      } catch (e) {
        const one = sqlState(e);
        if (!isDataError(one)) throw e;
        fallback += 1;
        const b = badOf(raw, `처리 실패 SQLSTATE ${one}: ${String((e as Error)?.message ?? e).slice(0, 300)}`);
        await ops2Db.ops2BadMessage.createMany({
          data: [{ id: b.id, equipment: ctx.equipment, instance: b.instance, receivedAt: ctx.now, reason: b.reason,
                   raw: rawText(raw) }],
          skipDuplicates: true,
        });
        if (b.ackId) acked.push(b.ackId);
      }
    }
  }

  // 커밋된 것만 화면으로(이미 받았던 것이 다시 와도 화면이 envelope id 로 거른다)
  publishBrowser(ctx.equipment, wire);
  // 구글챗 알림(W-6) — 커밋된 것으로 outbox 에(같은 원인 envelope id 는 한 번만). 실패해도 ingest 는 그대로
  if (done.length) {
    await (isCh12(ctx.equipment) ? enqueueChatCh12 : enqueueChat)(ctx.equipment, done, ctx.now).catch((e) =>
      console.error("[ops2/chat] outbox 넣기 실패", ctx.equipment, String((e as Error)?.message ?? e).slice(0, 300)));
  }

  // needWebSchema 는 hello 가 있는 POST 만: 묶음이 없거나 이 장비의 설정 기준값이 없으면
  let needWebSchema = false;
  const hello = messages
    .map((m) => parseEnvelope(m, ctx.equipment))
    .flatMap((r) => ("env" in r && r.env.type === "hello" ? [r.env] : []))
    .pop();
  if (hello) {
    const hash = hello.data.webSchemaHash as string;
    const hold = schemaHold.get(hash);
    if (!hold || hold < ctx.now.getTime()) {
      const [ws, base, dev] = await Promise.all([
        ops2Db.ops2WebSchema.findUnique({ where: { hash }, select: { hash: true, paramSchemaHash: true } }),
        ops2Db.ops2ConfigVersion.findFirst({ where: { equipment: ctx.equipment }, select: { version: true } }),
        ops2Db.ops2Device.findUnique({ where: { equipment: ctx.equipment }, select: { lastHello: true } }),
      ]);
      // 덮어쓴 키가 바뀌었는데 그 실행 값을 모르면(묶음으로만 온다) 한 번 더 달라고 한다
      const lh = isObj(dev?.lastHello) ? dev.lastHello : {};
      const keys = Array.isArray(hello.data.overriddenKeys) ? hello.data.overriddenKeys.map(String) : [];
      const ovKnown = isObj(lh._overriddenCurrent) ? lh._overriddenCurrent : {};
      const ovMissing = !("webSchema" in hello.data) && keys.some((k) => !(k in ovKnown));
      needWebSchema = !ws || !base || ovMissing;
      // W-23 F(챔버K): 이 해시의 묶음은 있지만(다른 장비가 먼저 보냄) 이 장비 기준 행과 정의가 다르면 이 장비의 묶음을 한 번 받는다
      //   (자동 기준 행은 이 장비 stored 로만 만든다). 묶음을 실은 hello·적용 대기 중이면 묻지 않는다(200 KB 반복 방지).
      if (!needWebSchema && ws && !("webSchema" in hello.data) && !isCh12(ctx.equipment)) {
        const cv = int(hello.data.configVersion);
        const row = await ops2Db.$transaction((tx) => baseRowOf(tx, ctx.equipment, cv));
        if (row?.paramSchemaHash && ws.paramSchemaHash && row.paramSchemaHash !== ws.paramSchemaHash) {
          needWebSchema = (await ops2Db.$transaction((tx) => inFlightVersion(tx, ctx.equipment, cv, ctx.now))) === null;
        }
      }
    }
  }
  // resync 요청이 있으면 hello 가 없는 POST 에도(장비는 needWebSchema 면 묶음을 실은 hello 를 한 번 더 보낸다)
  if (!needWebSchema && pendingResync(ctx.equipment)) needWebSchema = true;
  return { acked, needWebSchema, fallback };
}
