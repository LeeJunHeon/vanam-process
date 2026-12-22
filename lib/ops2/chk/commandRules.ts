// 챔버K 명령 규칙(W-30 보완 31) — 순수(DB 없음). 서버(명령 만들기·보내기)와 화면이 같이 쓴다. 챔버12 에는 쓰지 않는다.
//   원칙: 마지막에 누른 것이 정지면, 연결이 끊겼다 돌아와도 정지가 닿고 그보다 먼저 누른 시작은 가지 않는다.

/** 시작 명령(장비 commands.START_KINDS 와 같은 다섯) — 유효 시간이 짧고, 뒤에 누른 정지가 있으면 보내지 않는다 */
export const START_KINDS: readonly string[] = ["PROCESS_START", "RECIPE_START", "MANUAL_BLOCK", "HEATER_ON", "HEATER_RECIPE_RUN"];
/** 시작 명령의 유효 시간 — 이만큼 지나 도착한 시작은 실행하지 않는다(나머지는 COMMAND_TTL_MS 30 s) */
export const START_TTL_MS = 10_000;

/** 장비가 끊겨 있어도, 장비 묶음이 아직 없어도 받는 정지. 유효 시간(30 s) 안에 돌아온 장비에 보낸다(다시 켠 프로그램에도) */
export const HELD_STOP_KINDS: readonly string[] = ["PROCESS_STOP", "ALL_STOP"];
/** 위 정지의 명령 정의 — 묶음이 없을 때 쓴다(묶음의 두 명령과 같은 권한, 인자 없음) */
export const heldStopDef = (kind: string) =>
  HELD_STOP_KINDS.includes(kind) ? { kind, role: "operator", sources: ["web"], args: [] } : null;

/** 화면 글 — 장비가 끊긴 때 누른 정지 */
export const HELD_STOP_TEXT = "장비 끊김 · 30초 안에 돌아오면 실행";

/** 누른 정지의 결과를 묻는 시간 — 유효 시간 30 s 가 지나 만료가 적힐 때까지 */
export const FOLLOW_STOP_MS = 35_000;
const FOLLOW_GAP_MS = 1_000;

/** 챔버K 의 정지(HELD_STOP_KINDS)는 끝 결과가 나올 때까지 묻는다. first = 보낸 답, again = 같은 id 로 다시 묻기(웹은 새로 만들지 않고 그 명령의
 *  지금 상태를 답한다), onWait = 첫 답이 '아직'일 때 한 번. 묻는 중에 웹에 닿지 않는 것은 넘긴다(명령은 이미 웹에 있다).
 *  돌려주는 값 = 끝 결과(accepted·rejected·expired). 시간 안에 듣지 못했으면 마지막으로 들은 상태 */
export async function followStop<T extends { ok: boolean; status: number; body: { status?: string } }>(
  first: T, again: () => Promise<T>, onWait: (r: T) => void,
): Promise<T> {
  const waiting = (r: T) => r.ok && (r.body.status === "pending" || r.body.status === "sent");
  if (!waiting(first)) return first;
  onWait(first);
  let last = first;
  const until = Date.now() + FOLLOW_STOP_MS;
  while (Date.now() < until) {
    const t0 = Date.now();
    const r = await again();
    if (r.ok) {
      if (!waiting(r)) return r;
      last = r;
    } else if (r.status >= 400 && r.status < 500) return last;      // 로그인 끊김 등 — 더 물어도 같다
    const rest = FOLLOW_GAP_MS - (Date.now() - t0);
    if (rest > 0) await new Promise((ok) => setTimeout(ok, rest));
  }
  return last;
}
