// 챔버K v2 명령 권한 — 판정은 DB 조회와 나눈 순수 함수(W-3 화면도 이것을 쓴다).
// 웹 설정 묶음 commands 의 role: "operator" → 관리자(admin·ceo) 또는 그 장비 담당자, "admin" → 관리자만, 그 밖 → 아무도.
// 담당자는 기준 장비 ID(-SIM 을 뗀 것)로 둔다 — CHK2 담당자는 CHK2·CHK2-SIM 모두.
// 이 파일은 타입만 가져온다(DB 는 부르는 쪽이 넘긴다) — node 로 바로 시험할 수 있게.
import type { PrismaClient } from "@/app/generated/prisma/client";

export type Actor = { role?: string | null; employeeId?: number | null };

/** 기준 장비 ID — "CHK2-SIM" → "CHK2" */
export function baseEquipment(equipment: string): string {
  return equipment.endsWith("-SIM") ? equipment.slice(0, -4) : equipment;
}

export function isAdminRole(role?: string | null): boolean {
  return role === "admin" || role === "ceo";
}

/** 이 사람이 이 장비 담당자인가 — operators 는 그 사람의 담당 기준 장비 ID 목록 */
export function isOperatorOf(actor: Actor, equipment: string, operators: readonly string[]): boolean {
  return actor.employeeId != null && operators.includes(baseEquipment(equipment));
}

/** 명령 권한 — cmdRole 은 묶음 commands[].role */
export function canRunCommand(actor: Actor, equipment: string, cmdRole: unknown, operators: readonly string[]): boolean {
  if (cmdRole === "admin") return isAdminRole(actor.role);
  if (cmdRole === "operator") return isAdminRole(actor.role) || isOperatorOf(actor, equipment, operators);
  return false;
}

/** 설정 적용·되돌리기 — 명령 목록(kinds)에 넣지 않고 설정 화면이 따로 다룬다 */
export const CONFIG_KINDS: readonly string[] = ["CONFIG_APPLY", "CONFIG_ROLLBACK"];

/** 이 사람이 웹에서 낼 수 있는 명령 kind 목록(순수 함수 — 서버 permsOf 와 화면 검사 스크립트가 같이 쓴다).
 *  묶음 commands 중 sources 에 web 이 있고 role 이 맞는 것, 설정 적용·되돌리기 제외. operators 는 그 사람의 담당 기준 장비 ID 목록 */
export function commandKindsFor(actor: Actor, equipment: string, bundle: unknown, operators: readonly string[]): string[] {
  const list = (bundle as { commands?: unknown } | null)?.commands;
  if (!Array.isArray(list)) return [];
  return list
    .filter((c): c is { kind: string; role?: unknown; sources?: unknown } => !!c && typeof c === "object" && typeof (c as { kind?: unknown }).kind === "string")
    .filter((c) => !CONFIG_KINDS.includes(c.kind) && Array.isArray(c.sources) && c.sources.includes("web"))
    .filter((c) => canRunCommand(actor, equipment, c.role, operators))
    .map((c) => c.kind);
}

/** 레시피 저장·고치기·지우기 — 관리자 또는 그 장비 담당자(보기는 누구나) */
export function canEditRecipes(actor: Actor, equipment: string, operators: readonly string[]): boolean {
  return isAdminRole(actor.role) || isOperatorOf(actor, equipment, operators);
}

/** 그 사람의 담당 기준 장비 ID 목록(DB) */
export async function operatorEquipments(db: Pick<PrismaClient, "ops2Operator">, employeeId?: number | null): Promise<string[]> {
  if (employeeId == null) return [];
  const rows = await db.ops2Operator.findMany({ where: { employeeId }, select: { equipment: true } });
  return rows.map((r) => r.equipment);
}
