// 인라인 스퍼터(In-Line Sputter) 화면·레시피·구글챗 확인 — npm run ops2:inline-ui [-- --repo <In-Line-Sputter 경로>] [-- --show <확인 이름>]
// 장비 저장소(In-Line-Sputter — 기본 ../In-Line-Sputter, 환경변수 INLINE_REPO)의 시험대(v2/tests/inline_rig.make — 127.0.0.1 가짜 PLC +
// InlineSystem + 허브)를 python3 으로 몇 초 돌려 장비 묶음(web_schema.bundle)·state·사건·명령 결과를 받는다(진짜 PLC 에는 붙지 않는다).
//  1) 화면 부품(components/ops2/inline — 노트북 local 빌드와 같은 부품)을 esbuild 로 묶어 react-dom/server 로 그린다. 페이지 전체(InlineDevice)는
//     데이터 훅(useChk2·useRecipes)만 가짜로 바꿔(아래 fake-hooks) 정해 둔 hello·state 로 그린다 — 쓰기 잠금(bench)·끊김·PLC 값 오래됨·
//     권한 없음·미확정 표시·알람·거부 사유 문구·버튼 막힘.
//  2) 레시피: 장비 write_rcp 가 만든 .rcp 를 웹 parseRcp 로 읽고, 웹 writeRcp 가 만든 .rcp 를 장비 read_rcp 로 읽어 값이 같은지(왕복),
//     검사(범위·배수·STOP/RUN/END), PLC 값과 다른 칸.
//  3) 구글챗: lib/ops2/inline/chatCards.ts 카드에 챔버K 문구가 없고(머리 In-Line Sputter), lib/ops2/inline/chat.ts 넣기(가짜 DB) —
//     sim 은 보내지 않음·주소 없으면 보내지 않음·prod 는 queued·같은 알람 반복 억제.
// 새 의존성 없음. 묶은 파일은 node_modules/.cache/ops2-inline-ui/(git 밖). 다른 것이 하나라도 있으면 exit 1, 장비 저장소가 없으면 exit 2.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as esbuild from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const repo = resolve(arg("--repo") ?? process.env.INLINE_REPO ?? join(root, "..", "In-Line-Sputter"));
const show = arg("--show");
const cache = join(root, "node_modules", ".cache", "ops2-inline-ui");
mkdirSync(cache, { recursive: true });

