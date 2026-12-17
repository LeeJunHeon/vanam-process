// 조회 기간(from·to, YYYY-MM-DD) 검증

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 400;

// YYYY-MM-DD 를 UTC 자정 Date 로(planned_start 는 date 타입). 없는 날짜(2월 30일 등)는 null.
function parseDay(v: string): Date | null {
  if (!DATE_RE.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : d;
}

// from/to 검증. 둘 다 없으면 기간 조건 없음(기존 동작).
export function parseRange(
  from: string | null,
  to: string | null,
): { where: { gte: Date; lte: Date } | null } | { error: string } {
  if (!from && !to) return { where: null };
  if (!from || !to) return { error: "from 과 to 는 함께 주세요." };
  const f = parseDay(from);
  const t = parseDay(to);
  if (!f || !t) return { error: "날짜는 YYYY-MM-DD 형식이어야 합니다." };
  if (f > t) return { error: "from 이 to 보다 늦습니다." };
  if ((t.getTime() - f.getTime()) / 86400000 + 1 > MAX_RANGE_DAYS) {
    return { error: `기간은 최대 ${MAX_RANGE_DAYS}일입니다.` };
  }
  return { where: { gte: f, lte: t } };
}
