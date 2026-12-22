// 챔버K 웹 서버 쪽 시험(W-30 보완 31·33·34) — npm run ops2:chk-server
// 실제 라우트(장비 ingest·장비 SSE·브라우저 명령·브라우저 SSE)와 lib(ingest·commands·chat)를 묶어 로컬 시험 DB 로 돌린다. 네트워크로는 아무것도 보내지 않는다
// (구글챗은 outbox 에 넣는 것까지만 — 보내기 타이머를 켜지 않는다).
//
// 시험 DB: 이 스크립트는 시험 장비의 행을 지우고 다시 만든다. 그래서 OPS2_TEST_DATABASE_URL 로 준 주소가 이 컴퓨터(127.0.0.1·localhost)이고
//   DB 이름에 test 가 들어 있을 때만 돈다. 준비: 빈 DB 에 prisma/sql/ops2.sql · ops2-ch12.sql · ops2-local-test.sql 을 차례로 실행.
//   OPS2_TEST_DATABASE_URL=postgresql://사용자@127.0.0.1:5432/ops2test npm run ops2:chk-server [-- --only 글자]
// 하나라도 다르면 exit 1.
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as esbuild from "esbuild";

const url = process.env.OPS2_TEST_DATABASE_URL ?? "";
let where = null;
try { where = new URL(url); } catch { /* 아래에서 안내 */ }
if (!where || !["127.0.0.1", "localhost", "[::1]"].includes(where.hostname) || !/test/i.test(where.pathname)) {
  console.error("OPS2_TEST_DATABASE_URL 에 이 컴퓨터의 시험 DB 주소가 필요합니다(이름에 test 가 들어간 DB — 시험 장비의 행을 지우고 다시 만듭니다).");
  process.exit(1);
}
process.env.DATABASE_URL = url;
// 구글챗 — 넣기만 본다. 주소는 닿지 않는 자리(.invalid)이고 보내기 타이머(startChat)는 부르지 않는다
const K = "CHK2-SIM", C = "CH12-SIM";
process.env.OPS2_CHAT_WEBHOOK_CHK2_SIM = "https://chat.invalid/none";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cache = join(root, "node_modules", ".cache", "ops2-chk-server");
mkdirSync(cache, { recursive: true });
const out = join(cache, "server.mjs");
await esbuild.build({
  absWorkingDir: root, bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "warning",
  tsconfig: join(root, "tsconfig.json"), packages: "external",
  plugins: [{
    name: "stub", setup(b) {
      // 로그인 확인은 시험이 정한 사람으로(DB 의 사용자 표를 쓰지 않는다)
      b.onResolve({ filter: /^@\/lib\/auth-helpers$/ }, () => ({ path: "auth-helpers", namespace: "stub" }));
      b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
        contents: `export const requireSession = async () => globalThis.__testUser
          ? { ok: true, session: { user: globalThis.__testUser } } : { ok: false, response: new Response("{}", { status: 401 }) };`,
        loader: "js" }));
      b.onResolve({ filter: /^next\/server$/ }, () => ({ path: pathToFileURL(join(root, "node_modules/next/server.js")).href, external: true }));
    },
  }],
  stdin: { resolveDir: root, loader: "ts", contents: `
    export { POST as command } from "./app/api/ops2/[equipment]/v1/command/route";
    export { GET as browserStream } from "./app/api/ops2/[equipment]/v1/stream/route";
    export { GET as browserHello } from "./app/api/ops2/[equipment]/v1/hello/route";
    export { POST as ingest } from "./app/api/ops2/uplink/ingest/route";
    export { GET as deviceStream } from "./app/api/ops2/uplink/stream/route";
    export { ops2Db as db } from "./lib/ops2/db";
    export { hashToken } from "./lib/ops2/token";
    export { enqueueChat } from "./lib/ops2/chat";
    export { NextRequest } from "next/server";` },
});
const M = await import(`${pathToFileURL(out).href}?t=${Date.now()}`);
const { db } = M;

