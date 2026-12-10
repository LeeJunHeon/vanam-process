// 챔버12 로그 파일 비고 — 웹 DB(process.ops2_ch12_note) 저장소. 규칙은 note.ts, 표는 prisma/sql/ops2-ch12-note.sql.
// 표가 아직 없거나(운영 DB 에 SQL 을 실행하기 전) DB 가 안 되면 NoteUnavailable — 로그 목록·상세·내려받기는 그대로, 비고만 '사용할 수 없음'.
// 쓰기는 트랜잭션 + 표 단위 advisory lock(비고 쓰기끼리 차례로 — 후보 키가 둘 이상이고 범위로 찾은 비고도 지우므로 줄 잠금만으로는 겹칠 수 있다).
// 범위로 찾을 비고는 머리 글(LIKE '…%')로 모은 뒤 주인을 코드에서 가린다(정렬 규칙에 기대는 키 크기 비교를 쓰지 않는다).
import { ops2Db } from "@/lib/ops2/db";
import { NoteUnavailable, type Note, type NoteStore, type NoteTx } from "./note";

type Row = { key: string; text: string; createdBy: string; createdAt: Date; updatedBy: string; updatedAt: Date };
const out = (r: Row): Note => ({
  key: r.key, text: r.text, createdBy: r.createdBy, createdAt: r.createdAt.toISOString(), updatedBy: r.updatedBy, updatedAt: r.updatedAt.toISOString(),
});

function unavailable(e: unknown): NoteUnavailable {
  const x = e as { code?: string; message?: string; meta?: { code?: string } } | null;
  const code = x?.code ?? "", msg = String(x?.message ?? "");
  if (code === "P2021" || x?.meta?.code === "42P01" || /ops2_ch12_note.*does not exist|relation .* does not exist/i.test(msg)) {
    return new NoteUnavailable("비고 표가 아직 없음(운영 DB 에 prisma/sql/ops2-ch12-note.sql 을 실행해야 함)");
  }
  console.error("[ops2/ch12-logs/note]", code, msg.slice(0, 300));
  return new NoteUnavailable("DB 에 연결할 수 없음");
}
async function guard<T>(p: () => Promise<T>): Promise<T> {
  try { return await p(); } catch (e) { throw e instanceof NoteUnavailable ? e : unavailable(e); }
}

export const dbNoteStore: NoteStore = {
  byPrefix: (prefixes) => guard(async () =>
    (await ops2Db.ops2Ch12Note.findMany({ where: { OR: prefixes.map((p) => ({ key: { startsWith: p } })) } })).map(out)),
  find: (keys) => guard(async () => (await ops2Db.ops2Ch12Note.findMany({ where: { key: { in: [...keys] } } })).map(out)),
  write: (fn) => guard(() => ops2Db.$transaction(async (db) => {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('process.ops2_ch12_note'))`;
    const tx: NoteTx = {
      find: async (keys) => (await db.ops2Ch12Note.findMany({ where: { key: { in: [...keys] } } })).map(out),
      byPrefix: async (prefixes) => (await db.ops2Ch12Note.findMany({ where: { OR: prefixes.map((p) => ({ key: { startsWith: p } })) } })).map(out),
      remove: async (keys) => { await db.ops2Ch12Note.deleteMany({ where: { key: { in: [...keys] } } }); },
      put: async (n) => {
        const data = { text: n.text, createdBy: n.createdBy, createdAt: new Date(n.createdAt), updatedBy: n.updatedBy, updatedAt: new Date(n.updatedAt) };
        await db.ops2Ch12Note.upsert({ where: { key: n.key }, create: { key: n.key, ...data }, update: data });
      },
    };
    return fn(tx);
  })),
};