// ───────────── 장비 sim 에서 묶음·state·사건·명령 결과 받기 ─────────────
const PY = String.raw`
import base64, json, math, sys, tempfile, time
from pathlib import Path
sys.path.insert(0, "v2/tests")
from inline_rig import make, wait
from v2.common.commands import Source
from v2.inline import hub as H, recipe as RCP, web_schema as WS

def clean(o):
    if isinstance(o, float):
        return o if math.isfinite(o) else None
    if isinstance(o, dict):
        return {str(k): clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [clean(v) for v in o]
    if o is None or isinstance(o, (str, int, bool)):
        return o
    return str(o)

out = {"cmd": {}}
with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    tmp = Path(tmp)
    s = make(tmp / "sim")
    s.store.version, s.store.pending_idle, s.store.pending_restart = 0, None, None   # 시험대 store(SimpleNamespace)에 없는 설정 상태 자리(state.configVersion·config)
    h = H.attach(s)
    try:
        assert s.start(10.0)
        assert wait(lambda: h.last_state is not None and (h.last_state["data"].get("links", {}).get("plc") or {}).get("q") == "ok", 10)
        def cmd(name, kind, args):
            r = h.run_command(kind, args, Source.WEB, cid="ui-" + name, by="ui@example.invalid")
            out["cmd"][name] = {"ok": r.ok, "reason": r.reason, "detail": r.detail}
        cmd("button", "BUTTON", {"tag": "pc.vv.on_btn"})
        cmd("sp_bad", "SETPOINT", {"tag": "pc.ar1.sp", "value": 99999})
        cmd("button_bad", "BUTTON", {"tag": "nope"})
        rec = RCP.blank("ui")
        rec.values[0] = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]
        rec.values[24] = ["RUN", "RUN", "END"] + ["STOP"] * 7
        cmd("recipe", "RECIPE_WRITE", {"name": "ui", "recipe": rec.to_json()})
        with s.sim.lock:                                     # 래더 알람 FIFO 에 32(Door/V Open Failed) — test_alarm_text 와 같은 길
            s.sim.mem.set("D", 12000, 1)
            s.sim.mem.set("D", 12001, 32)
        assert wait(lambda: (h.last_state["data"].get("alarms") or []) and (h.last_state["data"].get("plcRecipe") or {}).get("items", [{}])[0].get("steps") == rec.values[0], 10)
        out["rec_written"] = rec.to_json()
        out["bundle"] = WS.bundle()
        out["state"] = h.last_state
        out["feed"] = [e for e in h.recent if e["type"] in ("event", "run_start", "run_end", "cmd_result")]
    finally:
        s.stop()
    b = make(tmp / "bench", mode="bench")
    b.store.version, b.store.pending_idle, b.store.pending_restart = 0, None, None
    hb = H.attach(b)
    try:
        assert b.start(10.0)
        assert wait(lambda: hb.last_state is not None, 10)
        out["bench_state"] = hb.last_state
        r = hb.run_command("ABORT", {"target": "pc"}, Source.HMI, cid="ui-bench-abort", by="local")
        out["cmd"]["bench_abort"] = {"ok": r.ok, "reason": r.reason, "detail": r.detail}
        r = hb.run_command("BUZZER_STOP", {}, Source.HMI, cid="ui-bench-buzz", by="local")
        out["cmd"]["bench_buzz"] = {"ok": r.ok, "reason": r.reason, "detail": r.detail}
    finally:
        b.stop()
    # .rcp — 장비가 쓴 파일(웹 parseRcp 가 읽는다)
    r2 = RCP.blank("rcp")
    r2.values[0] = [1.5, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    r2.values[16][1] = 2.7
    r2.values[24] = ["RUN", "END"] + ["STOP"] * 8
    p = tmp / "dev.rcp"
    RCP.write_rcp(r2, p)
    out["rcp_dev"] = {"b64": base64.b64encode(p.read_bytes()).decode(), "values": r2.to_json()["items"]}
print(json.dumps(clean(out), ensure_ascii=False))
`;
if (!existsSync(join(repo, "v2", "inline", "system.py"))) {
  console.log(`장비 저장소가 없음: ${repo} (--repo 또는 INLINE_REPO) — 화면 확인을 못 함`);
  process.exit(2);
}
const py = (code, input) => execFileSync("python3", ["-c", code], {
  cwd: repo, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, input, env: { ...process.env, PYTHONPATH: repo, PYTHONIOENCODING: "utf-8" },
});
const fx = JSON.parse(py(PY));
const bundle = fx.bundle;
const st = fx.state.data;

// ───────────── 화면 부품 묶기(esbuild) — InlinePage 의 데이터 훅만 가짜로 ─────────────
const fakeHooks = join(cache, "fake-hooks.mjs");
writeFileSync(fakeHooks, `
export const ctl = { d: null, recipes: null };
export function useChk2() { return ctl.d; }
export function useRecipes() { return ctl.recipes; }
`);
const out = join(cache, "ui.mjs");
await esbuild.build({
  absWorkingDir: root, bundle: true, format: "esm", platform: "node", outfile: out, jsx: "automatic",
  tsconfig: join(root, "tsconfig.json"), external: ["react", "react-dom", "react/jsx-runtime", "lucide-react"], logLevel: "warning",
  define: { "process.env.NEXT_PUBLIC_BASE_PATH": '""' },
  plugins: [{ name: "fake-hooks", setup(b) {
    b.onResolve({ filter: /^\.\.\/chk\/(useChk2|useRecipes)$/ }, (a) => (/inline[\\/]InlinePage\.tsx$/.test(a.importer) ? { path: fakeHooks } : undefined));
  } }],
  stdin: {
    resolveDir: root, loader: "ts", contents: `
      export { InlineDevice, WEB_TABS, LOCAL_TABS } from "./components/ops2/inline/InlinePage";
      export { InlineStatus, InlineOperate } from "./components/ops2/inline/InlineStatus";
      export { default as InlineHmi } from "./components/ops2/inline/InlineHmi";
      export { default as InlineRecipes } from "./components/ops2/inline/InlineRecipes";
      export * as M from "./components/ops2/inline/model";
      export * as RC from "./lib/ops2/inline/recipe";
      export * as CC from "./lib/ops2/inline/chatCards";
      export { Chk2ModeContext } from "./components/ops2/chk/mode";
      export { ctl } from ${JSON.stringify(fakeHooks)};`,
  },
});
const U = await import(`${pathToFileURL(out).href}?t=${Date.now()}`);
const { renderToStaticMarkup } = await import("react-dom/server");
const { createElement: h } = await import("react");
const M = U.M, RC = U.RC;