// ───────────── 확인 ─────────────
const only = (() => { const i = process.argv.indexOf("--only"); return i > 0 ? process.argv[i + 1] : null; })();
const fails = [];
let okN = 0, current = "";
const eq = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { fails.push(`[${current}] ${name}: ${a} ≠ ${b}`); console.log(`  실패 ${name}: ${a} ≠ ${b}`); } else { okN += 1; console.log(`  ok  ${name}`); }
};
const yes = (name, cond, got) => {
  if (!cond) { fails.push(`[${current}] ${name}: ${JSON.stringify(got)}`); console.log(`  실패 ${name}: ${JSON.stringify(got)}`); } else { okN += 1; console.log(`  ok  ${name}`); }
};
const cases = [];
const test = (name, fn) => { if (!only || name.includes(only)) cases.push([name, fn]); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ───────────── 시험 장비 ─────────────
const TOKEN = "test-token";
const BUNDLE_HASH = "test-bundle-1";
const cmdDef = (kind, args = []) => ({ kind, label: kind, role: "operator", sources: ["web"], args });
const KINDS = ["PROCESS_START", "RECIPE_START", "MANUAL_BLOCK", "HEATER_ON", "HEATER_RECIPE_RUN", "PROCESS_STOP", "ALL_STOP", "BUZZ_STOP",
  "HEATER_STOP", "PLC_BUTTON", "RECIPE_LOAD"];
const BUNDLE = { version: 30, hash: BUNDLE_HASH, paramSchemaHash: "P1", params: [], reasons: [], eventKinds: [],
                 commands: KINDS.map((k) => cmdDef(k)) };
const OPERATOR = { name: "시험", email: "operator@example.invalid", role: "user", employeeId: 7 };

async function reset({ bundle = true } = {}) {
  for (const equipment of [K, C]) {
    for (const t of ["ops2Command", "ops2Event", "ops2Run", "ops2Summary", "ops2State", "ops2Instance", "ops2ConfigVersion", "ops2ChatOutbox", "ops2BadMessage"]) {
      await db[t].deleteMany({ where: { equipment } });
    }
    await db.ops2Device.upsert({ where: { equipment }, create: { equipment, enabled: true }, update: {} });
    await db.ops2Device.update({ where: { equipment }, data: {
      enabled: true, tokenHash: M.hashToken(TOKEN), holderInstance: null, holderSeenAt: null, conflictInstance: null, conflictAt: null,
      runMode: null, webSchemaHash: null, schemaHash: null, configVersion: null, clockSkewMs: null, lastHello: {}, lastHelloAt: null, lastSeenAt: null } });
  }
  await db.ops2WebSchema.deleteMany({ where: { hash: BUNDLE_HASH } });
  if (bundle) await db.ops2WebSchema.create({ data: { hash: BUNDLE_HASH, version: 30, bundle: BUNDLE, firstEquipment: K, receivedAt: new Date() } });
  await db.ops2Operator.deleteMany({ where: { employeeId: OPERATOR.employeeId } });
  for (const e of ["CHK2", "CH12"]) await db.ops2Operator.create({ data: { equipment: e, employeeId: OPERATOR.employeeId, createdBy: "시험" } });
  globalThis.__testUser = OPERATOR;
}

/** 장비 흉내 — 실행 하나. skewMs = 장비 시계 − 웹 시계 */
class Device {
  constructor(equipment, instance, skewMs = 0) { Object.assign(this, { equipment, instance, skewMs, seq: 0, got: [] }); }
  ts(ago = 0) { return new Date(Date.now() + this.skewMs - ago).toISOString(); }
  env(type, data, { ago = 0, id } = {}) {
    this.seq += 1;
    return { id: id ?? `${this.instance}-${this.seq}-${type}`, instance: this.instance, seq: this.seq, ts: this.ts(ago), type, data };
  }
  hello(extra = {}) {
    return this.env("hello", { equipment: this.equipment, instance: this.instance, webSchemaHash: BUNDLE_HASH, runMode: "prod", configVersion: 1,
                               deviceUtc: this.ts(), ...extra });
  }
  state(extra = {}, opt = {}) { return this.env("state", { procState: "IDLE", runId: null, ...extra }, opt); }
  async post(messages, extra = {}) {
    const r = await M.ingest(new M.NextRequest("http://localhost/api/ops2/uplink/ingest", {
      method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ equipment: this.equipment, instance: this.instance, messages, ...extra }) }));
    const body = await r.json();
    if (r.status !== 200) return { status: r.status, body, kinds: [] };
    this.got.push(...(body.commands ?? []));
    return { status: 200, body, kinds: (body.commands ?? []).map((c) => c.kind) };
  }
  result(cmd, status = "accepted", reasonCode = null) {
    return this.env("cmd_result", { cmdId: cmd.id, kind: cmd.kind, status, reasonCode, source: "web", by: "시험" });
  }
  /** 장비 SSE — 받은 글을 모은다 */
  async sse() {
    const ac = new AbortController();
    const r = await M.deviceStream(new M.NextRequest(
      `http://localhost/api/ops2/uplink/stream?equipment=${this.equipment}&instance=${this.instance}`,
      { headers: { authorization: `Bearer ${TOKEN}` }, signal: ac.signal }));
    return readSse(r, ac);
  }
}

