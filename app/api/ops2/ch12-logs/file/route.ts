import { Readable } from "node:stream";
import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth-helpers";
import { openRaw, readDetail } from "@/lib/ops2/ch12/logfiles/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ERR: Record<string, string> = {
  bad_id: "파일 이름 규칙에 맞지 않음", not_found: "파일 없음", missing: "폴더·파일 없음", denied: "권한 없음", io: "읽기 실패", broken: "읽기 실패",
};

// GET /api/ops2/ch12-logs/file?id=ch1/CH1_x_20261102_090001_234.txt[#구간]            → 내용(2 MB 까지 통째, 넘으면 끝 2 MB + omitted)·앞뒤 파일
// GET /api/ops2/ch12-logs/file?id=…&download=1                                         → 원본 파일 그대로(점 이름 구간도 원본 파일 전체)
// 로그인만 확인. id 는 상세 폴더 3곳의 파일 이름 규칙만 받고, 그 폴더 목록에 실제로 있는 이름만 연다(경로 탈출 차단).
export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.ok) return auth.response;
  const q = req.nextUrl.searchParams;
  const id = q.get("id") ?? "";
  if (q.get("download") === "1") {
    const r = await openRaw(id);
    if ("error" in r) return NextResponse.json({ error: r.error, detail: ERR[r.error] ?? r.error }, { status: r.status });
    const ascii = r.file.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "_");
    return new Response(Readable.toWeb(r.stream as Readable) as ReadableStream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Length": String(r.size),
        "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(r.file)}`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  const r = await readDetail(id);
  if ("error" in r) return NextResponse.json({ error: r.error, detail: ERR[r.error] ?? r.error }, { status: r.status });
  return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
}
