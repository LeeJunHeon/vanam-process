// 챔버K v2 웹 → 장비 명령. 계약은 챔버K v2 common/messages.py 독스트링(Command).
// 상태: pending(만듦) → sent(보냄) → accepted·rejected(장비 cmd_result) · expired(웹이 보내지 못하고 만료)
// - 보내기는 차지(조건부 UPDATE pending → sent) 한 것만 — SSE·POST 응답이 같은 명령을 함께 차지하지 않는다.
// - sent 인데 결과가 없으면 POST 응답으로 다시 보낸다(장비는 같은 id 를 한 번만 실행하고 같은 cmd_result 를 다시 보낸다).
// - 만료는 따로 작업 없이 ingest·stream·명령 만들기·관리 화면 읽기 때 같이.
// 챔버K 만(W-30 보완 31, 규칙은 lib/ops2/chk/commandRules — 챔버12 는 예전 그대로):
// - 시작 명령의 유효 시간은 10 s.
// - 웹에서 누른 PROCESS_STOP·ALL_STOP 은 장비가 끊겨 있어도 받아 두고, 유효 시간 안에 돌아온 실행에 보낸다(다시 켠 프로그램이어도).
// - 그 정지보다 먼저 누른 시작은 처음 보내지도, 다시 보내지도 않는다(expired · START_CANCELLED — 장비의 답이 늦게 오면 그 답으로).
import { ops2Db } from "@/lib/ops2/db";
import { isCh12 } from "@/lib/ops2/ch12/ids";
import { HELD_STOP_KINDS, START_KINDS, START_TTL_MS } from "@/lib/ops2/chk/commandRules";
import type { Prisma } from "@/app/generated/prisma/client";

export const COMMAND_TTL_MS = 30_000;          // 명령 유효 시간(웹 시계)
/** 이 명령의 유효 시간 — 챔버K 시작 명령만 10 s */
export const ttlOf = (equipment: string, kind: string): number =>
  !isCh12(equipment) && START_KINDS.includes(kind) ? START_TTL_MS : COMMAND_TTL_MS;
/** 장비가 끊겨 있어도 받아 두는 정지인가(챔버K 만) */
export const isHeldStop = (equipment: string, kind: string): boolean => !isCh12(equipment) && HELD_STOP_KINDS.includes(kind);
const RESEND_AFTER_MS = 3_000;                 // sent 인데 결과가 없으면 이만큼 뒤 POST 응답으로 다시
const RESEND_UNTIL_MS = 5 * 60_000;            // expires_at_server 뒤 이만큼까지만 다시
export const ONLINE_MS = 10_000;               // 장비 연결: 주인 실행이 있고 마지막 연락이 이만큼 안

/** 장비 연결 — 명령을 만들 수 있는가(명령 device_offline 과 브라우저 hello.web.online 이 같은 기준) */
export function isOnline(d: { holderInstance: string | null; lastSeenAt: Date | null }, now: Date): boolean {
  return !!d.holderInstance && !!d.lastSeenAt && now.getTime() - d.lastSeenAt.getTime() <= ONLINE_MS;
}

/** 설정 명령 — 일반 명령 API 로는 내지 않는다. 설정은 웹(ops2_config_version)이 값의 원본이라
 *  W-5 의 설정 경로가 버전 행과 명령을 같이 만든다. */
export const CONFIG_KINDS: readonly string[] = ["CONFIG_APPLY", "CONFIG_ROLLBACK"];

/** 웹 설정 묶음 commands[] 한 항목(필요한 것만) */
export type CommandDef = { kind: string; role?: unknown; sources?: unknown; args?: unknown };

/** 묶음에서 웹이 낼 수 있는 명령 정의 — 없거나 sources 에 web 이 없으면 null */
export function webCommandDef(bundle: unknown, kind: string): CommandDef | null {
  const list = (bundle as { commands?: unknown } | null)?.commands;
  if (!Array.isArray(list)) return null;
  const def = list.find((c): c is CommandDef => !!c && typeof c === "object" && (c as CommandDef).kind === kind);
  return def && Array.isArray(def.sources) && def.sources.includes("web") ? def : null;
}

/** 정의의 required 인자 중 빠진 것(값의 형식·범위는 장비가 본다 — BAD_ARGS 등) */
export function missingArgs(def: CommandDef, args: Record<string, unknown>): string[] {
  return (Array.isArray(def.args) ? def.args : [])
    .filter((a): a is { name: string; required: true } => !!a && a.required === true && typeof a.name === "string")
    .filter((a) => args[a.name] === undefined || args[a.name] === null)
    .map((a) => a.name);
}

/** 장비로 가는 Command(계약 그대로) */
export type WireCommand = {
  id: string; kind: string; args: unknown; requestedBy: string; requestedAt: string; expiresAt: string;
};

type Row = { id: string; kind: string; args: unknown; requested_by: string; requested_at: Date; expires_at: Date | null };

function toWire(rows: Row[]): WireCommand[] {
  return rows
    .sort((a, b) => a.requested_at.getTime() - b.requested_at.getTime())
    .map((r) => ({
      id: r.id, kind: r.kind, args: r.args ?? {}, requestedBy: r.requested_by,
      requestedAt: r.requested_at.toISOString(), expiresAt: (r.expires_at ?? r.requested_at).toISOString(),
    }));
}