const textOf = (html) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ");
/** 버튼 [글, 막힘] 목록 */
const buttonList = (html) => [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => [textOf(m[2]).trim(), /\sdisabled=""/.test(m[1]), m[1]]);
const render = (C, props, local = false) => renderToStaticMarkup(h(U.Chk2ModeContext.Provider, { value: { local, hmiKinds: [], detail: false } }, h(C, props)));
const noLock = () => null;
const noop = () => {};
const R = [];
const check = (name, cond, got) => R.push({ name, ok: !!cond, got });

// 페이지 전체 — useChk2 가짜 값
const KINDS = (bundle.commands ?? []).map((c) => c.kind);
const nowIso = new Date().toISOString();
const helloOf = (o = {}) => ({ equipment: "INLINE-SIM", instance: "i1", runMode: "sim", writesAllowed: true, webSchemaHash: "h", version: "t", commandKinds: KINDS,
  web: { online: true, hasSchema: true, lastSeenAt: nowIso, clockSkewMs: 0, perms: { canOperate: true, isAdmin: false, kinds: KINDS }, label: null }, ...o });
const dOf = ({ hello = helloOf(), state = { ts: nowIso, data: st }, streamUp = true, ...rest } = {}) => ({
  hello, bundle, state, feed: fx.feed, commands: [], runs: [], runBlocks: [], editBase: null, trend: [], streamUp, streamEver: true, offsetMs: 0,
  error: null, authLost: false, send: async () => ({ ok: true, status: 200, body: { status: "accepted" } }), loadSchema: noop, ...rest,
});
U.ctl.recipes = { list: [], error: null, canEdit: true, get: async () => ({ ok: false, error: "x" }), save: async () => ({ ok: false, error: "x" }), remove: async () => ({ ok: false, error: "x" }) };
const page = (d, mode = "web") => { U.ctl.d = d; return render(U.InlineDevice, { equipment: "INLINE-SIM", dirtyRef: { current: false }, mode }, mode === "local"); };
const CMD_RE = /ABORT|버저 정지|^ON$|^OFF$/;
const cmdButtons = (html) => buttonList(html).filter(([t]) => CMD_RE.test(t));

// ───────────── 1) 화면 ─────────────
check("cmd:sim — 가짜 PLC 에 BUTTON 받음·범위 밖 설정값 거부(BAD_ARGS)·없는 태그 거부·RECIPE_WRITE 받음",
      fx.cmd.button.ok && !fx.cmd.sp_bad.ok && fx.cmd.sp_bad.reason === "BAD_ARGS" && !fx.cmd.button_bad.ok && fx.cmd.recipe.ok, fx.cmd);
