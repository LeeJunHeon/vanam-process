import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth-helpers";
import { listView } from "@/lib/ops2/ch12/logfiles/store";
import { dbNoteStore } from "@/lib/ops2/ch12/logfiles/noteDb";
import type { Src, View } from "@/lib/ops2/ch12/logfiles/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VIEWS: readonly View[] = ["all", "success", "files"];
const SRCS: readonly Src[] = ["ch1", "ch2", "pc"];

// GET /api/ops2/ch12-logs?view=all|success|files&src=ch1|ch2|pc&from=YYYY-MM-DD&to=YYYY-MM-DD&result=SUCCESS|FAIL|STOP&q=…&page=1&size=50
// 장비 프로그램(v1)이 NAS 에 남긴 CH1&2 공정 로그(읽기 전용). 로그인만 확인 — 장비 등록·연결과 무관.
//   all     전체 요약 Ch{n}_log.csv(CH1·CH2)        success 성공 요약 CH{n}.xlsx Main Process(CH1·CH2)·Plasma Cleaning(pc — 두 파일 합침)
//   files   상세 파일(CH1·CH2·pc — 점 이름 파일은 구간마다 한 줄)
// 줄마다 핵심 열(core)·모든 열(values — columns 순서 = 파일 순서)·찾은 상세 파일(file, 없으면 null). 최신순, 쪽 넘김(size 200 까지).
// sources: 읽은 원본의 상태(ok·missing 폴더 없음·denied 권한 없음·broken 읽는 중 깨짐(직전 정상 값이면 stale)·io)·수정 시각.
export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.ok) return auth.response;
  const q = req.nextUrl.searchParams;
  const view = (q.get("view") ?? "all") as View, src = (q.get("src") ?? "ch1") as Src;
  if (!VIEWS.includes(view)) return NextResponse.json({ error: "bad_query", detail: `view 는 ${VIEWS.join("·")}` }, { status: 400 });
  if (!SRCS.includes(src)) return NextResponse.json({ error: "bad_query", detail: `src 는 ${SRCS.join("·")}` }, { status: 400 });
  const page = Number(q.get("page") ?? 1), size = Number(q.get("size") ?? 50);
  const r = await listView(view, src, { from: q.get("from"), to: q.get("to"), result: q.get("result"), q: q.get("q") },
    Number.isFinite(page) ? page : 1, Number.isFinite(size) ? size : 50, dbNoteStore);
  if ("error" in r) return NextResponse.json({ error: "bad_query", detail: r.error }, { status: 400 });
  return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
}
