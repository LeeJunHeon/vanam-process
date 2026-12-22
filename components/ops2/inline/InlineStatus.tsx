"use client";

// 인라인 스퍼터 상태 탭·운전 탭. 장치·시퀀스·버튼·설정값 목록은 장비 묶음(태그 표·명령)에서 만든다(model.ts) — PLC 주소는 쓰지 않는다.
// 상태: 구역 카드(L/L·P/C·Full Auto — 진행 시퀀스·단계·압력·공정 id) · 진공 값 · 장치(펌프·밸브·가스·전원·히터 램프와 래더 인터록 OK) ·
//   가스 SP/PV · DC/RF · 히터 · 시스템 센서 · 인터록 꺼짐 · 알람. 값이 없으면(끊김·PLC 값 오래됨 — 부르는 쪽이 비운 state) "—"·점선.
// 운전: ABORT(L/L·P/C·SYSTEM)·버저 정지 · 시퀀스 ON/OFF · 장치 ON/OFF · 그 밖의 PLC 버튼(그룹별) · 설정값(SETPOINT) · DC 입력 모드 · Config 인터록 값.
//   모든 버튼·설정값 쓰기는 확인창을 거친다. 잠김이면 자물쇠와 이유(마우스). 미확정 태그는 '미확정' 표시와 설명(태그 note).
// PC 가 래더 인터록을 대신 판단하지 않는다 — 인터록 OK 는 보여 주기만 한다(누름은 래더가 판단).
import { useMemo, useState } from "react";
import { HelpCircle } from "lucide-react";
import { FS, Btn, Card, Chip, Empty, KV, StateBox, Val, type Ask } from "../chk/kit";
import {
  ABORT_LABEL, DEVICE_GROUPS, abortTargets, alarmLines, buttonAsk, deviceOn, devicesOf, groupLabel, interlockOff, pendingNote, recentAlarmLines,
  secText, sequencesOf, tagMap, valueText, zoneLabel, type Device, type ITag, type InlineBundle, type InlineState,
} from "./model";

type Lock = (kind: string, key?: string) => string | null;

