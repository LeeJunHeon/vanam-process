// 챔버K v2 구글챗 — 이상·안내 글 만들기(순수: DB·환경 변수를 쓰지 않는다 — chat.ts 가 가져다 쓰고, node 로 바로 확인할 수 있다).
import { stripCodes } from "./chk/plain";
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" && v ? v : null);

/** 공정을 멈추지 않는 안내 사건 중 챗으로도 알리는 것(경고 1장, 공정당 한 번) — 묶음 15: tc2 모드 TC1 편차 안내(v1 은 챗 카드 1장) */
export const NOTICE_CODES: ReadonlySet<string> = new Set(["HEATER_TC2_TC1_DEVIATION"]);
/** 경고(warn) 수준이지만 이상 글로 알리는 사건(공정은 계속) — 묶음 27~28: 파워 OFF 확인 안 됨(DC·RF Pulse), 노트북 기록 저장 실패 */
export const WARN_ALERT_CODES: ReadonlySet<string> = new Set(["DC_OFF_UNCONFIRMED", "RFP_OFF_UNCONFIRMED", "RECORDER_FAILED"]);
/** 위 이상이 풀렸음을 알리는 사건(✅ 복구 글) — 묶음 28: 노트북 기록 다시 저장 */
export const RECOVERY_CODES: ReadonlySet<string> = new Set(["RECORDER_RECOVERED"]);
/** 이상 ↔ 복구 짝 — 하나를 알린 뒤에 온 다른 하나는 반복이 아니다(W-30 보완 34: 실패 → 복구 → 다시 실패) */
export const PAIR_CODES: Readonly<Record<string, string>> = { RECORDER_FAILED: "RECORDER_RECOVERED", RECORDER_RECOVERED: "RECORDER_FAILED" };

/** 이상·안내 글 한 줄 — error ❌ / 그 밖 ⚠️. NOTICE_CODES 는 "이상" 대신 "안내"(공정은 계속) */
export function alertText(base: string, d: Obj, label: string, runName: string | null): string {
  const code = str(d.code) ?? "?";
  const rule = str(d.ruleId);
  const msg = String(d.message ?? "").replace(/\s+/g, " ").trim();
  const recovered = RECOVERY_CODES.has(code) && d.level !== "error";
  const icon = d.level === "error" ? "❌" : recovered ? "✅" : "⚠️";
  const word = recovered ? "복구" : NOTICE_CODES.has(code) && d.level !== "error" ? "안내" : "이상";
  // W-16: 코드는 글에 넣지 않는다(label 은 부르는 쪽이 묶음 이름·일반 이름으로), 글 속 코드·영문 local 도 지운다
  const name = label && label !== code ? label : "장비 기록";
  const m = stripCodes(msg);
  return `${icon} ${base} ${word}: ${name}${rule ? ` · ${rule}` : ""}`
    + `${m && m !== name ? ` | ${m.slice(0, 300)}` : ""}${runName ? ` | 공정 ${runName}` : ""}`;
}

/** 이상 글이 되는 사건 — error 수준, safety 알람 발생(fired, warn 이상), 안내 사건(NOTICE_CODES), 경고 이상·복구 사건(WARN_ALERT_CODES·RECOVERY_CODES).
    PLC 링크 사건은 따로(plc_link). 묶음 29(W-30): 공정 출력 끄기(AUTO_OUTPUT_OFF)는 error 라 그대로 이상 글, PLC 명령 없는 변화
    (PLC_UNCOMMANDED_CHANGE, warn)는 알림 상자·기록에만 — 여기 넣지 않는다(사용자 결정) */
export function isAlertEvent(d: Obj): boolean {
  const code = str(d.code);
  if (code === "PLC_DISCONNECTED" || code === "PLC_RECONNECTED") return true;
  if (code && (NOTICE_CODES.has(code) || WARN_ALERT_CODES.has(code) || RECOVERY_CODES.has(code))) return true;
  const c = isObj(d.context) ? d.context : {};
  if (d.level === "error") return true;
  return c.source === "safety" && c.kind === "fired" && d.level === "warn";
}
