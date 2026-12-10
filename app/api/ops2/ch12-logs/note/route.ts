import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/auth-helpers";
import { readNote, writeNote } from "@/lib/ops2/ch12/logfiles/store";
import { dbNoteStore } from "@/lib/ops2/ch12/logfiles/noteDb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 챔버12 로그 파일 비고 — 공정 하나에 비고 하나. key 는 그 공정을 가리키는 키 하나(목록 줄의 noteKey, 또는 파일 키 'f:{상세 파일 id}').
// 후보 키는 서버가 목록과 같은 규칙으로 구한다(lib/ops2/ch12/logfiles — core.noteGroups·note.ts). 로그인한 사람 누구나 쓰고 고친다.

// GET /api/ops2/ch12-logs/note?key= — { key(그 공정의 첫 후보), note | null, noteState }
export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.ok) return auth.response;
  const r = await readNote(req.nextUrl.searchParams.get("key"), dbNoteStore);
  if ("error" in r) return NextResponse.json({ error: r.error, detail: r.detail }, { status: r.status });
  return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
}

// PUT /api/ops2/ch12-logs/note — 본문 { key, text, prev: { key, updatedAt } | null }(prev = 화면이 읽은 비고).
// 빈 글(공백만)은 지우기, 2,000자까지. prev 가 지금과 다르면 409 stale + 최신 비고(덮어쓰지 않는다). 표가 없거나 DB 가 안 되면 503
export async function PUT(req: NextRequest) {
  const auth = await requireSession();
  if (!auth.ok) return auth.response;
  const body = await req.json().catch(() => null);
  const u = auth.session.user;
  const who = (u?.name ?? "").trim() || (u?.email ?? "").trim() || "unknown";
  const r = await writeNote(body, who, dbNoteStore);
  if (!r.ok) return NextResponse.json({ error: r.error, detail: r.detail, ...(r.error === "stale" ? { key: r.key, note: r.note ?? null } : {}) }, { status: r.status });
  return NextResponse.json({ key: r.key, note: r.note });
}