/** 미확정 표시 — 마우스를 올리면 태그 설명(note) */
export function Pending({ tags }: { tags: ITag[] }) {
  if (!tags.length) return null;
  return (
    <span title={tags.map(pendingNote).join("\n")} data-inline-pending=""
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-[6px] border border-dashed border-[#B54708] px-1 ${FS.small} font-semibold text-[#B54708]`}>
      <HelpCircle size={11} aria-hidden />미확정
    </span>
  );
}

/** 값 한 줄(태그 하나) */
function TagRow({ t, snap, k }: { t: ITag | undefined; snap: Record<string, unknown> | undefined; k?: string }) {
  if (!t) return null;
  const v = snap?.[t.key];
  return (
    <KV k={<span className="inline-flex items-center gap-1">{k ?? t.label}<Pending tags={t.confirmed ? [] : [t]} /></span>}>
      {t.type === "bit" ? <StateBox on={typeof v === "boolean" ? v : null} label={v === true ? "ON" : v === false ? "OFF" : "—"} />
        : <Val text={valueText(t, v)} unit={t.unit} />}
    </KV>
  );
}

function ZoneCard({ b, st, z }: { b: InlineBundle | null; st: InlineState | null; z: string }) {
  const zs = st?.chambers?.[z];
  const tags = tagMap(b);
  const c = (b?.chambers ?? []).find((x) => x.key === z);
  const active = Object.entries(zs?.sequences ?? {}).filter(([, s]) => s.active);
  const busy = (zs?.procState ?? "IDLE") !== "IDLE";
  return (
    <Card title={<span className="flex items-center gap-2">{zoneLabel(b, z)}
      {st?.blind ? <Chip>모름</Chip> : busy ? <Chip tone="dark">{zs?.procState}</Chip> : <Chip>대기</Chip>}</span>} tight>
      <div data-inline-zone={z}>
        {c?.pressure && <TagRow t={tags.get(c.pressure)} snap={st?.snapshot} k="압력" />}
        <KV k="진행 시퀀스">{active.length ? active.map(([k, s]) => `${tags.get(`${k}.start_btn`)?.label.replace(/\s*ON$/u, "") ?? k}${s.step != null ? ` · 단계 ${s.step}` : ""}`).join(", ") : <span className="text-[#8A929D]">없음</span>}</KV>
        {zs?.run && <>
          <KV k="레시피">{zs.run.recipeName ?? <span className="text-[#8A929D]">모름(이 프로그램이 쓴 레시피 아님)</span>}</KV>
          {typeof zs.run.recipeStep === "number" && <KV k="레시피 단계">{zs.run.recipeStep}</KV>}
          {typeof zs.run.scanSet === "number" && <KV k="스캔"><Val text={`${zs.run.scanCount ?? "—"} / ${zs.run.scanSet}`} /></KV>}
          <KV k="경과"><Val text={secText(zs.run.elapsedS)} /></KV>
        </>}
        {zs?.runId && <KV k="공정 id"><span className="font-mono">{zs.runId.slice(0, 12)}</span></KV>}
        {zs?.alarmStall && (
          <p className={`mt-1 rounded-[8px] bg-[#FEE4E2] px-2 py-1 ${FS.body} font-semibold text-[#B42318]`} data-inline-stall={z}>
            알람 [{zs.alarmStall.no}] {zs.alarmStall.text} — {zs.alarmStall.stalled ? "공정이 끝나지 않고 멈춰 있음. ABORT 가 필요할 수 있습니다" : "공정이 저절로 끝나지 않으면 ABORT 로 멈추세요"}
          </p>
        )}
      </div>
    </Card>
  );
}

function DeviceLine({ d, snap }: { d: Device; snap: Record<string, unknown> | undefined }) {
  const on = deviceOn(d, snap);
  const il = d.interlock ? snap?.[d.interlock.key] : undefined;
  return (
    <div className={`flex min-h-[28px] items-center justify-between gap-2 ${FS.body}`} data-inline-device={d.base}>
      <span className="flex min-w-0 items-center gap-1.5"><StateBox on={on} label={d.label} /><Pending tags={d.unconfirmed} /></span>
      {d.interlock && (il === false ? <Chip tone="warn" title="래더 인터록 조건이 맞지 않음(누름은 래더가 판단)">인터록</Chip>
        : il === true ? <span className={`${FS.small} text-[#8A929D]`}>인터록 OK</span> : <span className={`${FS.small} text-[#8A929D]`}>—</span>)}
    </div>
  );
}

export function InlineStatus({ bundle, st }: { bundle: InlineBundle | null; st: InlineState | null }) {
  const snap = st?.snapshot;
  const tags = useMemo(() => tagMap(bundle), [bundle]);
  const devs = useMemo(() => devicesOf(bundle), [bundle]);
  const zones = (bundle?.chambers ?? []).map((c) => c.key);
  const alarms = alarmLines(st);
  const recent = recentAlarmLines(st);
  const ilOff = interlockOff(devs, snap);
  const T = (k: string, label?: string) => <TagRow key={k} t={tags.get(k)} snap={snap} k={label} />;
  if (!bundle) return <Card><Empty>장비 정보를 받는 중입니다.</Empty></Card>;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <Card title={`지금 알람${alarms.length ? ` ${alarms.length}` : ""}`} tight>
          {alarms.length ? (
            <ul className="space-y-1" data-inline-alarms="">
              {alarms.map((a) => <li key={a.key} className={`rounded-[8px] bg-[#FEE4E2] px-2 py-1 ${FS.body} font-semibold text-[#B42318]`}>{a.text}</li>)}
            </ul>
          ) : <p className={`${FS.body} text-[#5B6470]`}>{st?.blind ? "값 없음(연결·PLC 확인)" : "켜져 있는 PLC 알람 비트 없음"}</p>}
          <p className={`mt-1 ${FS.small} text-[#8A929D]`}>PLC 알람 비트(SYSTEM ALARM·온도 조절기)가 켜져 있는 동안만 보입니다.</p>
        </Card>
        <Card title="최근 알람" tight>
          {recent.length ? (
            <ul className="max-h-52 space-y-0.5 overflow-y-auto" data-inline-recent-alarms="">
              {recent.map((a) => (
                <li key={a.key} className={`flex gap-2 ${FS.body} ${a.acked ? "text-[#5B6470]" : "font-semibold text-[#B42318]"}`}>
                  <span className="shrink-0 tabular-nums">{new Date(a.at * 1000).toLocaleTimeString("ko-KR", { hour12: false })}</span>
                  <span className="min-w-0 flex-1">[{a.no}] {a.text}</span>
                  <span className={`shrink-0 ${FS.small}`}>{a.acked ? `확인${a.by ? ` · ${a.by}` : ""}` : "확인 전"}</span>
                </li>
              ))}
            </ul>
          ) : <p className={`${FS.body} text-[#5B6470]`}>없음</p>}
          <p className={`mt-1 ${FS.small} text-[#8A929D]`}>PLC 알람 기록(번호). 버저 정지 또는 PLC 버저가 꺼지면 확인됨.</p>
        </Card>
      </div>
      {st?.recipePartial && (
        <p className={`rounded-[12px] border border-[#F7C1BB] bg-[#FEE4E2] px-4 py-2 ${FS.body} font-semibold text-[#B42318]`} data-inline-recipe-partial="">
          PLC 레시피가 일부만 바뀜{st.recipePartial.name ? ` — ${st.recipePartial.name}` : ""}. 레시피를 PLC 에 다시 쓰기 전에는 공정을 시작하지 마세요.
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {zones.map((z) => <ZoneCard key={z} b={bundle} st={st} z={z} />)}
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        <Card title="진공" tight>
          {T("pc.pressure")}{T("pc.line_pressure")}{T("pc.ccg")}{T("pc.baratron")}{T("ll.pressure")}{T("ll.line_pressure")}{T("pc.tmp_speed")}
          {T("pc.vac.base_ok")}{T("pc.vac.chamber_ok")}{T("pc.vac.line_ok")}{T("pc.atm")}{T("ll.atm")}
        </Card>
        <Card title="가스 SP / PV" tight>
          {[["pc.ar1", "Ar-1"], ["pc.ar2", "Ar-2"], ["pc.o2", "O2"], ["ll.ar", "L.Ar"]].map(([k, n]) => {
            const sp = tags.get(`${k}.sp`), pv = tags.get(`${k}.pv`);
            const pend = [sp, pv].filter((t): t is ITag => !!t && !t.confirmed);
            return (
              <KV key={k} k={<span className="inline-flex items-center gap-1">{n}<Pending tags={pend} /></span>}>
                <Val text={valueText(pv, snap?.[`${k}.pv`])} unit={pv?.unit} /> <span className="text-[#8A929D]">/ 설정 {valueText(sp, snap?.[`${k}.sp`]) || "—"}</span>
              </KV>
            );
          })}
        </Card>
        <Card title="Pulse DC · RF" tight>
          {T("pc.dc.lamp", "Pulse DC 출력")}{T("pc.dc.power")}{T("pc.dc.voltage")}{T("pc.dc.current")}{T("pc.dc.sp")}
          {T("pc.dc.mode_p")}{T("pc.dc.mode_v")}{T("pc.dc.mode_i")}{T("pc.dc.arc")}{T("pc.dc.fault")}
          {T("ll.rf.lamp", "RF 출력")}{T("ll.rf.forward")}{T("ll.rf.reflect")}{T("ll.rf.sp")}
        </Card>
        <Card title="히터" tight>
          {[1, 2, 3, 4, 5, 6].map((i) => {
            const pv = tags.get(`pc.heater${i}.pv`), sp = tags.get(`pc.heater${i}.sp`);
            if (!pv) return null;
            return (
              <KV key={i} k={<span className="inline-flex items-center gap-1">P/C HEATER {i}<Pending tags={[pv, sp].filter((t): t is ITag => !!t && !t.confirmed)} /></span>}>
                <Val text={valueText(pv, snap?.[pv.key])} unit={pv.unit} /> <span className="text-[#8A929D]">/ SV {valueText(sp, snap?.[sp?.key ?? ""]) || "—"}</span>
              </KV>
            );
          })}
          {T("ll.heater.pv")}{T("ll.heater.sp")}
        </Card>
        <Card title="시스템" tight>
          {T("sys.ready")}{T("sys.main_power")}{T("sys.air_pressure")}{T("sys.water_pressure")}{T("pc.water_flow")}{T("sys.buzzer")}{T("sys.lamp_red")}
          {T("pc.tmp.normal")}{T("pc.tmp.acc")}{T("pc.tmp.fault")}{T("pc.tv.ready")}{T("pc.tv.pid_active")}
          {T("recipe.step_no")}{T("pc.scan.active")}{T("pc.scan.count")}
        </Card>
        <Card title={`인터록 꺼짐${ilOff.length ? ` ${ilOff.length}` : ""}`} tight>
          {ilOff.length ? ilOff.map((d) => <DeviceLine key={d.base} d={d} snap={snap} />)
            : <p className={`${FS.body} text-[#5B6470]`}>{st?.blind ? "값 없음" : "모든 장치의 래더 인터록 조건이 맞습니다"}</p>}
          <p className={`mt-1 ${FS.small} text-[#8A929D]`}>인터록은 PLC 래더가 판단합니다. 여기서는 보여 주기만 합니다.</p>
        </Card>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
        {DEVICE_GROUPS.map((g) => {
          const list = devs.filter((d) => d.group === g);
          if (!list.length) return null;
          return <Card key={g} title={groupLabel(g)} tight>{list.map((d) => <DeviceLine key={d.base} d={d} snap={snap} />)}</Card>;
        })}
      </div>
    </div>
  );
}

// ───────────── 운전 ─────────────
export function SetpointRow({ t, snap, lock, onAsk }: { t: ITag; snap: Record<string, unknown> | undefined; lock: Lock; onAsk: (a: Ask) => void }) {
  const [text, setText] = useState("");
  const kind = t.kind === "config" ? "CONFIG_SET" : "SETPOINT";
  const key = `${kind}:${t.key}`;
  const lk = lock(kind, key);
  const v = Number(text);
  const ok = text.trim() !== "" && Number.isFinite(v);
  const go = () => {
    if (!ok) return;
    onAsk({ kind, label: t.label, detail: `→ ${v} ${t.unit}`.trim(), args: kind === "CONFIG_SET" ? { key: t.key, value: v } : { tag: t.key, value: v }, key,
            lines: [`지금 값 ${valueText(t, snap?.[t.key]) || "—"} ${t.unit}`.trim(), ...(t.confirmed ? [] : [pendingNote(t)])] });
  };
  return (
    <div className={`flex flex-wrap items-center gap-2 py-1 ${FS.body}`} data-inline-setpoint={t.key}>
      <span className="flex min-w-[10rem] flex-1 items-center gap-1 text-[#5B6470]">{t.label}<Pending tags={t.confirmed ? [] : [t]} /></span>
      <span className="min-w-[6rem] text-right"><Val text={valueText(t, snap?.[t.key])} unit={t.unit} /></span>
      <input value={text} onChange={(e) => setText(e.target.value)} inputMode="decimal" aria-label={`${t.label} 새 값`} disabled={!!lk}
        className={`h-9 w-24 rounded-[8px] border border-[#D9DDE3] bg-white px-2 text-right ${FS.body} disabled:opacity-45`} placeholder="새 값" />
      <Btn size="sm" kind="primary" lock={lk} disabled={!ok} onClick={go}>쓰기</Btn>
    </div>
  );
}

export function InlineOperate({ bundle, st, lock, onAsk }: {
  bundle: InlineBundle | null; st: InlineState | null; lock: Lock; onAsk: (a: Ask) => void;
}) {
  const snap = st?.snapshot;
  const tags = useMemo(() => tagMap(bundle), [bundle]);
  const devs = useMemo(() => devicesOf(bundle), [bundle]);
  const seqs = useMemo(() => sequencesOf(bundle), [bundle]);
  const [group, setGroup] = useState<string>("pc.vacuum");
  if (!bundle) return <Card><Empty>장비 정보를 받는 중입니다.</Empty></Card>;
  const btn = (t: ITag | undefined, label?: string, danger = false) => {
    if (!t) return null;
    const key = `BUTTON:${t.key}`;
    return (
      <Btn key={t.key} size="sm" kind={danger ? "danger" : "neutral"} lock={lock("BUTTON", key)} title={t.confirmed ? t.note : pendingNote(t)}
        onClick={() => { const a = buttonAsk(bundle, t, snap); onAsk({ ...a, danger: a.danger || danger }); }}>
        {label ?? t.label}{!t.confirmed && <span className="text-[#B54708]">?</span>}
      </Btn>
    );
  };
  const groups = DEVICE_GROUPS.filter((g) => devs.some((d) => d.group === g));
  const devKeys = new Set(devs.flatMap((d) => [d.on?.key, d.off?.key]).filter(Boolean) as string[]);
  const otherButtons = (bundle.plcButtons as unknown as ITag[] | undefined ?? [])
    .filter((t) => t.group !== "sequence" && !devKeys.has(t.key) && !["sys.buzzer_stop_btn"].includes(t.key) && !/\.mode_[pvi]_btn$/.test(t.key));
  const otherGroups = [...new Set(otherButtons.map((t) => t.group))];
  const setpoints = (bundle.plcTags ?? []).filter((t) => t.kind === "setpoint" && t.type === "word");
  const configs = (bundle.plcTags ?? []).filter((t) => t.kind === "config");
  const buzz = tags.get("sys.buzzer_stop_btn");
  return (
    <div className="space-y-3">
      <Card title="정지" tight>
        <div className="flex flex-wrap items-center gap-2" data-inline-stop="">
          {abortTargets(bundle).map((tg) => (
            <Btn key={tg} kind="dangerSolid" lock={lock("ABORT", `ABORT:${tg}`)}
              onClick={() => onAsk({ kind: "ABORT", label: ABORT_LABEL[tg] ?? tg, args: { target: tg }, key: `ABORT:${tg}`, stop: true,
                note: "래더 ABORT 시퀀스를 시작합니다(예전 화면 ABORT 버튼과 같음)." })}>{ABORT_LABEL[tg] ?? tg}</Btn>
          ))}
          <Btn kind="danger" lock={lock("BUZZER_STOP")} title={buzz && !buzz.confirmed ? pendingNote(buzz) : undefined}
            onClick={() => onAsk({ kind: "BUZZER_STOP", label: "버저 정지", args: {}, stop: true, note: "버저를 멈춥니다." })}>
            버저 정지{buzz && !buzz.confirmed && <span>?</span>}
          </Btn>
          {buzz && <Pending tags={buzz.confirmed ? [] : [buzz]} />}
        </div>
      </Card>
      <Card title="시퀀스" tight>
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2 xl:grid-cols-3">
          {seqs.map((s) => {
            const act = snap?.[s.activeKey];
            const step = snap?.[s.stepKey];
            const key = `SEQ:${s.seq}`;
            return (
              <div key={s.seq} className={`flex min-h-[40px] flex-wrap items-center gap-2 border-b border-[#EEF0F3] py-1 ${FS.body}`} data-inline-seq={s.seq}>
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  <StateBox on={typeof act === "boolean" ? act : null} label={s.label} />
                  {act === true && typeof step === "number" && <span className={`${FS.small} text-[#5B6470]`}>단계 {step}</span>}
                  <span className={`${FS.small} text-[#8A929D]`}>{zoneLabel(bundle, s.zone)}</span>
                  {snap?.[`${s.seq}.interlock`] === false && act !== true && (
                    <Chip tone="warn" title="래더 인터록 조건이 맞지 않음 — 눌러도 PLC 가 받아들이지 않을 수 있음(판단은 래더)">인터록 꺼짐</Chip>
                  )}
                </span>
                <Btn size="sm" kind="primary" lock={lock("SEQ", key)} onClick={() => onAsk({ kind: "SEQ", label: s.label, detail: "→ ON", args: { seq: s.seq, on: true }, key, note: bundle.plcHazardText })}>ON</Btn>
                <Btn size="sm" kind="danger" lock={lock("SEQ", key)} onClick={() => onAsk({ kind: "SEQ", label: s.label, detail: "→ OFF", args: { seq: s.seq, on: false }, key, stop: true })}>OFF</Btn>
              </div>
            );
          })}
        </div>
      </Card>
      <Card title="장치" tight>
        <div className="mb-2 flex flex-wrap gap-1" role="tablist">
          {groups.map((g) => (
            <button key={g} role="tab" aria-selected={group === g} onClick={() => setGroup(g)}
              className={`h-8 rounded-[8px] px-2.5 ${FS.small} font-semibold ${group === g ? "bg-[#E8EEFC] text-[#1D4ED8]" : "text-[#5B6470] hover:bg-[#F5F6F8]"}`}>{groupLabel(g)}</button>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-x-4 md:grid-cols-2">
          {devs.filter((d) => d.group === group).map((d) => (
            <div key={d.base} className="flex flex-wrap items-center gap-2 border-b border-[#EEF0F3] py-1">
              <div className="min-w-0 flex-1"><DeviceLine d={d} snap={snap} /></div>
              {btn(d.on, "ON")}{btn(d.off, "OFF", false)}
            </div>
          ))}
        </div>
      </Card>
      <Card title="그 밖의 버튼" tight>
        <div className="space-y-2">
          {otherGroups.map((g) => (
            <div key={g} className="flex flex-wrap items-center gap-2">
              <span className={`w-28 shrink-0 ${FS.small} font-semibold text-[#5B6470]`}>{groupLabel(g)}</span>
              {otherButtons.filter((t) => t.group === g).map((t) => btn(t))}
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <span className={`w-28 shrink-0 ${FS.small} font-semibold text-[#5B6470]`}>DC 입력 모드</span>
            {(["power", "voltage", "current"] as const).map((m) => {
              const t = tags.get(`pc.dc.mode_${m[0]}_btn`);
              return (
                <Btn key={m} size="sm" lock={lock("DC_MODE", "DC_MODE")} title={t && !t.confirmed ? pendingNote(t) : undefined}
                  onClick={() => onAsk({ kind: "DC_MODE", label: "Pulse DC 입력 모드", detail: `→ ${m.toUpperCase()}`, args: { mode: m }, key: "DC_MODE" })}>
                  {m.toUpperCase()}{t && !t.confirmed && <span className="text-[#B54708]">?</span>}
                </Btn>
              );
            })}
          </div>
        </div>
      </Card>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <Card title="설정값" tight>
          {setpoints.map((t) => <SetpointRow key={t.key} t={t} snap={snap} lock={lock} onAsk={onAsk} />)}
          <p className={`mt-1 ${FS.small} text-[#8A929D]`}>범위는 장비가 확인합니다(범위 밖이면 거부와 사유).</p>
        </Card>
        <Card title={groupLabel("config")} tight>
          {configs.map((t) => <SetpointRow key={t.key} t={t} snap={snap} lock={lock} onAsk={onAsk} />)}
        </Card>
      </div>
    </div>
  );
}