/** pending 인데 웹 유효 시간이 지난 것 → expired(WEB_EXPIRED). equipment 가 null 이면 모든 장비(관리 화면 읽을 때) */
export async function expireDue(equipment: string | null, now: Date): Promise<number> {
  return ops2Db.$executeRaw`
    UPDATE "process"."ops2_command" SET status = 'expired', reason_code = 'WEB_EXPIRED', result_at = ${now}
     WHERE (${equipment}::text IS NULL OR equipment = ${equipment}) AND status = 'pending' AND expires_at_server <= ${now}`;
}

// 챔버K 의 정지·시작 종류(챔버12 는 빈 목록 — 아래 조건이 모두 예전과 같아진다)
const stopKinds = (equipment: string): string[] => (isCh12(equipment) ? [] : [...HELD_STOP_KINDS]);
const startKinds = (equipment: string): string[] => (isCh12(equipment) ? [] : [...START_KINDS]);

/** 이 장비·이 실행 앞의 pending 을 오래된 것부터 차지(pending → sent). 차지한 것만 돌려준다 — 보내는 쪽이 하나뿐.
 *  챔버K: 정지(PROCESS_STOP·ALL_STOP)는 어느 실행이든 돌아온 쪽에, 그 정지보다 먼저 누른 시작은 차지하지 않는다 */
export async function claimPending(equipment: string, instance: string, via: "sse" | "post", now: Date) {
  const stops = stopKinds(equipment), starts = startKinds(equipment);
  const rows = await ops2Db.$queryRaw<Row[]>`
    UPDATE "process"."ops2_command" c
       SET status = 'sent', sent_via = ${via}, sent_at = COALESCE(c.sent_at, ${now}), last_sent_at = ${now},
           send_count = c.send_count + 1
     WHERE c.id IN (SELECT id FROM "process"."ops2_command" p
                     WHERE equipment = ${equipment} AND (target_instance = ${instance} OR kind = ANY(${stops}::text[])) AND status = 'pending'
                       AND expires_at_server > ${now}
                       AND NOT (kind = ANY(${starts}::text[]) AND EXISTS (
                         SELECT 1 FROM "process"."ops2_command" s
                          WHERE s.equipment = ${equipment} AND s.origin = 'web' AND s.kind = ANY(${stops}::text[]) AND s.requested_at >= p.requested_at))
                     ORDER BY requested_at
                     FOR UPDATE SKIP LOCKED)
       AND c.status = 'pending'
    RETURNING c.id, c.kind, c.args, c.requested_by, c.requested_at, c.expires_at`;
  return toWire(rows);
}

/** 웹에서 누른 정지(PROCESS_STOP·ALL_STOP)보다 먼저 누른 시작을 무효로(expired · START_CANCELLED) — 아직 보내지 않은 것과,
 *  보냈지만 다시 보낼 때(3 s)까지 답이 없는 것. 정지를 만들 때(같은 트랜잭션)와 POST 응답을 만들 때 부른다. 챔버12 는 하지 않는다 */
export async function cancelStarts(db: Pick<Prisma.TransactionClient, "$executeRaw">, equipment: string, now: Date): Promise<number> {
  const stops = stopKinds(equipment), starts = startKinds(equipment);
  if (!starts.length) return 0;
  const before = new Date(now.getTime() - RESEND_AFTER_MS);
  const until = new Date(now.getTime() - RESEND_UNTIL_MS);
  return db.$executeRaw`
    UPDATE "process"."ops2_command" c SET status = 'expired', reason_code = 'START_CANCELLED', result_at = ${now}
     WHERE c.equipment = ${equipment} AND c.origin = 'web' AND c.kind = ANY(${starts}::text[]) AND c.result_msg_id IS NULL
       AND (c.status = 'pending' OR (c.status = 'sent' AND c.last_sent_at < ${before})) AND c.expires_at_server > ${until}
       AND EXISTS (SELECT 1 FROM "process"."ops2_command" s
                    WHERE s.equipment = ${equipment} AND s.origin = 'web' AND s.kind = ANY(${stops}::text[]) AND s.requested_at >= c.requested_at)`;
}

/** sent 인데 결과가 없고 마지막으로 보낸 지 3 s 넘은 것(만료 + 5 분 전까지) — POST 응답으로 다시. 챔버K 정지는 어느 실행이든 */
export async function claimResend(equipment: string, instance: string, now: Date) {
  const before = new Date(now.getTime() - RESEND_AFTER_MS);
  const until = new Date(now.getTime() - RESEND_UNTIL_MS);
  const stops = stopKinds(equipment);
  const rows = await ops2Db.$queryRaw<Row[]>`
    UPDATE "process"."ops2_command" c
       SET last_sent_at = ${now}, send_count = c.send_count + 1
     WHERE c.id IN (SELECT id FROM "process"."ops2_command"
                     WHERE equipment = ${equipment} AND (target_instance = ${instance} OR kind = ANY(${stops}::text[])) AND status = 'sent'
                       AND last_sent_at < ${before} AND expires_at_server > ${until}
                     FOR UPDATE SKIP LOCKED)
       AND c.status = 'sent' AND c.last_sent_at < ${before}
    RETURNING c.id, c.kind, c.args, c.requested_by, c.requested_at, c.expires_at`;
  return toWire(rows);
}

/** ingest 응답의 commands — 처음 보내는 것과 다시 보내는 것, 오래된 것부터 */
export async function commandsForPost(equipment: string, instance: string, now: Date): Promise<WireCommand[]> {
  await expireDue(equipment, now);
  await cancelStarts(ops2Db, equipment, now);
  const fresh = await claimPending(equipment, instance, "post", now);
  const again = await claimResend(equipment, instance, now);
  return [...again, ...fresh].sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
}
