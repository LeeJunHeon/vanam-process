import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { ops2Db } from "@/lib/ops2/db";
import { requireSession } from "@/lib/auth-helpers";
import { readLimited } from "@/lib/ops2/body";
import { CONFIG_KINDS, cancelStarts, expireDue, isHeldStop, isOnline, missingArgs, ttlOf, webCommandDef } from "@/lib/ops2/commands";
import { heldStopDef } from "@/lib/ops2/chk/commandRules";
import { withServerArgs } from "@/lib/ops2/commandArgs";
import { stripNul } from "@/lib/ops2/ingest";
import { canRunCommand, operatorEquipments } from "@/lib/ops2/perm";
import { kick } from "@/lib/ops2/hub";
import type { Prisma } from "@/app/generated/prisma/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 256 * 1024;
const WAIT_MAX_S = 10;
const DONE = new Set(["accepted", "rejected", "expired"]);
const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/;

type Out = { id: string; status: string; reasonCode: string | null; detail: string | null; expiresAtServer: Date | null };
const outOf = (c: Out, offline = false) => ({
  id: c.id, status: c.status, ...(c.reasonCode ? { reasonCode: c.reasonCode } : {}), ...(c.detail ? { detail: c.detail } : {}),
  ...(offline ? { offline: true } : {}),
});
const SEL = { id: true, equipment: true, status: true, reasonCode: true, detail: true, expiresAtServer: true } as const;

// ?wait=초(최대 10) — 결과(accepted·rejected·expired)가 올 때까지 200 ms 마다 확인. 그때까지 없으면 그 상태 그대로.
// 장비로 가지 못한 채 유효 시간이 지났으면 여기서도 만료로 바꾼다(장비가 끊겨 있으면 만료를 정리할 다른 요청이 없다)
async function waitResult(equipment: string, c: Out, waitS: number): Promise<Out> {
  const until = Date.now() + Math.min(Math.max(waitS, 0), WAIT_MAX_S) * 1000;
  const read = async (cur: Out) => (await ops2Db.ops2Command.findUnique({ where: { id: c.id }, select: SEL })) ?? cur;
  let cur = c;
  for (;;) {
    if (cur.status === "pending" && cur.expiresAtServer && cur.expiresAtServer.getTime() <= Date.now()) {
      await expireDue(equipment, new Date());
      cur = await read(cur);
    }
    if (DONE.has(cur.status) || Date.now() >= until) return cur;
    await new Promise((r) => setTimeout(r, 200));
    cur = await read(cur);
  }
}

/** 아직 보내지 못한 명령인데 장비가 끊겨 있는가 — 화면이 "장비 끊김 · 30초 안에 돌아오면 실행"을 보인다(챔버K 의 정지) */
async function offlineNow(equipment: string, c: Out): Promise<boolean> {
  if (c.status !== "pending") return false;
  const d = await ops2Db.ops2Device.findUnique({ where: { equipment }, select: { holderInstance: true, lastSeenAt: true } });
  return !!d && !isOnline(d, new Date());
}

