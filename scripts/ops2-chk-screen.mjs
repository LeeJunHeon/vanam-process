// 챔버K 화면 동작 확인(W-30 보완 — 1·22·27·31·32·33·34) — npm run ops2:chk-screen [-- --repo <Chamber.K_program 경로>] [-- --only <글자>]
//   [-- --root <화면 코드 폴더>](기본 이 저장소 — 고치기 전 코드에서 실패하는지 볼 때)  [-- --shots <폴더>](경우마다 화면 그림)
// 진짜 화면 부품(components/ops2/chk — Chk2Page 웹 화면, Chk2Device 노트북 화면)을 esbuild 로 묶어 크로미움에서 열고, 이 PC 의 가짜 서버
// (127.0.0.1 — 브라우저 API 모양, 요청을 모두 적는다)에 붙여 눌러 본다. 묶음·hello·1초 state 는 장비 저장소의 시뮬레이터 시험대
// (python3 — v2.tests 의 R, 가상 시계)가 만든 것. 장비·웹 서버·DB·외부 주소에는 접속하지 않는다.
// 새 의존성 없음: 브라우저는 이 PC 에 깔린 playwright 를 찾아 쓴다(전역 설치도 됨). playwright 나 장비 저장소가 없으면 확인하지 못하고 exit 2.
// 하나라도 다르면 exit 1.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const here = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const root = resolve(arg("--root") ?? here);
const repo = resolve(arg("--repo") ?? process.env.CHK_REPO ?? join(here, "..", "Chamber.K_program"));
const only = arg("--only"), shots = arg("--shots");
const cache = join(here, "node_modules", ".cache", "ops2-chk-screen");
mkdirSync(cache, { recursive: true });
if (shots) mkdirSync(shots, { recursive: true });

let chromium;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch {
  console.error("playwright 가 없어 화면을 열 수 없습니다(npm i -g playwright 뒤 NODE_PATH, 또는 이 저장소 밖에 설치)");
  process.exit(2);
}
if (!existsSync(join(repo, "v2", "chk", "hub.py"))) {
  console.error(`장비 저장소가 없습니다: ${repo} (--repo 또는 CHK_REPO)`);
  process.exit(2);
}

// ───────────── 장비 sim 에서 묶음·hello·state ─────────────
const PY = String.raw`
import json, math, sys, tempfile
from pathlib import Path
from v2.chk import web_schema as WS
from v2.tests.test_process_engine import R, SHORT

def clean(o):
    if isinstance(o, float):
        return o if math.isfinite(o) else None
    if isinstance(o, dict):
        return {str(k): clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    return o if o is None or isinstance(o, (str, int, bool)) else str(o)

with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    r = R(Path(tmp), {"LOCAL_HMI_CONTROL": "always", "GAS_STABILIZE_SEC": 5.0})
    out = {"states": {}}
    keep = lambda name: out["states"].__setitem__(name, clean(r.rig.hub.last_state["data"]))
    r.on(4, lambda: keep("idle"))
    r.on(5, r.cmd("RECIPE_LOAD", {"name": "화면 시험", "rows": [dict(SHORT, process_name="가", process_time=1.0)],
                                  "id": "rx1", "updatedAt": "2026-12-20T01:02:03.000Z"}))
    r.on(8, lambda: keep("loaded"))
    r.on(9, r.cmd("RECIPE_START"))
    n = [0]
    def main_tick(_):
        n[0] += r.rig.process.state == "MAIN"
        if n[0] == 5:
            keep("main")
            n[0] += 1
    r.rig.loop.tick_hooks.append(main_tick)
    r.run(200)
    out["hello"] = clean(r.rig.hub.hello_data())
    out["bundle"] = clean(WS.bundle_for(r.rig.cfg, r.rig.store, r.rig.hub.sys.config_version))
sys.stdout.write(json.dumps(out, ensure_ascii=False))
`;
const FX = JSON.parse(execFileSync("python3", ["-c", PY], { cwd: repo, encoding: "utf8", maxBuffer: 64e6, env: { ...process.env, PYTHONIOENCODING: "utf-8" } }));
for (const k of ["idle", "loaded", "main"]) if (!FX.states[k]) throw new Error(`장비 sim 에서 state '${k}' 를 받지 못함`);

