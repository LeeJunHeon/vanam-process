import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth-helpers";
import { allStatus, rootDir } from "@/lib/ops2/ch12/logfiles/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/ops2/ch12-logs/status — 원본 7곳(상세 폴더 3·전체 요약 CSV 2·성공 요약 엑셀 2)의 상태·수정 시각. 로그인만 확인
export async function GET() {
  const auth = await requireSession();
  if (!auth.ok) return auth.response;
  return NextResponse.json({ root: rootDir(), sources: await allStatus() }, { headers: { "Cache-Control": "no-store" } });
}
