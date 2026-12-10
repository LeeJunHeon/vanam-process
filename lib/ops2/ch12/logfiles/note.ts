// 챔버12 로그 파일 비고 — 읽기·쓰기 규칙(DB 와 무관 — 저장소는 NoteStore 로 받는다. 웹 DB 구현은 noteDb.ts, 검사는 메모리 구현).
// 키·후보·주인은 core.noteGroups·noteOwner·pickNote(후보 = [줄 키, 파일 키], 줄 키 비고는 범위로도 주인을 찾는다).
// 그 공정에 걸린 비고 = 후보 키와 정확히 같은 것 + 범위로 찾은 줄 키 비고(주인이 이 공정인 것만). 보이는 비고 = pickNote.
// 쓰기 = 첫 후보에 저장하고 그 공정에 걸린 나머지 비고는 같은 트랜잭션에서 지운다(주인이 다른 공정·주인 없는 비고는 건드리지 않는다).
// 화면이 읽은 비고(prev — 키·고친 시각, 없으면 null)가 지금 그 공정에 보이는 비고와 다르면 덮어쓰지 않는다(stale — 최신 비고를 돌려준다).
// 빈 글(공백만)은 지우기. 2,000자까지(줄바꿈 허용, 줄 끝 CRLF 는 LF 로).
import { pickNote } from "./core";

export type Note = { key: string; text: string; createdBy: string; createdAt: string; updatedBy: string; updatedAt: string };
export type NoteTx = {
  find(keys: readonly string[]): Promise<Note[]>;
  /** 키가 이 머리 글로 시작하는 비고(범위로 찾을 줄 키 비고를 모을 때) */
  byPrefix(prefixes: readonly string[]): Promise<Note[]>;
  put(n: Note): Promise<void>;
  remove(keys: readonly string[]): Promise<void>;
};
export type NoteStore = {
  /** 키가 이 머리 글로 시작하는 비고 모두(목록 한 번에 한 번) */
  byPrefix(prefixes: readonly string[]): Promise<Note[]>;
  find(keys: readonly string[]): Promise<Note[]>;
  /** 트랜잭션(비고 쓰기끼리는 차례로) */
  write<T>(fn: (tx: NoteTx) => Promise<T>): Promise<T>;
};
/** 비고를 쓸 수 없는 까닭(표 없음·DB 연결 안 됨) — 로그는 그대로 보이고 비고만 '사용할 수 없음' */
export class NoteUnavailable extends Error {}

export const NOTE_MAX = 2000;
export const noteLen = (s: string) => [...s].length;
export const normText = (s: string) => s.replace(/\r\n?/g, "\n");

/** 비고를 붙일 공정 — 후보(첫 후보에 저장), 범위로 찾을 줄 키 비고의 머리 글, 주인 확인(core.noteOwner 가 이 공정인가) */
export type NoteTarget = { cands: readonly string[]; prefixes: readonly string[]; owns: (key: string) => boolean };

/** 그 공정에 걸린 비고 모두(정확히 같은 키 + 범위로 찾은 것, 주인이 이 공정인 것만) */
export async function ownedNotes(src: Pick<NoteTx, "find" | "byPrefix">, t: NoteTarget): Promise<Note[]> {
  const [a, b] = await Promise.all([src.find(t.cands), t.prefixes.length ? src.byPrefix(t.prefixes) : Promise.resolve([] as Note[])]);
  const seen = new Map<string, Note>();
  for (const n of [...a, ...b]) if (!seen.has(n.key) && t.owns(n.key)) seen.set(n.key, n);
  return [...seen.values()];
}

export type Prev = { key: string; updatedAt: string } | null;
export type SaveResult =
  | { ok: true; key: string; note: Note | null }
  | { ok: false; status: number; error: string; detail: string; note?: Note | null; key?: string };

export function checkText(text: unknown): string | null {
  if (typeof text !== "string") return "text 는 글";
  if (noteLen(normText(text)) > NOTE_MAX) return `비고는 ${NOTE_MAX.toLocaleString("en-US")}자까지`;
  return null;
}

/** 쓰기 — target 은 서버가 목록과 같은 규칙으로 구한 공정(첫 후보에 저장) */
export async function saveNote(store: NoteStore, target: NoteTarget, text: string, prev: Prev, who: string, now = new Date()): Promise<SaveResult> {
  const bad = checkText(text);
  if (bad) return { ok: false, status: 400, error: "bad_text", detail: bad };
  const cands = target.cands;
  if (!cands.length) return { ok: false, status: 400, error: "bad_key", detail: "이 줄은 비고를 붙일 공정을 찾을 수 없음" };
  const body = normText(text);
  return store.write(async (tx) => {
    const found = await ownedNotes(tx, target);
    const cur = pickNote(cands, found);
    const same = prev === null ? cur === null : !!cur && cur.key === prev.key && cur.updatedAt === prev.updatedAt;
    if (!same) return { ok: false as const, status: 409, error: "stale", detail: "다른 사람이 먼저 고쳤습니다", note: cur, key: cands[0] };
    if (!body.trim()) {
      if (found.length) await tx.remove(found.map((n) => n.key));
      return { ok: true as const, key: cands[0], note: null };
    }
    // 고친 시각은 늘 앞 값보다 뒤(같은 ms 에 두 번 고쳐도 먼저 고친 것을 알아보게)
    const at = new Date(Math.max(now.getTime(), cur ? Date.parse(cur.updatedAt) + 1 : 0)).toISOString();
    const note: Note = { key: cands[0], text: body, createdBy: cur?.createdBy ?? who, createdAt: cur?.createdAt ?? at, updatedBy: who, updatedAt: at };
    const others = found.map((n) => n.key).filter((k) => k !== cands[0]);
    if (others.length) await tx.remove(others);
    await tx.put(note);
    return { ok: true as const, key: cands[0], note };
  });
}

/** 시험용 메모리 저장소(검사·로컬 확인) — 쓰기는 차례로 */
export function memoryNoteStore(init: Note[] = []): NoteStore & { all(): Note[] } {
  const m = new Map(init.map((n) => [n.key, { ...n }]));
  let chain: Promise<unknown> = Promise.resolve();
  const find = async (keys: readonly string[]) => keys.map((k) => m.get(k)).filter((n): n is Note => !!n).map((n) => ({ ...n }));
  return {
    all: () => [...m.values()].map((n) => ({ ...n })),
    byPrefix: async (ps) => [...m.values()].filter((n) => ps.some((p) => n.key.startsWith(p))).map((n) => ({ ...n })),
    find,
    write<T>(fn: (tx: NoteTx) => Promise<T>): Promise<T> {
      const run = chain.then(() => {
        const draft = new Map(m);                                         // 실패하면 그대로(트랜잭션처럼)
        const tx: NoteTx = {
          find: async (keys) => keys.map((k) => draft.get(k)).filter((n): n is Note => !!n).map((n) => ({ ...n })),
          byPrefix: async (ps) => [...draft.values()].filter((n) => ps.some((p) => n.key.startsWith(p))).map((n) => ({ ...n })),
          put: async (n) => { draft.set(n.key, { ...n }); },
          remove: async (keys) => { for (const k of keys) draft.delete(k); },
        };
        return fn(tx).then((v) => { m.clear(); for (const [k, n] of draft) m.set(k, n); return v; });
      });
      chain = run.catch(() => undefined);
      return run;
    },
  };
}