// ───────────── 화면 묶기 ─────────────
await esbuild.build({
  absWorkingDir: root, bundle: true, format: "esm", platform: "browser", outfile: join(cache, "app.js"), logLevel: "warning", jsx: "automatic",
  tsconfig: join(root, "tsconfig.json"), nodePaths: [join(here, "node_modules")],
  define: { "process.env.NODE_ENV": '"production"', "process.env.NEXT_PUBLIC_BASE_PATH": '""' },
  stdin: { resolveDir: root, loader: "tsx", contents: `
    import { useRef } from "react";
    import { createRoot } from "react-dom/client";
    import Chk2Page, { Chk2Device } from "./components/ops2/chk/Chk2Page";
    import { useChk2 } from "./components/ops2/chk/useChk2";
    function Local() {
      const dirtyRef = useRef(false);
      return <div className="space-y-3 p-3"><Chk2Device equipment="local" mode="local" dirtyRef={dirtyRef} /></div>;
    }
    // 챔버12 카드(Ch12Dash)와 같은 부르기 — 같이 쓰는 데이터 훅만
    function Hook() { const d = useChk2("CH12-SIM", "web"); (window as unknown as { d: unknown }).d = d; return <p>줄 {d.feed.length}</p>; }
    createRoot(document.getElementById("root")!).render(location.pathname === "/local" ? <Local /> : location.pathname === "/ch12" ? <Hook /> : <Chk2Page />);
  ` },
});
let css = "";
if (shots) {
  const postcss = (await import("postcss")).default, tailwind = (await import("@tailwindcss/postcss")).default;
  const src = join(here, "hmi", "index.css");
  css = (await postcss([tailwind({ base: here })]).process(readFileSync(src, "utf8"), { from: src })).css;
}

// ───────────── 가짜 서버(웹 API + 노트북 API) ─────────────
const EQ = "CHK2-SIM", INST = "inst-screen-1";
let S;                                          // 지금 경우의 서버 상태
const newServer = (o = {}) => ({
  state: "idle", patch: {},                     // 1초 state = FX.states[state] + patch
  live: true, ts: null, seq: 100,               // live = 1초마다 지금 시각으로, 아니면 ts 그대로 되풀이
  online: true, hasSchema: true, kinds: null, isAdmin: true, version: null,
  commands: [], runs: [], recipes: [], events: [], log: [], subs: new Set(), closeStreams: 0, schemaExtra: null,
  onCommand: () => ({ status: "accepted" }), onLocal: () => ({ ok: true, reason: null, detail: "" }), ...o,
});
const env = (type, data, o = {}) => ({ id: o.id ?? `${type}-${++S.seq}`, instance: INST, seq: S.seq, ts: new Date(o.at ?? Date.now()).toISOString(), type, data });
const wire = (e) => `id: ${e.id}\nevent: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
const push = (e) => { for (const r of S.subs) r.write(wire(e)); };
const event = (level, code, message, context, o) => env("event", { level, code, ruleId: null, message, context }, o);
const stateEnv = () => env("state", { ...FX.states[S.state], ...S.patch }, { at: S.live ? Date.now() : S.ts ?? Date.now() });
const bundleOf = () => ({ ...FX.bundle, deviceConfigVersion: FX.states.idle.configVersion, ...S.schemaExtra });
const hits = (re, method) => S.log.filter((x) => re.test(x.path) && (!method || x.method === method));

const srv = createServer((req, res) => {
  const u = new URL(req.url, "http://x"), p = u.pathname;
  const json = (o, code = 200) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
  if (p === "/app.js") { res.writeHead(200, { "Content-Type": "text/javascript" }); return res.end(readFileSync(join(cache, "app.js"))); }
  if (p === "/" || p === "/local" || p === "/ch12") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>${css}</style></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`);
  }
  if (!p.startsWith("/api/")) { res.writeHead(404); return res.end(); }
  let body = "";
  req.on("data", (c) => { body += c; });
  req.on("end", async () => {
    const rec = { path: p + u.search, method: req.method, body: body ? JSON.parse(body) : null, at: Date.now() };
    S.log.push(rec);
    if (p === "/api/ops2/devices") return json({ devices: [{ equipment: EQ, label: null, runMode: "sim" }] });
    if (/\/v1\/stream$/.test(p)) {
      if (S.closeStreams > 0) { S.closeStreams -= 1; res.writeHead(502); return res.end(); }
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      res.write("retry: 200\n: open\n\n");
      const mine = S;
      if (mine.state) res.write(wire(stateEnv()));
      for (const e of mine.events) res.write(wire(e));
      mine.subs.add(res);
      res.on("close", () => mine.subs.delete(res));
      return;
    }
    if (p === "/api/v1/hello") return json({ ...FX.hello, instance: INST });
    if (p === "/api/v1/schema") return json(bundleOf());
    if (p === "/api/v1/recipes") return json({ syncedAt: null, error: null, count: 0, recipes: [] });
    if (p === "/api/v1/command") return json({ id: rec.body.id, ...await S.onLocal(rec.body) });
    if (/\/v1\/hello$/.test(p)) {
      return json({ ...FX.hello, instance: INST, webSchemaHash: S.hasSchema ? FX.bundle.hash : null, version: S.version ?? FX.hello.version,
        web: { online: S.online, lastSeenAt: new Date(S.live ? Date.now() : S.ts ?? Date.now()).toISOString(), holderInstance: INST, sse: S.online, clockSkewMs: 0,
               serverNow: new Date().toISOString(), label: null, hasSchema: S.hasSchema,
               perms: { canOperate: true, isAdmin: S.isAdmin, kinds: S.kinds ?? FX.bundle.commands.filter((c) => c.sources.includes("web") && !/^CONFIG_/.test(c.kind)).map((c) => c.kind) } } });
    }
    if (/\/v1\/schema$/.test(p)) return S.hasSchema ? json(bundleOf()) : json({ error: "no_schema" }, 409);
    if (/\/v1\/commands$/.test(p)) return json({ commands: S.commands });
    if (/\/v1\/runs$/.test(p)) return json({ runs: S.runs });
    if (/\/v1\/command$/.test(p)) { const r = await S.onCommand(rec.body, rec); return json({ id: rec.body.id, ...r.body ?? r }, r.http ?? 200); }
    if (/\/recipes$/.test(p)) return json({ recipes: S.recipes.map(({ rows, gas, ...x }) => ({ ...x, rowCount: rows.length, gas: gas ?? null })), canEdit: true });
    const m = /\/recipes\/([^/]+)$/.exec(p);
    if (m) { const r = S.recipes.find((x) => x.id === decodeURIComponent(m[1])); return r ? json({ recipe: { ...r, rowCount: r.rows.length } }) : json({ error: "not_found" }, 404); }
    if (/\/config$/.test(p)) {
      if (req.method === "POST") return json({ version: 9, cmdId: "c", ack: { version: 9, ackStatus: "applied", appliedKeys: Object.keys(rec.body.changes ?? {}), errors: [] }, command: null });
      return json({ canApply: true, canRollback: true, deviceVersion: 1, current: Object.fromEntries(FX.bundle.params.filter((x) => x.scope !== "secret").map((x) => [x.key, x.current])),
        base: { version: 1, kind: "import" }, overridden: {}, resyncPending: false, currentRow: { version: 1, kind: "import", ackStatus: "applied", overriddenKeys: [], pendingKeys: [] },
        statePending: null, pending: [], webMaxVersion: 1, versions: [] });
    }
    return json({ error: `모르는 주소 ${p}` }, 404);
  });
});
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
const BASE = `http://127.0.0.1:${srv.address().port}`;
setInterval(() => { if (S?.state && S.subs.size) push(S.live ? stateEnv() : S.lastOld ??= stateEnv()); }, 1000).unref();