/** SSE 응답을 뒤에서 읽어 {event, data} 로 모은다 */
function readSse(r, ac) {
  const out = { status: r.status, items: [], close: () => ac.abort() };
  if (r.status !== 200) return out;
  const reader = r.body.getReader(), dec = new TextDecoder();
  let buf = "";
  void (async () => {
    for (;;) {
      const { done, value } = await reader.read().catch(() => ({ done: true }));
      if (done) return;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const lines = buf.slice(0, i).split("\n");
        buf = buf.slice(i + 2);
        const f = (k) => lines.find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2);
        if (f("event")) out.items.push({ event: f("event"), data: JSON.parse(f("data") ?? "null") });
      }
    }
  })();
  return out;
}

let nId = 0;
const newId = () => `test${String(Date.now()).slice(-8)}${String(++nId).padStart(6, "0")}`;
/** 브라우저가 명령 보내기 */
async function send(equipment, kind, args = {}, { wait = 0, id = newId(), user } = {}) {
  if (user !== undefined) globalThis.__testUser = user;
  const r = await M.command(new M.NextRequest(`http://localhost/api/ops2/${equipment}/v1/command${wait ? `?wait=${wait}` : ""}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, kind, args, label: kind }) }),
    { params: Promise.resolve({ equipment }) });
  return { http: r.status, id, ...(await r.json()) };
}
async function browserHello(equipment) {
  const r = await M.browserHello(new M.NextRequest(`http://localhost/api/ops2/${equipment}/v1/hello`), { params: Promise.resolve({ equipment }) });
  return r.json();
}
async function browserFirst(equipment) {
  const ac = new AbortController();
  const r = await M.browserStream(new M.NextRequest(`http://localhost/api/ops2/${equipment}/v1/stream`, { signal: ac.signal }),
    { params: Promise.resolve({ equipment }) });
  const s = readSse(r, ac);
  for (let i = 0; i < 100 && !s.items.length; i++) await sleep(20);
  await sleep(100);
  s.close();
  return s.items;
}
const cmdRow = (id) => db.ops2Command.findUnique({ where: { id } });
/** 장비가 조용한 지 sec 초가 된 것으로 */
const quiet = (equipment, sec) => {
  const t = new Date(Date.now() - sec * 1000);
  return db.ops2Device.update({ where: { equipment }, data: { lastSeenAt: t, holderSeenAt: t } });
};
/** 명령을 sec 초 전에 만든 것으로(만료까지 같이 앞당긴다) */
async function age(id, sec) {
  const c = await cmdRow(id);
  const back = (d) => (d ? new Date(d.getTime() - sec * 1000) : d);
  await db.ops2Command.update({ where: { id }, data: { requestedAt: back(c.requestedAt), expiresAt: back(c.expiresAt), expiresAtServer: back(c.expiresAtServer),
                                                       sentAt: back(c.sentAt), lastSentAt: back(c.lastSentAt) } });
}
const wireExpiry = (c) => Math.round((Date.parse(c.expiresAt) - Date.now()) / 1000);

// ───────────── 31 가: 같은 state 가 다시 오면 시계 차를 다시 재지 않는다 ─────────────
for (const eqp of [K, C]) {
  test(`31 시계 차 — 같은 state 를 되풀이해도 그대로(${eqp})`, async () => {
    const dev = new Device(eqp, `inst-skew-${eqp}`, 1500);
    await dev.post([dev.hello()]);
    const st = dev.state();
    await dev.post([st]);
    const skew = async () => (await db.ops2Device.findUnique({ where: { equipment: eqp } })).clockSkewMs;
    const first = await skew();
    yes("처음 state 로 잰 시계 차(약 1.5 s)", Math.abs(first - 1500) < 500, first);
    await sleep(700);
    await dev.post([st]);                                             // 장비 1초 처리가 멈춰 같은 state 만 다시 온다
    eq("같은 state 를 다시 받아도 시계 차 그대로", await skew(), first);
    const at = (await db.ops2State.findUnique({ where: { equipment: eqp } })).receivedAt.getTime();
    await sleep(50);
    await dev.post([st]);
    eq("같은 state 는 받은 시각도 그대로", (await db.ops2State.findUnique({ where: { equipment: eqp } })).receivedAt.getTime(), at);
    dev.skewMs = 4000;
    await dev.post([dev.state()]);                                    // 새 state — 다시 잰다
    yes("새 state 로는 다시 잼(약 4 s)", Math.abs((await skew()) - 4000) < 500, await skew());
  });
}
test("31 장비 1초 처리가 40 s 멈춰도 정지 명령의 만료는 앞날", async () => {
  const dev = new Device(K, "inst-stuck");
  await dev.post([dev.hello()]);
  const st = dev.state({}, { ago: 40_000 });                          // 40 s 전에 만든 state 를 되풀이해 보내는 중
  await db.ops2State.create({ data: { equipment: K, instance: dev.instance, msgId: st.id, seq: st.seq, ts: new Date(st.ts), receivedAt: new Date(st.ts), data: st.data } });
  await dev.post([st]);
  const c = await send(K, "ALL_STOP");
  eq("명령 받음", c.http, 200);
  const r = await dev.post([st]);
  eq("장비로 감", r.kinds, ["ALL_STOP"]);
  yes("장비 시계로 아직 만료 전(20 s 넘게 남음)", dev.got.length === 1 && wireExpiry(dev.got[0]) > 20, dev.got.map(wireExpiry));
});

// ───────────── 31 나: 끊긴 때의 정지 ─────────────
for (const kind of ["PROCESS_STOP", "ALL_STOP"]) {
  test(`31 끊긴 때의 정지 — 돌아오면 실행(${kind})`, async () => {
    const dev = new Device(K, "inst-a");
    await dev.post([dev.hello(), dev.state()]);
    await quiet(K, 20);
    const t0 = Date.now();
    const c = await send(K, kind, {}, { wait: 10 });
    eq("받음", [c.http, c.status], [200, "pending"]);
    eq("장비가 끊겨 있음을 바로 알림", c.offline, true);
    yes("장비가 없으니 결과를 기다리지 않고 바로 답함", Date.now() - t0 < 3000, Date.now() - t0);
    const r = await dev.post([dev.state()]);
    eq("같은 실행이 돌아오면 감", r.kinds, [kind]);
    yes("장비 시계 기준 만료 전", wireExpiry(dev.got[0]) > 20, dev.got.map(wireExpiry));
    await dev.post([dev.result(dev.got[0])]);
    eq("같은 id 로 다시 물으면 결과", (({ http, status }) => [http, status])(await send(K, kind, {}, { id: c.id })), [200, "accepted"]);
  });
  test(`31 끊긴 때의 정지 — 다시 켠 프로그램에도 감(${kind})`, async () => {
    const a = new Device(K, "inst-a");
    await a.post([a.hello(), a.state()]);
    await quiet(K, 20);
    const c = await send(K, kind);
    eq("받음", c.http, 200);
    await quiet(K, 40);                                               // 주인 자리가 넘어갈 만큼 조용
    const b = new Device(K, "inst-b");
    const r = await b.post([b.hello(), b.state()]);
    eq("새 실행의 첫 연결에 감", [r.status, r.kinds], [200, [kind]]);
  });
}
test("31 끊긴 때의 정지 — 정상 종료(주인 없음) 뒤에도 받고, SSE 로 붙으면 바로 감", async () => {
  const a = new Device(K, "inst-a");
  await a.post([a.hello(), a.state()]);
  await a.post([], { bye: true });
  const c = await send(K, "ALL_STOP");
  eq("받음", [c.http, c.status, c.offline], [200, "pending", true]);
  const b = new Device(K, "inst-b");
  const s = await b.sse();
  for (let i = 0; i < 50 && !s.items.length; i++) await sleep(20);
  s.close();
  eq("새 실행의 SSE 로 감", s.items.map((x) => [x.event, x.data.kind]), [["command", "ALL_STOP"]]);
});
test("31 끊긴 때의 정지 — 보냈지만 답이 없던 정지도 다시 켠 프로그램에 다시 보냄", async () => {
  const a = new Device(K, "inst-a");
  await a.post([a.hello(), a.state()]);
  const c = await send(K, "ALL_STOP");
  eq("먼저 붙어 있던 실행에 감", (await a.post([a.state()])).kinds, ["ALL_STOP"]);
  await age(c.id, 5);                                                 // 답 없이 5 s
  await quiet(K, 31);
  const b = new Device(K, "inst-b");
  eq("새 실행에 다시 보냄", (await b.post([b.hello(), b.state()])).kinds, ["ALL_STOP"]);
});
test("31 끊긴 때의 정지 — 30 s 안에 안 돌아오면 만료, 다른 명령은 지금처럼 거부", async () => {
  const dev = new Device(K, "inst-a");
  await dev.post([dev.hello(), dev.state()]);
  await quiet(K, 20);
  const c = await send(K, "ALL_STOP");
  await age(c.id, 31);
  eq("화면이 다시 물으면 만료", (({ status, reasonCode }) => [status, reasonCode])(await send(K, "ALL_STOP", {}, { id: c.id, wait: 1 })), ["expired", "WEB_EXPIRED"]);
  eq("늦게 돌아온 장비에는 가지 않음", (await dev.post([dev.state()])).kinds, []);
  await quiet(K, 20);
  for (const k of ["PROCESS_START", "BUZZ_STOP", "HEATER_STOP", "PLC_BUTTON"]) {
    const x = await send(K, k);
    eq(`끊긴 때 ${k} 는 거부`, [x.http, x.error], [409, "device_offline"]);
  }
});
test("31 정지가 아직 보내지 않은 시작을 무효로", async () => {
  const dev = new Device(K, "inst-a");
  await dev.post([dev.hello(), dev.state()]);
  await quiet(K, 5);                                                  // 막 끊긴 때(10 s 안 — 아직 연결로 봄)
  const starts = [];
  for (const k of ["PROCESS_START", "RECIPE_START", "MANUAL_BLOCK", "HEATER_ON", "HEATER_RECIPE_RUN"]) starts.push(await send(K, k));
  const other = await send(K, "PLC_BUTTON");
  eq("시작 다섯을 받음", starts.map((x) => x.http), [200, 200, 200, 200, 200]);
  await sleep(5);
  const stop = await send(K, "PROCESS_STOP");
  eq("시작은 무효", await Promise.all(starts.map(async (x) => { const c = await cmdRow(x.id); return [c.status, c.reasonCode]; })),
    starts.map(() => ["expired", "START_CANCELLED"]));
  eq("다른 명령은 그대로 기다림", (await cmdRow(other.id)).status, "pending");
  eq("돌아온 장비에는 정지와 다른 명령만", (await dev.post([dev.state()])).kinds.sort(), ["PLC_BUTTON", "PROCESS_STOP"]);
  await sleep(5);
  const later = await send(K, "PROCESS_START");
  eq("정지 뒤에 새로 누른 시작은 감", (await dev.post([dev.state(), dev.result({ id: stop.id, kind: "PROCESS_STOP" })])).kinds, ["PROCESS_START"]);
  eq("그 시작은 그대로", (await cmdRow(later.id)).status, "sent");
});
test("31 정지보다 먼저 보낸 시작은 답이 없어도 다시 보내지 않음", async () => {
  const dev = new Device(K, "inst-a");
  await dev.post([dev.hello(), dev.state()]);
  const start = await send(K, "RECIPE_START");
  eq("시작이 감", (await dev.post([dev.state()])).kinds, ["RECIPE_START"]);
  await age(start.id, 6);
  const stop = await send(K, "ALL_STOP");
  eq("정지만 감(시작은 다시 보내지 않음)", (await dev.post([dev.state()])).kinds, ["ALL_STOP"]);
  eq("시작은 취소로 닫힘", (({ status, reasonCode }) => [status, reasonCode])(await cmdRow(start.id)), ["expired", "START_CANCELLED"]);
  await dev.post([dev.result({ id: start.id, kind: "RECIPE_START" }, "rejected", "START_CANCELLED"), dev.result({ id: stop.id, kind: "ALL_STOP" })]);
  eq("장비의 답이 늦게 오면 그 답으로", (({ status, reasonCode }) => [status, reasonCode])(await cmdRow(start.id)), ["rejected", "START_CANCELLED"]);
});
test("31 정지가 없으면 답 없는 시작은 지금처럼 다시 보냄", async () => {
  const dev = new Device(K, "inst-a");
  await dev.post([dev.hello(), dev.state()]);
  const start = await send(K, "RECIPE_START");
  await dev.post([dev.state()]);
  await age(start.id, 5);
  eq("다시 보냄", (await dev.post([dev.state()])).kinds, ["RECIPE_START"]);
});

// ───────────── 31 다: 묶음이 없을 때 · 권한 ─────────────
test("31 장비 묶음이 DB 에 없을 때도 정지는 받음", async () => {
  await reset({ bundle: false });
  const dev = new Device(K, "inst-a");
  await dev.post([dev.hello(), dev.state()]);
  const h = await browserHello(K);
  eq("화면 권한에 정지 둘", [h.web.hasSchema, [...h.web.perms.kinds].sort()], [false, ["ALL_STOP", "PROCESS_STOP"]]);
  for (const k of ["PROCESS_STOP", "ALL_STOP"]) eq(`${k} 받음`, (await send(K, k)).http, 200);
  eq("장비로 감", (await dev.post([dev.state()])).kinds.sort(), ["ALL_STOP", "PROCESS_STOP"]);
  const s = await send(K, "PROCESS_START");
  eq("시작은 지금처럼 거부", [s.http, s.error], [409, "no_schema"]);
  const x = await send(K, "ALL_STOP", {}, { user: { ...OPERATOR, employeeId: 99 } });
  eq("담당자가 아니면 정지도 거부", [x.http, x.error], [403, "forbidden"]);
  eq("담당자가 아니면 화면 권한도 없음", (await browserHello(K)).web.perms.kinds, []);
});

// ───────────── 31 라: 유효 시간 ─────────────
test("31 시작 명령은 10 s, 나머지는 30 s", async () => {
  const dev = new Device(K, "inst-a", 2000);
  await dev.post([dev.hello(), dev.state()]);
  const ttl = async (k) => { const c = await cmdRow((await send(K, k)).id); return Math.round((c.expiresAtServer.getTime() - c.requestedAt.getTime()) / 1000); };
  for (const k of ["PROCESS_START", "RECIPE_START", "MANUAL_BLOCK", "HEATER_ON", "HEATER_RECIPE_RUN"]) eq(`${k} 10 s`, await ttl(k), 10);
  for (const k of ["PROCESS_STOP", "ALL_STOP", "BUZZ_STOP", "PLC_BUTTON", "RECIPE_LOAD"]) eq(`${k} 30 s`, await ttl(k), 30);
  await quiet(K, 5);
  const c = await send(K, "PROCESS_START");
  await age(c.id, 11);
  eq("10 s 가 지난 시작을 물으면 만료", (({ status, reasonCode }) => [status, reasonCode])(await send(K, "PROCESS_START", {}, { id: c.id, wait: 1 })), ["expired", "WEB_EXPIRED"]);
});

// ───────────── 31 마: 챔버12 는 그대로 ─────────────
test("31 챔버12 는 그대로 — 끊긴 때 거부·시작 30 s·시작 무효 없음·묶음 없으면 거부", async () => {
  const dev = new Device(C, "inst-12");
  await dev.post([dev.hello(), dev.state()]);
  const start = await send(C, "PROCESS_START");
  const c = await cmdRow(start.id);
  eq("시작 30 s", Math.round((c.expiresAtServer.getTime() - c.requestedAt.getTime()) / 1000), 30);
  await sleep(5);
  await send(C, "PROCESS_STOP");
  eq("정지가 다른 챔버의 시작을 건드리지 않음", (await cmdRow(start.id)).status, "pending");
  eq("둘 다 차례대로 감", (await dev.post([dev.state()])).kinds, ["PROCESS_START", "PROCESS_STOP"]);
  await quiet(C, 20);
  const x = await send(C, "ALL_STOP");
  eq("끊긴 때는 거부", [x.http, x.error], [409, "device_offline"]);
  await reset({ bundle: false });
  await dev.post([dev.hello(), dev.state()]);
  const y = await send(C, "ALL_STOP");
  eq("묶음이 없으면 거부", [y.http, y.error], [409, "no_schema"]);
  eq("화면 권한도 그대로", (await browserHello(C)).web.perms.kinds, []);
});

// ───────────── 33: 처음 묶음의 경고·오류 ─────────────
const evRow = (equipment, i, level, agoMs, code = `EV_${level}`) => ({
  msgId: `ev-${equipment}-${level}-${i}`, equipment, instance: "inst-a", seq: i, ts: new Date(Date.now() - agoMs), receivedAt: new Date(), level, code,
  message: `${level} ${i}`, source: "process", kind: "x", context: {} });
test("33 처음 묶음 — 24시간 안의 경고·오류를 최근 100건과 합침(챔버K)", async () => {
  const H = 3600_000;
  await db.ops2Event.createMany({ data: [
    evRow(K, 1, "warn", 20 * H), evRow(K, 2, "error", 15 * H), evRow(K, 3, "critical", 10 * H), evRow(K, 4, "warn", 30 * H),
    ...Array.from({ length: 150 }, (_, i) => evRow(K, 100 + i, "info", 60_000 - i * 100)),
    evRow(K, 900, "warn", 30_000, "NEAR"),
  ] });
  const items = (await browserFirst(K)).filter((x) => x.event === "event").map((x) => x.data);
  const ids = items.map((x) => x.id);
  yes("새벽 경고·오류가 남아 있음", ["warn-1", "error-2", "critical-3"].every((k) => ids.includes(`ev-${K}-${k}`)), ids.slice(0, 5));
  yes("24시간이 지난 경고는 넣지 않음", !ids.includes(`ev-${K}-warn-4`), ids.slice(0, 5));
  eq("같은 사건은 한 번", ids.length, new Set(ids).size);
  eq("최근 100건 + 앞선 경고 3건", ids.length, 103);
  eq("오래된 것부터", items.map((x) => x.ts), [...items.map((x) => x.ts)].sort());
});

// ───────────── 34 가: 끝 기록이 없는 공정 ─────────────
test("34 끝 기록 없는 공정 — 새 실행이 붙으면 닫고, 늦게 온 진짜 끝으로 바꿈", async () => {
  const a = new Device(K, "inst-a");
  await a.post([a.hello(), a.env("run_start", { runId: "run-a1", name: "앞 공정" }), a.state({ procState: "RUNNING", runId: "run-a1" })]);
  const end = a.env("run_end", { runId: "run-a1", result: "aborted", reasonCode: "ALL_STOP", summary: { mainSec: 12 } });
  await a.post([a.hello()]);                                          // 같은 실행이 다시 붙은 것으로는 닫지 않는다
  eq("같은 실행이 다시 붙으면 그대로", (await db.ops2Run.findUnique({ where: { runId: "run-a1" } })).endedAt, null);
  await quiet(K, 40);
  const seen = new Date(Date.now() - 40_000);
  await db.ops2Instance.update({ where: { instance: "inst-a" }, data: { lastSeenAt: seen } });
  const b = new Device(K, "inst-b");
  await b.post([b.hello(), b.state()]);
  const r = await db.ops2Run.findUnique({ where: { runId: "run-a1" } });
  eq("새 실행의 hello 로 닫힘", [!!r.endedAt, r.result, r.reasonCode], [true, "error", "RUN_END_MISSING"]);
  yes("끝 시각은 앞 실행의 마지막 연락(시작보다 앞서지 않음)", !!r.endedAt && r.endedAt >= r.startedAt && Math.abs(r.endedAt - Math.max(seen, r.startedAt)) < 2000, [r.startedAt, r.endedAt]);
  await b.post([b.env("run_start", { runId: "run-b1", name: "새 공정" })]);
  await b.post([b.hello()]);
  eq("새 실행의 공정은 닫지 않음", (await db.ops2Run.findUnique({ where: { runId: "run-b1" } })).endedAt, null);
  await b.post([end]);                                                // 보관함에 남아 있던 진짜 끝
  const r2 = await db.ops2Run.findUnique({ where: { runId: "run-a1" } });
  eq("늦게 온 진짜 끝으로 바뀜", [r2.reasonCode, r2.result, r2.summary, r2.endedAt?.toISOString()], ["ALL_STOP", "aborted", { mainSec: 12 }, end.ts]);
  await b.post([b.hello()]);
  eq("다시 닫지 않음", (await db.ops2Run.findUnique({ where: { runId: "run-a1" } })).reasonCode, "ALL_STOP");
});
test("34 끝 기록 없는 공정 — 진짜 끝이 새 실행의 첫 묶음에 함께 오면 그 값", async () => {
  const a = new Device(K, "inst-a");
  await a.post([a.hello(), a.env("run_start", { runId: "run-a2", name: "앞 공정" })]);
  const end = a.env("run_end", { runId: "run-a2", result: "done", reasonCode: null });
  await quiet(K, 40);
  const b = new Device(K, "inst-b");
  await b.post([b.hello(), end]);
  const r = await db.ops2Run.findUnique({ where: { runId: "run-a2" } });
  eq("진짜 끝", [r.result, r.reasonCode, r.endedAt?.toISOString()], ["done", null, end.ts]);
});
test("34 끝 기록 없는 공정 — 시작 기록이 새 실행 뒤에 늦게 와도 닫힘", async () => {
  const a = new Device(K, "inst-a");
  await a.post([a.hello()]);
  const start = a.env("run_start", { runId: "run-a3", name: "앞 공정" });
  await quiet(K, 40);
  const b = new Device(K, "inst-b");
  await b.post([b.hello()]);
  await b.post([start]);                                              // 보관함에 남아 있던 시작만(정전으로 끝은 없음)
  const r = await db.ops2Run.findUnique({ where: { runId: "run-a3" } });
  eq("닫힘", [!!r.endedAt, r.reasonCode], [true, "RUN_END_MISSING"]);
});
test("34 끝 기록 없는 공정 — 챔버12 는 그대로", async () => {
  const a = new Device(C, "inst-a");
  await a.post([a.hello(), a.env("run_start", { runId: "run-c1", name: "앞 공정", chamber: "ch1" })]);
  await quiet(C, 40);
  const b = new Device(C, "inst-b");
  await b.post([b.hello()]);
  eq("닫지 않음", (await db.ops2Run.findUnique({ where: { runId: "run-c1" } })).endedAt, null);
});

// ───────────── 34 나: 기록 실패 → 복구 → 다시 실패 ─────────────
const recEv = (dev, code, ago = 0) => dev.env("event", { level: code === "RECORDER_FAILED" ? "warn" : "info", code, message: code,
  context: { source: "recorder", kind: code.toLowerCase() } }, { ago });
const outbox = async () => (await db.ops2ChatOutbox.findMany({ where: { equipment: K, kind: "alert" }, orderBy: { id: "asc" } })).map((x) => x.status);
test("34 기록 실패 → 복구 → 다시 실패 — 두 번째도 알림(따로 옴)", async () => {
  const dev = new Device(K, "inst-a");
  await dev.post([dev.hello()]);
  for (const c of ["RECORDER_FAILED", "RECORDER_RECOVERED", "RECORDER_FAILED", "RECORDER_RECOVERED"]) {
    await dev.post([recEv(dev, c)]);
    await sleep(15);
  }
  eq("네 번 다 보냄", await outbox(), ["queued", "queued", "queued", "queued"]);
  await dev.post([recEv(dev, "RECORDER_RECOVERED")]);
  await sleep(15);
  await dev.post([recEv(dev, "RECORDER_FAILED")]);
  await sleep(15);
  await dev.post([recEv(dev, "RECORDER_FAILED")]);
  eq("복구 없이 되풀이된 것은 지금처럼 반복", (await outbox()).slice(4), ["skipped", "queued", "skipped"]);
});
test("34 기록 실패 → 복구 → 다시 실패 — 한 묶음에 같이 와도", async () => {
  const dev = new Device(K, "inst-a");
  await dev.post([dev.hello()]);
  await dev.post(["RECORDER_FAILED", "RECORDER_RECOVERED", "RECORDER_FAILED", "RECORDER_FAILED"].map((c) => recEv(dev, c)));
  eq("앞의 셋은 보내고 되풀이는 반복", await outbox(), ["queued", "queued", "queued", "skipped"]);
});
test("34 기록 실패 — 공정 중에도 복구 뒤 다시 실패를 알림", async () => {
  const dev = new Device(K, "inst-a");
  await dev.post([dev.hello(), dev.env("run_start", { runId: "run-r1", name: "공정" })]);
  for (const c of ["RECORDER_FAILED", "RECORDER_FAILED", "RECORDER_RECOVERED", "RECORDER_FAILED"]) {
    await dev.post([recEv(dev, c)]);
    await sleep(15);
  }
  eq("되풀이만 반복", await outbox(), ["queued", "skipped", "queued", "queued"]);
});

// ───────────── 실행 ─────────────
for (const [name, fn] of cases) {
  current = name;
  console.log(name);
  await reset();
  try { await fn(); } catch (e) {
    const m = String(e?.message ?? e).split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 300);
    fails.push(`[${name}] 예외 ${m}`);
    console.log(`  실패 예외 ${m}`);
  }
}
await reset();
await db.$disconnect();
console.log(`\n확인 ${okN + fails.length}개 중 ${okN}개 맞음${fails.length ? `, ${fails.length}개 다름` : ""}(경우 ${cases.length}개)`);
if (fails.length) {
  console.error(fails.map((f) => `  ${f}`).join("\n"));
  process.exit(1);
}
process.exit(0);