check("cmd:bench-lock — bench(읽기 전용)는 장비가 ABORT·버저 정지도 거부", !fx.cmd.bench_abort.ok && !fx.cmd.bench_buzz.ok,
      [fx.cmd.bench_abort, fx.cmd.bench_buzz]);
{
  const html = page(dOf()), t = textOf(html);
  const cmds = cmdButtons(render(U.InlineOperate, { bundle, st, lock: noLock, onAsk: noop }));
  check("ui:status-sim — 연결·PLC 정상·sim·알람 1개 칩, 읽기 전용 띠 없음", t.includes("PLC 정상") && t.includes("sim") && /알람 1개/.test(t)
        && !html.includes("data-inline-readonly"), t.slice(0, 300));
  check("ui:operate-open — 잠금 없으면 ABORT·버저 정지·ON/OFF 가 눌림", cmds.length > 20 && cmds.every(([, dis]) => !dis), cmds.filter(([, d]) => d).slice(0, 5));
}
{
  const bst = fx.bench_state.data;
  const d = dOf({ hello: helloOf({ runMode: "bench", writesAllowed: false }), state: { ts: nowIso, data: bst } });
  const html = page(d), t = textOf(html);
  const wl = M.writeLockOf(bst, false, bundle);
  const lock = (k, key) => M.lockReason({ authLost: false, perms: { canOperate: true, kinds: KINDS }, writeLock: wl, connected: true, webOnline: true, local: false,
    plcOk: true, inflight: () => false }, k, key);
  const op = render(U.InlineOperate, { bundle, st: bst, lock, onAsk: noop });
  const cmds = cmdButtons(op);
  const hmi = render(U.InlineHmi, { bundle, st: bst, lock, onAsk: noop });
  check("ui:readonly-banner — bench: '읽기 전용 — 조작은 기존 프로그램에서' 띠와 이유, 읽기 전용 칩", html.includes("data-inline-readonly")
        && t.includes(M.READ_ONLY_TEXT) && !!wl && t.includes(wl.reason) && t.includes("ABORT·버저 정지 포함"), { wl, t: t.slice(0, 400) });
  check("ui:readonly-all-locked — bench: ABORT·버저 정지·시퀀스·장치 ON/OFF·쓰기 모두 막힘(이유 title)",
        cmds.length > 20 && cmds.every(([, dis]) => dis) && buttonList(op).filter(([x]) => x === "쓰기").every(([, dis]) => dis)
        && cmds.every(([, , a]) => /title="[^"]+"/.test(a)), cmds.filter(([, dis]) => !dis).slice(0, 5));
  check("ui:readonly-local — 노트북 화면도 같은 띠", textOf(page(d, "local")).includes(M.READ_ONLY_TEXT), null);
  check("ui:hmi-drawn — HMI 탭은 묶음 hmiLayout 칸 수만큼 그림", (hmi.match(/data-hmi-item=/g) ?? []).length === bundle.hmiLayout.items.filter((i) => i.t !== "text").length,
        (hmi.match(/data-hmi-item=/g) ?? []).length);
}
{
  const old = new Date(Date.now() - 30_000).toISOString();
  const html = page(dOf({ state: { ts: old, data: st } })), t = textOf(html);
  const zones = [...html.matchAll(/data-inline-zone="pc">([\s\S]*?)<\/div>/g)].map((m) => textOf(m[1]));
  check("ui:disconnected — 장비 끊김(30 s): '장비 끊김' 알림, 값 비움(압력 —), '연결' 아님", t.includes("장비 끊김") && t.includes("값은 비웠고 조작이 잠겼습니다")
        && zones.length === 1 && zones[0].includes("압력 —") && !t.includes("PLC 정상"), { zones, t: t.slice(0, 400) });
  const stale = { ...st, links: { ...st.links, plc: { q: "stale", age: 12 } } };
  const h2 = page(dOf({ state: { ts: nowIso, data: stale } })), t2 = textOf(h2);
  check("ui:plc-stale — PLC 값 오래됨: 칩·알림, 값 비움(마지막 값을 지금 값처럼 그리지 않음)", t2.includes("PLC 값 오래됨") && t2.includes("값은 비웠고")
        && !t2.includes("7.6E+2") && !t2.includes("PLC 정상"), t2.slice(0, 400));
  const blind = M.lockReason({ authLost: false, perms: { canOperate: true, kinds: KINDS }, writeLock: null, connected: true, webOnline: true, local: false,
    plcOk: false, inflight: () => false }, "ABORT", "ABORT:pc");
  check("ui:plc-stale-lock — PLC 값 오래됨이면 ABORT 도 잠김(이유 있음)", !!blind, blind);
}
{
  const d = dOf({ hello: helloOf({ web: { ...helloOf().web, perms: { canOperate: false, isAdmin: false, kinds: [] } } }) });
  const html = page(d), t = textOf(html);
  const lk = M.lockReason({ authLost: false, perms: { canOperate: false, kinds: [] }, writeLock: null, connected: true, webOnline: true, local: false,
    plcOk: true, inflight: () => false }, "ABORT", "ABORT:pc");
  check("ui:no-permission — 권한 없음: '조회만 가능' 띠, ABORT 잠김(이유)", t.includes("조회만 가능합니다") && !!lk, { lk });
  const inflightStop = M.lockReason({ authLost: false, perms: { canOperate: true, kinds: KINDS }, writeLock: null, connected: true, webOnline: true, local: false,
    plcOk: true, inflight: () => true }, "ABORT", "ABORT:pc");
  check("ui:stop-not-inflight-locked — ABORT·버저 정지는 보내는 중이어도 다시 누를 수 있음", inflightStop === null, inflightStop);
}
{
  const html = render(U.InlineStatus, { bundle, st }), t = textOf(html);
  const pend = (bundle.plcTags ?? []).filter((x) => !x.confirmed);
  check("ui:unconfirmed — 미확정 태그에 '미확정' 표시와 설명(태그 note)", pend.length > 0 && html.includes("data-inline-pending") && t.includes("미확정")
        && /title="미확정 — [^"]+"/.test(html), pend.length);
  check("ui:alarm — 활성 알람 문구(번호·장비 알람 글)", html.includes("data-inline-alarms") && t.includes("[32]") && /Door\/V Open Failed/.test(t),
        st.alarms);
  const rej = fx.feed.find((e) => e.type === "cmd_result" && e.data.status === "rejected" && e.data.reasonCode === "BAD_ARGS");
  const label = M.reasonText(bundle, "BAD_ARGS");
  check("ui:reject-reason — 거부 사유 글은 묶음 reasons 표(코드 그대로가 아님)", !!rej && label && label !== "BAD_ARGS"
        && (bundle.reasons ?? []).some((r) => r.code === "BAD_ARGS" && r.label === label), { label, rej: rej?.data });
}

// ───────────── 2) 레시피 ─────────────
const env = RC.inlineRecipeEnvOf(bundle);
{
  const b64 = fx.rcp_dev.b64;
  const rows = RC.parseRcp(new Uint8Array(Buffer.from(b64, "base64")), env);
  const want = fx.rcp_dev.values;
  const same = rows.length === want.length && rows.every((r, i) => r.steps.every((v, j) => RC.sameCell(env.items[i], v, want[i].steps[j])));
  check("recipe:rcp-device-to-web — 장비 write_rcp 파일을 웹 parseRcp 가 같은 값으로", same, rows.slice(0, 2));
  const mine = RC.blankRows(env);
  mine[0].steps = [3, 1.25, 0, 0, 0, 0, 0, 0, 0, 0];
  mine[16].steps[0] = 1.3;
  mine[24].steps = ["RUN", "RUN", "RUN", "END", "STOP", "STOP", "STOP", "STOP", "STOP", "STOP"];
  const bytes = RC.writeRcp(mine, env);
  const back = JSON.parse(py(String.raw`
import base64, json, sys, tempfile
from pathlib import Path
from v2.inline import recipe as RCP
with tempfile.TemporaryDirectory() as t:
    p = Path(t) / "web.rcp"
    p.write_bytes(base64.b64decode(sys.stdin.read()))
    print(json.dumps(RCP.read_rcp(p).to_json()["items"]))
`, Buffer.from(bytes).toString("base64")));
  const same2 = back.every((r, i) => r.steps.every((v, j) => RC.sameCell(env.items[i], v, mine[i].steps[j])));
  check("recipe:rcp-web-to-device — 웹 writeRcp 파일을 장비 read_rcp 가 같은 값으로", same2, back.slice(0, 1));
  const again = RC.parseRcp(bytes, env);
  check("recipe:rcp-web-roundtrip — 웹 writeRcp → parseRcp 같은 값", again.every((r, i) => r.steps.every((v, j) => RC.sameCell(env.items[i], v, mine[i].steps[j]))), null);
  let bad = null;
  try { RC.parseRcp(new Uint8Array([0, 0, 0, 3, 65, 66, 67]), env); } catch (e) { bad = e instanceof RC.RcpError ? e.message : String(e); }
  check("recipe:rcp-bad — 형식이 다른 파일은 RcpError(문구)", typeof bad === "string" && bad.length > 0, bad);
}
{
  const rows = RC.blankRows(env);
  const okCheck = RC.checkInlineRows(rows, env);
  const broke = RC.blankRows(env);
  const big = env.items[0];
  broke[0].steps[0] = (big.max ?? 1e9) * 10;
  broke[24].steps[0] = "GO";
  const c2 = RC.checkInlineRows(broke, env);
  check("recipe:check — 빈 레시피는 오류 없음, 범위 밖·STOP/RUN/END 밖 값은 칸 오류", okCheck.errors.length === 0 && c2.cells.some((c) => c.item === 1 && c.step === 1)
        && c2.cells.some((c) => c.item === 25 && c.step === 1), { ok: okCheck.errors, bad: c2.errors.slice(0, 3) });
  const plc = st.plcRecipe;
  const fromPlc = RC.rowsFromPlc(plc?.items, env);
  const diff0 = fromPlc ? RC.diffWithPlc(fromPlc, plc.items, env) : null;
  const changed = fromPlc.map((r) => ({ ...r, steps: [...r.steps] }));
  changed[0].steps[3] = 41;
  const diff1 = RC.diffWithPlc(changed, plc.items, env);
  check("recipe:plc-diff — state.plcRecipe(가짜 PLC 에 쓴 값)와 같으면 다른 칸 0, 한 칸 바꾸면 그 칸만", !!plc && diff0?.size === 0
        && diff1?.size === 1 && diff1.has("1:4") && RC.diffWithPlc(changed, null, env) === null, { d0: diff0?.size, d1: diff1 && [...diff1] });
  const lockedWrite = (k) => (k === "RECIPE_WRITE" ? "잠김 — 읽기 전용" : null);
  const html = render(U.InlineRecipes, { bundle, st, recipes: U.ctl.recipes, lock: lockedWrite, onAsk: noop, notify: noop, dirtyRef: { current: false },
    start: { id: null, name: "t", rows: changed, updatedAt: null, texts: {} } });
  const nCells = (html.match(/data-cell="/g) ?? []).length;
  const diffCells = [...html.matchAll(/data-cell="([^"]+)"[^>]*data-diff="1"/g)].map((m) => m[1]);
  const pend = env.items.filter((i) => i.confirmed === false).map((i) => i.no);
  const writeBtn = buttonList(html).find(([x]) => x === "PLC 에 쓰기");
  check("recipe:grid — 25×10 칸, PLC 값과 다른 칸 표시(1:4), 미확정 항목(17·25) 표시, 읽기 전용이면 'PLC 에 쓰기' 막힘",
        nCells === env.items.length * env.steps && env.items.length === 25 && env.steps === 10 && diffCells.join() === "1:4"
        && pend.join() === "17,25" && (html.match(/data-inline-pending/g) ?? []).length === 2 && writeBtn?.[1] === true,
        { nCells, diffCells, pend, writeBtn: writeBtn?.slice(0, 2) });
}

// ───────────── 3) 구글챗 ─────────────
const realAlarm = fx.feed.find((e) => e.type === "event" && e.data.code === "PLC_ALARM");     // 가짜 PLC 래더 알람이 허브를 지나 나온 사건 그대로
check("chat:alarm-event — 가짜 PLC 알람 사건(PLC_ALARM, context.no 32)이 허브 사건으로 나옴", realAlarm?.data?.context?.no === 32, realAlarm?.data);
{
  const ts = new Date();
  const envs = [
    { id: "e1", ts, type: "run_start", data: { runId: "r1", chamber: "pc", name: "P/C PROCESS" } },
    { id: "e2", ts, type: "run_end", data: { runId: "r1", chamber: "pc", result: "completed", summary: { name: "P/C PROCESS" } } },
    { id: "e3", ts, type: "event", data: realAlarm.data },
    { id: "e4", ts, type: "event", data: { level: "warn", code: "PLC_DISCONNECTED", message: "끊김", context: { source: "plc", kind: "disconnected", chamber: null } } },
  ];
  const runs = new Map([["r1", { name: "P/C PROCESS", recipeName: null, startedAt: ts, endedAt: ts }]]);
  const items = U.CC.buildInlineItems(envs, { reason: () => "", zone: (z) => z, equipment: "In-Line Sputter 시뮬레이터" }, runs, (d) => String(d));
  const all = JSON.stringify(items);
  check("chat:cards — 공정 시작·끝·알람·PLC 끊김 카드, 머리 'In-Line Sputter', 챔버K 문구(Sputter Controller·Status Notification) 없음",
        items.map((i) => i.kind).join() === "run_start,run_end,alert,plc_link" && all.includes("In-Line Sputter") && items[2].key === "alarm|32"
        && !/Sputter Controller|Status Notification|챔버K|CH1|CH2/.test(all), items.map((i) => [i.kind, i.title]));
}
const fakeDb = join(cache, "fake-db.mjs");
writeFileSync(fakeDb, `
export const mem = { rows: [], device: null, nextId: 1 };
const match = (r, w = {}) => Object.entries(w).every(([k, v]) => {
  if (k === "OR") return v.some((x) => match(r, x));
  if (k === "payload") { const p = r.payload ?? {}; return p[v.path[0]] === v.equals; }
  if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date)) {
    if ("in" in v) return v.in.includes(r[k]);
    return false;
  }
  return r[k] === v;
});
export const ops2Db = {
  ops2Device: { findUnique: async () => mem.device },
  ops2Run: { findMany: async () => [] },
  ops2Event: { findMany: async () => [] },
  ops2ChatOutbox: {
    findMany: async ({ where }) => mem.rows.filter((r) => match(r, where)),
    findFirst: async ({ where }) => mem.rows.find((r) => match(r, where)) ?? null,
    createMany: async ({ data }) => { let n = 0; for (const d of data) { if (mem.rows.some((r) => r.msgId === d.msgId)) continue;
      mem.rows.push({ tries: 0, ...d, id: mem.nextId++ }); n += 1; } return { count: n }; },
    update: async () => null, updateMany: async () => ({ count: 0 }), count: async () => 0,
  },
};
export async function deviceBundle() { return ${JSON.stringify({ reasons: bundle.reasons, chambers: bundle.chambers })}; }
export const fmtKst = (x) => String(x);
`);
const chatOut = join(cache, "chat.mjs");
await esbuild.build({
  absWorkingDir: root, bundle: true, format: "esm", platform: "node", outfile: chatOut, logLevel: "warning", tsconfig: join(root, "tsconfig.json"),
  plugins: [{ name: "fake-db", setup(b) {
    b.onResolve({ filter: /^@\/lib\/ops2\/(db|browser|time)$|^@\/app\/generated\/prisma\/client$/ }, () => ({ path: fakeDb }));
  } }],
  stdin: { resolveDir: root, loader: "ts", contents: `export * as IC from "./lib/ops2/inline/chat"; export { mem } from ${JSON.stringify(fakeDb)};` },
});
const K = await import(`${pathToFileURL(chatOut).href}?t=${Date.now()}`);
{
  const mem = K.mem;
  const now = new Date();
  const alarm = (id) => ({ id, ts: now, type: "event", instance: "i", seq: 1, data: realAlarm.data });
  delete process.env.OPS2_CHAT_WEBHOOK_INLINE; delete process.env.OPS2_CHAT_ALERT_WEBHOOK_INLINE;
  mem.device = { runMode: "sim", clockSkewMs: 0, webSchemaHash: "h", label: null };
  await K.IC.enqueueChatInline("INLINE-SIM", [alarm("a0")], now);
  const simRow = { ...mem.rows[0] };
  mem.rows.length = 0;
  mem.device = { runMode: "prod", clockSkewMs: 0, webSchemaHash: "h", label: null };
  await K.IC.enqueueChatInline("INLINE", [alarm("a1")], now);
  const noAddr = { ...mem.rows[0] };
  mem.rows.length = 0;
  process.env.OPS2_CHAT_WEBHOOK_INLINE = "https://chat.example.invalid/inline";
  await K.IC.enqueueChatInline("INLINE", [alarm("a2")], now);
  await K.IC.enqueueChatInline("INLINE", [alarm("a3")], new Date(now.getTime() + 60_000));
  const rows = mem.rows.map((r) => [r.status, r.lastError]);
  delete process.env.OPS2_CHAT_WEBHOOK_INLINE;
  check("chat:enqueue — sim 은 보내지 않음(모드)·주소 없으면 보내지 않음·prod 는 queued·같은 알람 10 분 안 반복은 skipped",
        simRow.status === "skipped" && /모드 sim/.test(simRow.lastError) && noAddr.status === "skipped" && noAddr.lastError === "주소 없음"
        && rows[0]?.[0] === "queued" && rows[1]?.[0] === "skipped" && /반복/.test(rows[1]?.[1] ?? ""), { simRow: simRow.lastError, noAddr: noAddr.lastError, rows });
}

// ───────────── 결과 ─────────────
if (show) console.log(JSON.stringify(R.find((x) => x.name.startsWith(show)), null, 1)?.slice(0, 6000));
console.log(`인라인 스퍼터 화면·레시피·구글챗 확인 (장비 ${repo})`);
for (const r of R) if (!r.ok) console.log(`  ✗ ${r.name}\n      ${JSON.stringify(r.got)?.slice(0, 700)}`);
console.log(`  확인 ${R.length} · 맞음 ${R.filter((r) => r.ok).length} · 틀림 ${R.filter((r) => !r.ok).length}`);
process.exit(R.every((r) => r.ok) ? 0 : 1);