// ───────────── 확인 도구 ─────────────
const browser = await chromium.launch();
let nCase = 0, nOk = 0;
const fails = [], errs = [];
let cur = "";
const eq = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a === b) { nOk++; console.log(`  ok  ${name}`); } else { fails.push(`[${cur}] ${name}: ${a} ≠ ${b}`); console.log(`  실패 ${name}: ${a} ≠ ${b}`); }
};
const ok = (name, v, more = "") => { if (v) { nOk++; console.log(`  ok  ${name}`); } else { fails.push(`[${cur}] ${name}${more ? `: ${more}` : ""}`); console.log(`  실패 ${name}${more ? `: ${more}` : ""}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 4000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v || Date.now() - t > ms) return v; await sleep(50); } };
/** 경우 하나 — 새 브라우저 창에서 연다. fn(page, 도구) */
async function scene(name, path, server, fn) {
  if (only && !name.includes(only)) return;
  cur = name; nCase++;
  console.log(name);
  S = newServer(server);
  const mine = S;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: "Asia/Seoul", locale: "ko-KR" });
  const page = await ctx.newPage();
  page.setDefaultTimeout(4000);
  page.on("pageerror", (e) => errs.push(`[${name}] ${e.message}`));
  const body = () => page.evaluate(() => document.body.innerText);
  const t = {
    text: body,
    has: (s, ms) => until(async () => (await body()).includes(s), ms),
    btn: (s, exact = true) => page.getByRole("button", { name: s, exact }).first(),
    tab: async (s) => { await page.getByRole("button", { name: s, exact: true }).or(page.getByRole("tab", { name: s, exact: true })).first().click(); },
    run: async () => { await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click(); },
    dialog: () => page.getByRole("dialog").innerText(),
    sent: (kind) => mine.log.filter((x) => x.method === "POST" && /\/command$/.test(x.path.split("?")[0]) && x.body?.kind === kind),
  };
  try {
    await page.goto(`${BASE}${path}`);
    await until(async () => mine.subs.size > 0, 5000);
    await sleep(300);
    await fn(page, t);
  } catch (e) {
    fails.push(`[${name}] ${String(e?.message ?? e).split("\n")[0]}`);
    console.log(`  실패 ${String(e?.message ?? e).split("\n").slice(0, 3).join(" / ")}`);
  }
  if (shots) await page.screenshot({ path: join(shots, `${String(nCase).padStart(2, "0")}.png`) }).catch(() => {});
  for (const r of mine.subs) r.end();
  await ctx.close();
}
const HELD = "장비 끊김 · 30초 안에 돌아오면 실행";
const OLD_TS = () => Date.now() - 25_000;

// ───────────── 31 정지 ─────────────
for (const [button, kind] of [["STOP", "PROCESS_STOP"], ["ALL STOP", "ALL_STOP"]]) {
  await scene(`31 장비가 끊긴 때의 ${button} — 받아 두고, 돌아오면 결과까지 보인다`, "/", {
    live: false, ts: OLD_TS(), online: false,
    onCommand: (b, r) => { const n = S.log.filter((x) => x.body?.id === b.id).length; return n < 3 ? { status: "pending", offline: true } : { status: "accepted", r }; },
  }, async (page, t) => {
    ok("끊겨도 누를 수 있음", await t.btn(button).isEnabled());
    ok("부저 정지는 지금처럼 잠김", await t.btn("부저 정지").isDisabled());
    await t.btn(button).click();
    ok("확인창에 알림", (await t.dialog()).includes(HELD), await t.dialog());
    await t.run();
    ok("누르면 바로 알림", await t.has(HELD, 1500));
    ok("돌아온 뒤 결과", await t.has("장비가 받음", 5000));
    ok("기다린다는 알림은 사라짐", !(await t.text()).includes(`${HELD}\n`) && (await page.getByRole("status").allInnerTexts()).every((x) => !x.includes(HELD)));
    const ids = t.sent(kind).map((x) => x.body.id);
    ok("같은 명령을 다시 물음(새로 만들지 않음)", ids.length >= 3 && new Set(ids).size === 1, JSON.stringify(ids));
  });
}
await scene("31 장비가 끊긴 때의 ALL STOP — 30 s 안에 안 돌아오면 만료를 알림", "/", {
  live: false, ts: OLD_TS(), online: false,
  onCommand: (b) => (S.log.filter((x) => x.body?.id === b.id).length < 2 ? { status: "pending", offline: true } : { status: "expired", reasonCode: "WEB_EXPIRED" }),
}, async (page, t) => {
  await t.btn("ALL STOP").click();
  await t.run();
  ok("만료 알림", await t.has("실행하지 않음", 4000), (await page.getByRole("status").allInnerTexts()).join(" | "));
  ok("장비 확인 안내", (await page.getByRole("status").allInnerTexts()).some((x) => x.includes("장비를 직접 확인하세요")));
});
await scene("31 끊긴 동안 웹에 다시 묻다 한 번 실패해도 계속 묻는다", "/", {
  live: false, ts: OLD_TS(), online: false,
  onCommand: (b) => { const n = S.log.filter((x) => x.body?.id === b.id).length; return n === 1 ? { status: "pending", offline: true } : n === 2 ? { http: 502, body: { error: "bad_gateway" } } : { status: "accepted" }; },
}, async (page, t) => {
  await t.btn("ALL STOP").click();
  await t.run();
  ok("결과", await t.has("ALL STOP: 장비가 받음", 6000));
  ok("보낼 수 없었다는 알림 없음", !(await t.text()).includes("보낼 수 없었음"));
});
await scene("31 이어져 있을 때의 정지는 지금처럼 — 한 번 보내고 결과", "/", {}, async (page, t) => {
  await t.btn("ALL STOP").click();
  ok("확인창에 끊김 글 없음", !(await t.dialog()).includes("끊김"));
  await t.run();
  ok("결과", await t.has("ALL STOP: 장비가 받음"));
  eq("한 번", t.sent("ALL_STOP").length, 1);
});
await scene("31 장비 정보(묶음)가 없을 때도 정지", "/", { hasSchema: false, kinds: ["ALL_STOP", "PROCESS_STOP"] }, async (page, t) => {
  ok("누를 수 있음", await t.btn("ALL STOP").isEnabled() && await t.btn("STOP").isEnabled());
  await t.btn("ALL STOP").click();
  await t.run();
  ok("결과", await t.has("ALL STOP: 장비가 받음"));
});
await scene("31 노트북 화면 — 1초 처리가 멈춰 값이 오래돼도 정지를 누를 수 있다", "/local", { live: false, ts: OLD_TS() }, async (page, t) => {
  for (const b of ["부저 정지", "STOP", "ALL STOP"]) ok(`${b} 누를 수 있음`, await t.btn(b).isEnabled());
  await t.btn("ALL STOP").click();
  await t.run();
  ok("결과", await t.has("ALL STOP: 장비가 받음"));
  eq("보낸 수", t.sent("ALL_STOP").length, 1);
});

// ───────────── 1 끄기 확인 안 됨 ─────────────
const PENDING = [{ name: "ms", label: "Main Shutter", process: true, sinceS: 4.2 }, { name: "rf", label: "RF 파워", process: true, sinceS: 4.2 }];
for (const path of ["/", "/local"]) {
  await scene(`1 꺼짐을 확인하지 못한 출력을 화면 위쪽에(${path === "/" ? "웹" : "노트북"})`, path, { patch: { offPending: PENDING } }, async (page, t) => {
    const want = "끄기 확인 안 됨: Main Shutter, RF 파워 · PLC 통신이 돌아오면 자동으로 끔";
    ok("글", await t.has(want), (await t.text()).slice(0, 400));
    await t.tab("HMI");
    ok("다른 탭에서도 보임", await t.has(want));
    S.patch = { offPending: null };
    ok("다 꺼지면 사라짐", await until(async () => !(await t.text()).includes("끄기 확인 안 됨"), 3000));
  });
}
await scene("1 끊기면 마지막으로 받은 상태라고 밝힌다", "/", { live: false, ts: OLD_TS(), online: false, patch: { offPending: PENDING } }, async (page, t) => {
  ok("글", await t.has("끄기 확인 안 됨(마지막으로 받은 상태): Main Shutter, RF 파워"), (await t.text()).slice(0, 500));
});
await scene("공정 출력 끄기 순서 이름", "/", { state: "main", patch: { stopping: "output_off" } }, async (page, t) => {
  ok("이름", await t.has("정지 순서 실행 중: 공정 출력 끄기"));
});

// ───────────── 27 조작이 장비에 가지 않음 ─────────────
await scene("27 조작이 장비에 가지 않으면 화면 알림 — 닫으면 다시 보이지 않음", "/", {}, async (page, t) => {
  const e1 = event("warn", "COMMAND_WRITE_FAILED", "조작이 장비에 전달되지 않음: Ar 밸브 켜기 (시간 초과) · 상태를 보고 다시 조작", { source: "app", kind: "command_write_failed", data: { what: "Ar 밸브 켜기" } });
  const e2 = event("warn", "COMMAND_WRITE_FAILED", "조작이 장비에 전달되지 않음: 부저 정지 (연결 끊김) · 상태를 보고 다시 조작", { source: "app", kind: "command_write_failed", data: { what: "부저 정지" } });
  const old = event("warn", "COMMAND_WRITE_FAILED", "조작이 장비에 전달되지 않음: 옛 조작 (시간 초과)", { source: "app", kind: "command_write_failed" }, { at: Date.now() - 3600_000 });
  for (const e of [old, e1, e2]) { S.events.push(e); push(e); }
  const notes = () => page.getByRole("status").allInnerTexts();
  ok("둘 다 알림", await until(async () => { const n = await notes(); return n.some((x) => x.includes("Ar 밸브 켜기")) && n.some((x) => x.includes("부저 정지")); }), JSON.stringify(await notes()));
  ok("오래된 것은 알리지 않음", !(await notes()).some((x) => x.includes("옛 조작")));
  await page.getByRole("status").filter({ hasText: "Ar 밸브 켜기" }).getByRole("button", { name: "알림 닫기" }).click();
  ok("닫은 것만 사라짐", await until(async () => { const n = await notes(); return !n.some((x) => x.includes("Ar 밸브 켜기")) && n.some((x) => x.includes("부저 정지")); }));
  await page.reload();
  await until(async () => S.subs.size > 0);
  ok("새로고침해도 닫은 것은 안 보임", await until(async () => (await notes()).some((x) => x.includes("부저 정지"))) && !(await notes()).some((x) => x.includes("Ar 밸브 켜기")));
});

// ───────────── 22 증착 남은 시간에 단계 번호 ─────────────
await scene("22 증착 남은 시간 바꾸기에 화면이 본 단계 번호를 싣는다(다른 항목에는 싣지 않음)", "/", { state: "main" }, async (page, t) => {
  await t.tab("운전");
  await page.getByRole("button", { name: /공정 중 값 바꾸기/ }).click();
  const send = async (label, v) => {
    const row = page.locator("tr").filter({ hasText: label }).first();
    await row.locator("input").fill(v);
    await row.getByRole("button", { name: "보내기" }).click();
    await t.run();
  };
  const main = FX.bundle.adjust.items.find((x) => x.key === "process.main_remaining"), dc = FX.bundle.adjust.items.find((x) => x.key === "dc.power");
  await send(main.label, "30");
  await send(dc.label, "90");
  await until(async () => t.sent("PROCESS_ADJUST").length >= 2);
  eq("보낸 인자", t.sent("PROCESS_ADJUST").map((x) => x.body.args), [
    { device: "process", item: "main_remaining", value: 30, no: FX.states.main.run.current }, { device: "dc", item: "power", value: 90 }]);
});

// ───────────── 32 설정 숫자 입력 ─────────────
const F = FX.bundle.params.find((p) => p.type === "float" && p.min !== null && p.min <= 0.5 && p.max >= 4 && p.scope !== "secret" && !p.webLocked && !p.choices && !p.unused);
const I = FX.bundle.params.find((p) => p.type === "int" && p.min !== null && p.min <= 3 && p.max >= 40 && p.scope !== "secret" && !p.webLocked && !p.choices && !p.unused);
await scene(`32 설정 숫자 칸 — 소수점을 친 그대로(${F.key})`, "/", {}, async (page, t) => {
  await t.tab("설정");
  const box = async (p) => {
    await page.getByPlaceholder("키·라벨 찾기").fill(p.key);
    return page.locator("tr").filter({ has: page.getByText(p.key, { exact: true }) }).locator("input").first();
  };
  let b = await box(F);
  for (const v of ["3.5", "0.5", "2.05"]) {
    await b.fill("");
    await b.pressSequentially(v, { delay: 15 });
    eq(`${v} 를 치면`, await b.inputValue(), v);
  }
  await b.fill("");
  await b.pressSequentially("1.2.3");
  ok("숫자가 아니면 오류를 보임", (await t.text()).includes("숫자여야 함"));
  ok("오류면 적용 막힘", await page.getByRole("button", { name: /^적용\(/ }).isDisabled());
  await b.fill("");
  ok("비우면 오류(0 으로 보내지 않음)", (await t.text()).includes("숫자여야 함"));
  await b.pressSequentially("3.5");
  b = await box(I);
  await b.fill("");
  await b.pressSequentially("7.5");
  ok("정수 칸에 소수 — 오류", (await t.text()).includes("정수여야 함"));
  await b.fill("");
  await b.pressSequentially("37");
  await page.getByRole("button", { name: /^적용\(/ }).click();
  ok("확인창에 새 값", (await t.text()).includes("3.5"));
  await page.getByRole("button", { name: "적용", exact: true }).click();
  await until(async () => hits(/\/config\?/, "POST").length);
  eq("숫자로 보냄", hits(/\/config\?/, "POST")[0]?.body?.changes, { [F.key]: 3.5, [I.key]: 37 });
  ok("적용 뒤 칸이 비워짐", await until(async () => (await t.text()).includes("적용(0)")));
});

// ───────────── 33 화면 상태 ─────────────
const kindName = (source, kind) => FX.bundle.eventKinds.find((x) => x.source === source && x.kind === kind).label.replace(/^PLC /, "");
const NAS = kindName("app", "nas_copy_failed"), OFF = kindName("plc", "output_off_pending");
/** 새벽의 경고·오류·거부된 명령·이상으로 끝난 공정 넷, 그 뒤 평범한 줄 700개 */
const flood = async () => {
  const h = 3600_000;
  push(event("warn", "NAS_COPY_FAILED", "NAS", { source: "app", kind: "nas_copy_failed" }, { at: Date.now() - 5 * h }));
  push(event("error", "OUTPUT_OFF_PENDING", "꺼짐", { source: "plc", kind: "output_off_pending" }, { at: Date.now() - 4 * h }));
  push(env("cmd_result", { cmdId: "c1", kind: "PROCESS_START", status: "rejected", reasonCode: "PLC_LINK_DOWN", source: "web", by: "a@x" }, { at: Date.now() - 3 * h }));
  push(env("run_end", { runId: "rx", result: "aborted", reasonCode: "PLC_LINK_DOWN", summary: { name: "가" } }, { at: Date.now() - 2 * h }));
  await sleep(300);
  for (let i = 1000; i < 1700; i++) push(env("config_ack", { version: i, status: "applied" }, { at: Date.now() - h + i }));
  await sleep(1200);
};
await scene("33 열어 둔 화면 — 줄이 300개를 넘어도 경고·오류는 남는다", "/", {}, async (page, t) => {
  await flood();
  const x = await t.text();
  ok("경고", x.includes(NAS), NAS);
  ok("오류", x.includes(OFF), OFF);
  ok("거부된 명령", / 거부/.test(x));
  ok("이상으로 끝난 공정", x.includes("중단"));
  await t.tab("기록");
  ok("평범한 줄은 최근 것이 보임", await t.has("설정 버전 1699 적용됨"));
  ok("평범한 줄은 최근 300개만", !(await t.text()).includes("설정 버전 1399 적용됨"));
});
await scene("챔버12 는 그대로 — 최근 300줄, 정지도 한 번만 보냄", "/ch12", { onCommand: () => ({ status: "sent" }) }, async (page, t) => {
  await flood();
  eq("줄 수", await page.evaluate(() => window.d.feed.length), 300);
  eq("경고를 따로 남기지 않음", await page.evaluate(() => window.d.feed.filter((e) => e.type !== "config_ack").length), 0);
  const r = await page.evaluate(() => window.d.send("PROCESS_STOP", {}, "정지"));
  eq("첫 답 그대로", [r.body.status, t.sent("PROCESS_STOP").length], ["sent", 1]);
});
const ROW = { process_name: "가", ar: true, ar_flow: 20, working_pressure: 5, process_time: 1, shutter_delay: 0.1, use_dc: true, dc_power: 100, gun1: true };
const RECIPE = { id: "rx1", kind: "process", name: "화면 시험", rows: [ROW], bundleVersion: 30, createdBy: "a@x", createdAt: "2026-12-19T00:00:00.000Z",
  updatedBy: "a@x", updatedAt: "2026-12-20T01:02:03.000Z", check: null };
const HEAT = { ...RECIPE, id: "hx1", kind: "heater", name: "히터 시험", rows: [], gas: null };
await scene("33 고른 레시피를 한 번만 읽는다", "/", { recipes: [RECIPE, HEAT] }, async (page, t) => {
  await t.tab("운전");
  await page.getByLabel("공정 레시피 고르기").selectOption("rx1");
  await page.getByLabel("히터 레시피 고르기").selectOption("hx1");
  await sleep(3500);
  eq("공정 레시피 읽은 수", hits(/\/recipes\/rx1$/).length, 1);
  eq("히터 레시피 읽은 수", hits(/\/recipes\/hx1$/).length, 1);
});
await scene("33 고른 뒤 다른 사람이 고친 레시피 — 적재는 최신 내용으로", "/", { recipes: [RECIPE] }, async (page, t) => {
  await t.tab("운전");
  await page.getByLabel("공정 레시피 고르기").selectOption("rx1");
  await until(async () => t.btn("적재").isEnabled());
  const at = "2026-12-21T07:00:00.000Z";
  S.recipes = [{ ...RECIPE, rows: [{ ...ROW, dc_power: 150 }], updatedAt: at }];
  await t.btn("적재").click();
  await until(async () => page.getByRole("dialog").count());
  ok("확인창에 새 값", /150/.test(await t.dialog()), await t.dialog());
  await t.run();
  await until(async () => t.sent("RECIPE_LOAD").length);
  const a = t.sent("RECIPE_LOAD")[0]?.body.args ?? {};
  eq("새 내용·새 수정 시각", [a.rows?.[0]?.dc_power, a.updatedAt], [150, at]);
});
await scene("33 화면이 다시 붙으면 공정·명령 목록도 다시 읽는다", "/", {}, async (page, t) => {
  const n = () => [hits(/\/v1\/runs\?/).length, hits(/\/v1\/commands\?/).length];
  await sleep(500);
  eq("처음에는 한 번씩", n(), [1, 1]);
  S.runs = [{ runId: "r1", name: "끊긴 사이 끝난 공정", recipeName: null, startedBy: "a@x", stepNo: 1, startedAt: new Date(Date.now() - 600_000).toISOString(),
              endedAt: new Date().toISOString(), result: "error", reasonCode: "RUN_END_MISSING" }];
  S.closeStreams = 1;                                       // 한 번은 502 — 화면이 스스로 다시 연다
  for (const r of S.subs) r.end();
  ok("다시 읽음", await until(async () => n().every((x) => x >= 2), 6000), JSON.stringify(n()));
  ok("새 공정이 보임", await t.has("끊긴 사이 끝난 공정"));
  ok("끝 기록이 없는 까닭(34)", await t.has("프로그램 재시작으로 끝 기록 없음"));
});

// ───────────── 34 확인창에서 본 레시피 ─────────────
const SEEN = { name: "화면 시험", updatedAt: "2026-12-20T01:02:03.000Z" };
await scene("34 적재 시작에 확인창에서 본 레시피(이름·수정 시각)를 싣는다(웹)", "/", { state: "loaded", recipes: [RECIPE] }, async (page, t) => {
  await t.tab("운전");
  await t.btn("적재 시작", false).click();
  await until(async () => page.getByRole("dialog").count());
  await t.run();
  await until(async () => t.sent("RECIPE_START").length);
  eq("보낸 인자", t.sent("RECIPE_START")[0]?.body.args, SEEN);
});
await scene("34 확인창이 뜬 사이 다른 레시피가 적재돼도 본 것을 싣는다", "/", { state: "loaded", recipes: [RECIPE] }, async (page, t) => {
  await t.tab("운전");
  await t.btn("적재 시작", false).click();
  await until(async () => page.getByRole("dialog").count());
  S.patch = { recipe: { ...FX.states.loaded.recipe, name: "다른 레시피", id: "rx2", updatedAt: "2026-12-21T00:00:00.000Z" } };
  S.onCommand = () => ({ status: "rejected", reasonCode: "RECIPE_STALE", detail: "" });
  await t.has("다른 레시피");
  await t.run();
  await until(async () => t.sent("RECIPE_START").length);
  eq("보낸 인자", t.sent("RECIPE_START")[0]?.body.args, SEEN);
  ok("거부 이유", await t.has("화면이 본 레시피와 다름"));
});
await scene("34 이름이 같은 웹 레시피를 적재 뒤 고쳤으면 확인창이 그렇게 말한다", "/", { state: "loaded", recipes: [{ ...RECIPE, updatedAt: "2026-12-21T05:00:00.000Z" }] }, async (page, t) => {
  await t.tab("운전");
  await t.btn("적재 시작", false).click();
  await until(async () => page.getByRole("dialog").count());
  ok("글", (await t.dialog()).includes("적재한 뒤 웹에서 고친 레시피"), await t.dialog());
  await t.run();
  await until(async () => t.sent("RECIPE_START").length);
  eq("인자는 장비에 적재된 것", t.sent("RECIPE_START")[0]?.body.args, SEEN);
});
await scene("34 웹 수정 시각이 없는 적재(노트북에서 만든 것·옛 방식)는 빈 글로", "/", { state: "loaded",
  patch: { recipe: { ...FX.states.loaded.recipe, id: null, updatedAt: null } } }, async (page, t) => {
  await t.tab("운전");
  await t.btn("적재 시작", false).click();
  await until(async () => page.getByRole("dialog").count());
  await t.run();
  await until(async () => t.sent("RECIPE_START").length);
  eq("보낸 인자", t.sent("RECIPE_START")[0]?.body.args, { name: "화면 시험", updatedAt: "" });
});
await scene("34 적재된 레시피 시작에 본 레시피를 싣는다(노트북)", "/local", { state: "loaded" }, async (page, t) => {
  await t.tab("운전");
  await t.btn("적재된 레시피 시작", false).click();
  await t.run();
  await until(async () => t.sent("RECIPE_START").length);
  eq("보낸 인자", t.sent("RECIPE_START")[0]?.body.args, SEEN);
});
await scene("34 레시피 편집 화면의 [적재]도 id·수정 시각을 보낸다", "/", { recipes: [RECIPE] }, async (page, t) => {
  await t.tab("레시피");
  await page.getByRole("button", { name: "편집" }).first().click();
  await until(async () => page.getByRole("button", { name: "적재" }).count());
  const b = page.getByRole("button", { name: "적재", exact: true });
  await b.last().click();
  await t.run();
  await until(async () => t.sent("RECIPE_LOAD").length);
  const a = t.sent("RECIPE_LOAD")[0]?.body.args ?? {};
  eq("id·수정 시각", [a.id, a.updatedAt, a.name], ["rx1", RECIPE.updatedAt, "화면 시험"]);
});

await browser.close();
srv.close();
for (const e of errs) fails.push(`화면 오류 ${e}`);
console.log(`\n확인 ${nOk + fails.length}개 중 ${nOk}개 맞음${fails.length ? `, ${fails.length}개 다름` : ""}(경우 ${nCase}개)`);
for (const f of fails) console.log(`  ${f}`);
process.exit(fails.length ? 1 : 0);