// POST /api/ops2/[equipment]/v1/command — 웹 → 장비 명령 만들기(세션 필요). 본문 {kind, args?, label?, id?}
// 검사: 장비(404) → 웹 설정 묶음(409 no_schema) → 설정 명령(400 config_path) → kind·sources·args(400) → 권한(403, lib/ops2/perm.ts) → 연결(409 device_offline)
// 만들면 pending — 장비 SSE(hub.kick)나 다음 POST 응답으로 간다. 유효 시간(30 s, 챔버K 시작 명령은 10 s) 안에 못 보내면 expired(WEB_EXPIRED).
// 챔버K 의 PROCESS_STOP·ALL_STOP(W-30 보완 31): 묶음이 없어도, 장비가 끊겨 있어도 받는다 — 30 s 안에 돌아온 장비에 보낸다(답에 offline: true,
//   그때는 결과를 기다리지 않는다. 화면은 같은 id 로 다시 물어 결과를 본다). 만들면서 그보다 먼저 누른, 아직 보내지 않은 시작을 무효로 한다.
export async function POST(req: NextRequest, { params }: { params: Promise<{ equipment: string }> }) {
  const auth = await requireSession();
  if (!auth.ok) return auth.response;
  const { equipment } = await params;

  const text = await readLimited(req, MAX_BODY);
  if (text === null) return NextResponse.json({ error: "too_large", max: MAX_BODY }, { status: 413 });
  let body: { kind?: unknown; args?: unknown; label?: unknown; id?: unknown };
  try {
    body = stripNul(JSON.parse(text)) as typeof body;   // NUL 은 text·jsonb 가 받지 못한다(args·label)
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const device = await ops2Db.ops2Device.findUnique({ where: { equipment } });
  if (!device || !device.enabled) return NextResponse.json({ error: "unknown_device" }, { status: 404 });

  const schema = device.webSchemaHash
    ? await ops2Db.ops2WebSchema.findUnique({ where: { hash: device.webSchemaHash }, select: { bundle: true } })
    : null;
  const kind = typeof body.kind === "string" ? body.kind : "";
  const held = isHeldStop(equipment, kind);
  if (!schema && !held) return NextResponse.json({ error: "no_schema" }, { status: 409 });

  if (CONFIG_KINDS.includes(kind)) {
    return NextResponse.json({ error: "config_path", detail: "설정 변경은 설정 화면에서(W-5)" }, { status: 400 });
  }
  const def = (kind && schema ? webCommandDef(schema.bundle, kind) : null) ?? (held ? heldStopDef(kind) : null);
  if (!def) return NextResponse.json({ error: "unknown_kind", detail: "웹에서 낼 수 없는 명령" }, { status: 400 });
  const args = body.args === undefined ? {} : body.args;
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return NextResponse.json({ error: "bad_args", detail: "args 는 객체" }, { status: 400 });
  }
  const missing = missingArgs(def, args as Record<string, unknown>);
  if (missing.length) return NextResponse.json({ error: "bad_args", detail: `빠진 인자: ${missing.join(", ")}` }, { status: 400 });
  if (body.id !== undefined && (typeof body.id !== "string" || !CLIENT_ID.test(body.id))) {
    return NextResponse.json({ error: "bad_id", detail: "id 는 ^[A-Za-z0-9_-]{8,64}$" }, { status: 400 });
  }
  const label = typeof body.label === "string" ? body.label.slice(0, 200) : null;

  const user = auth.session.user;
  const actor = { role: user?.role ?? null, employeeId: user?.employeeId ?? null };
  if (!canRunCommand(actor, equipment, def.role, await operatorEquipments(ops2Db, actor.employeeId))) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const waitS = Number(req.nextUrl.searchParams.get("wait") ?? 0) || 0;
  const id = (body.id as string | undefined) ?? randomUUID().replace(/-/g, "");

  // 같은 클라이언트 id — 다시 만들지 않고 그 명령을 돌려준다
  const same = async () => {
    const c = await ops2Db.ops2Command.findUnique({ where: { id }, select: SEL });
    if (!c) return null;
    if (c.equipment !== equipment) return NextResponse.json({ error: "id_conflict" }, { status: 409 });
    const r = await waitResult(equipment, c, waitS);
    return NextResponse.json(outOf(r, held && await offlineNow(equipment, r)));
  };
  if (body.id !== undefined) {
    const r = await same();
    if (r) return r;
  }

  const now = new Date();
  const online = isOnline(device, now);
  if (!online && !held) {
    return NextResponse.json({ error: "device_offline" }, { status: 409 });
  }
  await expireDue(equipment, now);

  const expiresAtServer = new Date(now.getTime() + ttlOf(equipment, kind));
  const data: Prisma.Ops2CommandCreateInput = {
    id, equipment, targetInstance: device.holderInstance, origin: "web", kind,
    args: withServerArgs(def, args as Record<string, unknown>, user?.name) as Prisma.InputJsonValue, label,
    requestedBy: user?.email ?? user?.name ?? "unknown", requestedAt: now,
    expiresAtServer, expiresAt: new Date(expiresAtServer.getTime() + (device.clockSkewMs ?? 0)),   // 장비 시계 기준(계약)
    status: "pending",
  };
  try {
    if (held) {
      await ops2Db.$transaction(async (tx) => {                          // 정지가 보이는 순간 먼저 누른 시작은 이미 무효이게 함께
        await tx.ops2Command.create({ data });
        await cancelStarts(tx, equipment, now);
      });
    } else await ops2Db.ops2Command.create({ data });
  } catch (e) {
    if ((e as { code?: string })?.code === "P2002") {                  // 같은 id 가 동시에
      const r = await same();
      if (r) return r;
    }
    console.error("[ops2/command]", equipment, (e as Error)?.message?.slice(0, 300));
    return NextResponse.json({ error: "server error" }, { status: 500 });
  }
  kick(equipment);

  const created = { id, status: "pending", reasonCode: null, detail: null, expiresAtServer };
  if (!online) return NextResponse.json(outOf(created, true));           // 끊긴 장비 — 기다리지 않고 바로 알린다
  const r = waitS > 0 ? await waitResult(equipment, created, waitS) : created;
  return NextResponse.json(outOf(r, held && waitS > 0 && await offlineNow(equipment, r)));
}
