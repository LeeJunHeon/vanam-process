"use client";

// 챔버12 기록 탭 > 로그 파일(웹만 — 노트북 화면에는 없음). 장비 프로그램이 NAS 에 남긴 공정 로그 3종을 읽기만 한다
// (서버 lib/ops2/ch12/logfiles — /api/ops2/ch12-logs·/file·/status, 로그인만 확인. 장비 등록·연결과 무관해 연결 대기·미등록 장비에서도 보인다).
// 보기: 전체 요약(Ch{n}_log.csv — CH1·CH2) · 성공 요약(Process_log 엑셀 — CH1·CH2·Plasma Cleaning) · 상세 파일(CH1·CH2·Plasma Cleaning).
// 표는 핵심 열(시각·공정 이름·결과·시간·압력·가스·타겟·파워·상세 파일), 상세 보기를 켜면 파일의 모든 열을 파일 순서대로(가로 스크롤).
// 줄을 누르면 그 줄의 값 전체와 찾은 상세 파일 내용(파일 이름·앞·뒤 파일·줄 검색·오류·실패·경고 줄 강조(core.lineLevel)·내려받기).
// 원본 파일의 수정 시각과 '상세 로그는 최대 10분 늦게 반영' 안내. 색은 kit 규칙(정상 회색, 이상만 주의·알람 색 + 글자).
// 비고: 공정 하나에 비고 하나(웹 DB — /api/ops2/ch12-logs/note). 세 보기 표의 '비고' 열(한 줄로 줄임), 줄 상세·파일 상세의 비고 칸.
// 같은 공정은 어느 보기에서도 같은 비고(키 규칙은 lib/ops2/ch12/logfiles/core.ts noteGroups). 이름 검색 칸은 비고 글도 찾는다.
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { AlertOctagon, AlertTriangle, ArrowLeft, ChevronLeft, ChevronRight, Code2, Download, FileText, FolderOpen, RefreshCw, Search } from "lucide-react";
import { FS, Btn, Card, Empty, Issue, Tabs } from "../chk/kit";
import { useChk2Mode } from "../chk/mode";
import { assetPath } from "@/lib/assetPath";
import { lineLevel } from "@/lib/ops2/ch12/logfiles/core";

type Src = "ch1" | "ch2" | "pc";
type View = "all" | "success" | "files";
type Column = { name: string; unit?: string; group?: string };
type Core = { time: string; name: string; result: string; dur: string; pressure: string; gas: string; target: string; power: string };
type FileRef = { id: string; file: string; seg: number | null; time: string };
type Note = { key: string; text: string; createdBy: string; createdAt: string; updatedBy: string; updatedAt: string };
type NoteState = { available: boolean; reason: string };
type Row = {
  key: string; t: number; time: string; name: string; result: string; ch: 1 | 2; core: Core; values: string[]; file: FileRef | null;
  noteKey: string | null; note: Note | null;
};
type Status = { key: string; label: string; path: string; state: "ok" | "missing" | "denied" | "broken" | "io"; message: string; mtime: string | null; size: number | null; stale: boolean };
type List = { view: View; src: Src; columns: Column[]; rows: Row[]; total: number; page: number; pages: number; size: number; sources: Status[]; notes: string[]; noteState: NoteState };
type Detail = { id: string; src: Src; file: string; seg: number | null; name: string; time: string; mtime: string; size: number; length: number; omitted: number; text: string; prev: FileRef | null; next: FileRef | null };

const VIEWS: { key: View; label: string; title: string }[] = [
  { key: "all", label: "전체 요약", title: "공정마다 한 줄, 성공·실패·정지 모두(Ch1_log.csv·Ch2_log.csv)" },
  { key: "success", label: "성공 요약", title: "성공한 공정만, 파워마다 한 줄(Process_log 엑셀)" },
  { key: "files", label: "상세 파일", title: "공정마다 남긴 상세 로그 파일(txt·log)" },
];
const SRC_LABEL: Record<Src, string> = { ch1: "CH1", ch2: "CH2", pc: "Plasma Cleaning" };
const RESULT: Record<string, { text: string; cls: string }> = {
  SUCCESS: { text: "성공", cls: "bg-[#EEF0F3] text-[#3A424D]" },
  FAIL: { text: "실패", cls: "bg-[#FEE4E2] text-[#B42318]" },
  STOP: { text: "정지", cls: "bg-[#FFFAEB] text-[#B54708]" },
};
const CORE_HEAD: [keyof Core | "file" | "note", string][] = [["time", "시각"], ["name", "공정 이름"], ["result", "결과"], ["dur", "시간"], ["pressure", "압력"],
  ["gas", "가스"], ["target", "타겟"], ["power", "파워"], ["file", "상세 파일"], ["note", "비고"]];
const API = "/api/ops2/ch12-logs";
const NOTE_MAX = 2000;
const noteLen = (s: string) => [...s].length;
const mb = (n: number) => (n / 1024 / 1024).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1);
const KST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
/** 원본 파일 수정 시각(실제 시각 → 한국 시간 'YYYY-MM-DD HH:MM' — 오래된 파일도 연도까지) */
const kst = (iso: string | null | undefined) => {
  if (!iso || !Number.isFinite(Date.parse(iso))) return "-";
  const p = Object.fromEntries(KST.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour === "24" ? "00" : p.hour}:${p.minute}`;
};

/** 표의 비고 칸 — 한 줄로 줄여 보이고 전체는 줄을 눌러서(줄 상세) */
function NoteCell({ note }: { note: Note | null }) {
  if (!note) return <span className="text-[#8A929D]">-</span>;
  const one = note.text.replace(/\s*\n\s*/g, " ⏎ ");
  return <span className="block max-w-[18rem] truncate text-[#1B1F24]" title={note.text} data-note-cell="">{one}</span>;
}

function ResultBadge({ r }: { r: string }) {
  const x = RESULT[r];
  if (!r) return <span className="text-[#8A929D]">-</span>;
  return <span className={`whitespace-nowrap rounded px-1.5 py-0.5 ${FS.small} font-semibold ${x?.cls ?? "bg-[#EEF0F3] text-[#5B6470]"}`}>{x?.text ?? r}</span>;
}

/** 원본 상태 — 정상은 회색 한 줄(수정 시각), 이상은 주의·알람 줄 */
function Sources({ list }: { list: Status[] }) {
  const { detail } = useChk2Mode();
  const bad = list.filter((s) => s.state !== "ok");
  return (
    <div className="space-y-1.5">
      <p className={`flex flex-wrap gap-x-3 gap-y-0.5 ${FS.small} text-[#5B6470]`}>
        {list.filter((s) => s.state === "ok" || s.stale).map((s) => (
          <span key={s.key} title={detail ? s.path : undefined}>{s.label} <span className="tabular-nums">수정 {kst(s.mtime)}</span></span>
        ))}
      </p>
      {bad.map((s) => (
        <Issue key={s.key} level={s.state === "broken" && s.stale ? "warn" : "alarm"}>
          <b>{s.label}</b> {s.message}{detail && <span className="ml-1 font-mono">{s.path}</span>}
        </Issue>
      ))}
    </div>
  );
}

/** 비고 칸 — 글 상자·저장·취소, 마지막으로 고친 사람과 시각. 화면이 읽은 뒤 다른 사람이 먼저 고쳤으면 덮어쓰지 않고 최신 글을 보이며
 *  쓰던 글은 그대로 둔다(다시 저장하면 최신 글 위에 쓴다). 비우고 저장하면 지운다 */
function NoteBox({ noteKey, initial, state, onSaved }: {
  noteKey: string | null; initial: Note | null; state: NoteState; onSaved: (sent: string, key: string, note: Note | null) => void;
}) {
  const [note, setNote] = useState<Note | null>(initial);
  const [draft, setDraft] = useState(initial?.text ?? "");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err" | "stale"; text: string } | null>(null);
  const len = noteLen(draft), over = len > NOTE_MAX, changed = draft !== (note?.text ?? "");
  const head = <h4 className={`mb-1 ${FS.small} font-bold text-[#1B1F24]`}>비고</h4>;
  if (!state.available) {
    return <section data-note-box="off">{head}<p className={`rounded-[10px] bg-[#F5F6F8] p-2 ${FS.small} text-[#5B6470]`}>비고를 사용할 수 없음({state.reason || "DB 에 연결할 수 없음"}). 로그는 그대로 봅니다.</p></section>;
  }
  if (!noteKey) {
    return <section data-note-box="none">{head}<p className={`rounded-[10px] bg-[#F5F6F8] p-2 ${FS.small} text-[#5B6470]`}>이 줄은 시각이 없어 비고를 붙일 수 없습니다.</p></section>;
  }
  const save = async () => {
    setSaving(true); setMsg(null);
    const r = await fetch(`${API}/note`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, cache: "no-store",
      body: JSON.stringify({ key: noteKey, text: draft, prev: note ? { key: note.key, updatedAt: note.updatedAt } : null }),
    }).catch(() => null);
    setSaving(false);
    const b = r ? await r.json().catch(() => null) : null;
    if (r?.ok && b) {
      setNote(b.note); setDraft(b.note?.text ?? "");
      setMsg({ kind: "ok", text: b.note ? "저장했습니다" : "비고를 지웠습니다" });
      onSaved(noteKey, b.key, b.note);
      return;
    }
    if (r?.status === 409 && b?.error === "stale") {
      setNote(b.note ?? null);                                   // 최신 글을 보이고, 쓰던 글(draft)은 그대로
      if (b.key) onSaved(noteKey, b.key, b.note ?? null);
      return setMsg({ kind: "stale", text: "다른 사람이 먼저 고쳤습니다. 아래 최신 글을 확인하고 다시 저장하세요(다시 저장하면 쓰던 글로 바뀝니다)" });
    }
    setMsg({ kind: "err", text: r ? `저장하지 못했습니다(${b?.detail ?? r.status})` : "웹 서버에 닿지 않습니다" });
  };
  return (
    <section data-note-box={noteKey}>
      {head}
      <div className="space-y-1.5 rounded-[10px] bg-[#F5F6F8] p-2">
        {msg?.kind === "stale" && (
          <div data-note-stale="">
            <Issue level="warn">{msg.text}</Issue>
            <p className={`mt-1 whitespace-pre-wrap break-all rounded-lg border border-[#E3E6EA] bg-white p-2 ${FS.small} text-[#1B1F24]`} data-note-latest="">
              {note ? note.text : "(최신: 다른 사람이 비고를 지웠습니다)"}
            </p>
          </div>
        )}
        <textarea value={draft} onChange={(e) => { setDraft(e.target.value); if (msg?.kind === "ok") setMsg(null); }} rows={3} aria-label="비고"
          placeholder="이 공정에 대한 비고(같은 공정은 세 보기에서 같은 비고). 비우고 저장하면 지웁니다"
          className={`block w-full resize-y rounded-lg border border-[#D9DDE3] bg-white px-2 py-1.5 ${FS.body} text-[#1B1F24] outline-none focus:border-[#1D4ED8]`} />
        <div className={`flex flex-wrap items-center gap-2 ${FS.small} text-[#5B6470]`}>
          <Btn size="sm" kind="primary" disabled={saving || over || (!changed && msg?.kind !== "stale")} onClick={() => void save()}>{saving ? "저장 중…" : "저장"}</Btn>
          <Btn size="sm" disabled={saving || !changed} onClick={() => { setDraft(note?.text ?? ""); setMsg(null); }}>취소</Btn>
          <span className={`tabular-nums ${over ? "font-semibold text-[#B42318]" : ""}`}>{len.toLocaleString("en-US")} / {NOTE_MAX.toLocaleString("en-US")}자</span>
          {note && <span className="tabular-nums" data-note-by="">마지막으로 고친 사람 {note.updatedBy} · {kst(note.updatedAt)}</span>}
          {msg?.kind === "ok" && <span className="font-semibold text-[#1B1F24]" data-note-ok="">{msg.text}</span>}
        </div>
        {msg?.kind === "err" && <p className={`${FS.small} font-semibold text-[#B42318]`} data-note-err="">{msg.text}</p>}
      </div>
    </section>
  );
}

/** 다른 파일로 옮겨 간 파일 상세의 비고 — 그 파일의 공정 비고를 읽어 온다 */
function FileNote({ id, onSaved }: { id: string; onSaved: (sent: string, key: string, note: Note | null) => void }) {
  const [r, setR] = useState<{ key: string; note: Note | null; noteState: NoteState } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(async () => {
      const x = await fetch(`${API}/note?key=${encodeURIComponent(`f:${id}`)}`, { cache: "no-store" }).catch(() => null);
      const b = x ? await x.json().catch(() => null) : null;
      if (x?.ok && b) setR(b); else setErr(x ? `비고를 읽지 못했습니다(${b?.detail ?? x.status})` : "웹 서버에 닿지 않습니다");
    }, 0);
    return () => clearTimeout(t);
  }, [id]);
  if (err) return <p className={`${FS.small} text-[#B42318]`}>{err}</p>;
  if (!r) return <p className={`${FS.small} text-[#8A929D]`}>비고를 읽는 중…</p>;
  return <NoteBox key={r.key} noteKey={r.key} initial={r.note} state={r.noteState} onSaved={onSaved} />;
}

/** 상세 파일 내용 — 파일 이름·앞·뒤 파일·줄 검색·강조·내려받기. withNote 면(줄 상세에서 앞·뒤 파일로 옮겨 갔을 때) 그 파일 공정의 비고 칸 */
function FileView({ id, onGo, withNote, onNoteSaved }: { id: string; onGo: (id: string) => void; withNote: boolean; onNoteSaved: (sent: string, key: string, note: Note | null) => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const load = useCallback(async () => {
    setD(null);
    const r = await fetch(`${API}/file?id=${encodeURIComponent(id)}`, { cache: "no-store" }).catch(() => null);
    if (!r?.ok) {
      const b = r ? await r.json().catch(() => null) : null;
      return setErr(r ? `상세 파일을 읽지 못했습니다(${b?.detail ?? r.status})` : "웹 서버에 닿지 않습니다");
    }
    setErr(null);
    setD(await r.json());
  }, [id]);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);
  const lines = useMemo(() => {
    if (!d) return [];
    const all = d.text.replace(/\n$/, "").split("\n");
    return all.map((text, i) => ({ n: i + 1, text, lv: lineLevel(text) }));
  }, [d]);
  const needle = q.trim().toLowerCase();
  const shown = needle ? lines.filter((l) => l.text.toLowerCase().includes(needle)) : lines;
  const alarms = lines.filter((l) => l.lv === "alarm").length, warns = lines.filter((l) => l.lv === "warn").length;
  if (err) return <p className={`${FS.small} text-[#B42318]`}>{err}</p>;
  if (!d) return <p className={`${FS.small} text-[#8A929D]`}>상세 파일을 읽는 중…</p>;
  return (
    <div className="space-y-2" data-file-view={d.id}>
      <div className="flex flex-wrap items-center gap-2">
        <FileText size={15} className="text-[#5B6470]" />
        <b className={`min-w-0 break-all ${FS.body} text-[#1B1F24]`}>{d.file}{d.seg ? ` · 구간 ${d.seg}` : ""}</b>
        <span className={`${FS.small} tabular-nums text-[#5B6470]`}>시작 {d.time || "-"} · 원본 수정 {kst(d.mtime)} · {mb(d.size)} MB</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Btn size="sm" disabled={!d.prev} onClick={() => d.prev && onGo(d.prev.id)} title={d.prev ? `${d.prev.file} (${d.prev.time})` : "앞 파일 없음"}>
          <ChevronLeft size={14} /> 앞 파일
        </Btn>
        <Btn size="sm" disabled={!d.next} onClick={() => d.next && onGo(d.next.id)} title={d.next ? `${d.next.file} (${d.next.time})` : "뒤 파일 없음"}>
          뒤 파일 <ChevronRight size={14} />
        </Btn>
        <a href={assetPath(`${API}/file?id=${encodeURIComponent(d.id)}&download=1`)} download={d.file}
          className={`inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-[#D9DDE3] bg-white px-2.5 ${FS.small} font-semibold text-[#1B1F24] hover:bg-[#F5F6F8]`}>
          <Download size={13} /> 내려받기
        </a>
        <label className={`flex min-w-[12rem] flex-1 items-center gap-1 rounded-[10px] border border-[#D9DDE3] bg-white px-2 ${FS.small}`}>
          <Search size={13} className="text-[#8A929D]" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="줄 검색" aria-label="줄 검색" className="h-8 min-w-0 flex-1 outline-none" />
        </label>
      </div>
      <p className={`flex flex-wrap gap-x-3 ${FS.small} text-[#5B6470]`}>
        <span>{needle ? `찾은 줄 ${shown.length} / ${lines.length}` : `${lines.length}줄`}</span>
        {alarms > 0 && <span className="font-semibold text-[#B42318]"><AlertOctagon size={12} className="mr-0.5 inline" />오류·실패 {alarms}줄</span>}
        {warns > 0 && <span className="font-semibold text-[#B54708]"><AlertTriangle size={12} className="mr-0.5 inline" />경고 {warns}줄</span>}
      </p>
      {withNote && <FileNote id={d.id} onSaved={onNoteSaved} />}
      {d.omitted > 0 && (
        <Issue level="warn">앞부분 {mb(d.omitted)} MB 는 생략했습니다. 끝 2 MB 만 보입니다. 전체는 내려받기로 봅니다.</Issue>
      )}
      <div className="max-h-[70vh] overflow-auto rounded-[10px] border border-[#E3E6EA] bg-[#FBFBFC]" data-file-lines="">
        <table className="w-full border-collapse font-mono text-[12px] leading-[18px]"><tbody>
          {shown.map((l) => (
            <tr key={l.n} data-line-level={l.lv || undefined}
              className={l.lv === "alarm" ? "bg-[#FEE4E2] text-[#B42318]" : l.lv === "warn" ? "bg-[#FFFAEB] text-[#B54708]" : l.lv === "head" ? "text-[#8A929D]" : "text-[#1B1F24]"}>
              <td className="select-none whitespace-nowrap border-r border-[#E3E6EA] px-2 text-right align-top text-[#8A929D]">{l.n}</td>
              <td className="whitespace-pre-wrap break-all px-2">{l.text}</td>
            </tr>
          ))}
          {!shown.length && <tr><td className="p-3 text-center text-[#8A929D]">{needle ? "찾는 줄이 없습니다" : "빈 파일"}</td></tr>}
        </tbody></table>
      </div>
    </div>
  );
}

/** 요약 줄 하나 — 값 전체 + 찾은 상세 파일 */
function RowDetail({ row, cols, view, noteState, onBack, onNoteSaved }: {
  row: Row; cols: Column[]; view: View; noteState: NoteState; onBack: () => void; onNoteSaved: (sent: string, key: string, note: Note | null) => void;
}) {
  const [fileId, setFileId] = useState<string | null>(row.file?.id ?? null);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={onBack} className={`flex items-center gap-1 rounded-lg px-1.5 py-1 ${FS.small} font-semibold text-[#5B6470] hover:bg-[#EEF0F3]`}>
          <ArrowLeft size={14} /> 목록
        </button>
        <span className={`rounded bg-[#3A424D] px-1.5 py-0.5 ${FS.small} font-semibold text-white`}>CH{row.ch}</span>
        <b className={`${FS.card} text-[#1B1F24]`}>{row.name || "(이름 없음)"}</b>
        <ResultBadge r={row.result} />
        <span className={`${FS.small} tabular-nums text-[#5B6470]`}>{row.time}</span>
      </div>
      <NoteBox key={row.noteKey ?? row.key} noteKey={row.noteKey} initial={row.note} state={noteState} onSaved={onNoteSaved} />
      {view !== "files" && (
        <section>
          <h4 className={`mb-1 ${FS.small} font-bold text-[#1B1F24]`}>이 줄의 값</h4>
          <dl className="grid grid-cols-1 gap-x-4 gap-y-0.5 rounded-[10px] bg-[#F5F6F8] p-2 sm:grid-cols-2 xl:grid-cols-3" data-row-values="">
            {cols.map((c, i) => (
              <div key={`${c.name}-${i}`} className={`flex min-w-0 justify-between gap-2 border-b border-[#E3E6EA] py-0.5 ${FS.small}`}>
                <dt className="shrink-0 text-[#5B6470]" title={c.group}>{c.name}{c.unit ? ` (${c.unit})` : ""}</dt>
                <dd className="min-w-0 break-all text-right font-semibold tabular-nums text-[#1B1F24]">{row.values[i] || "-"}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <section>
        <h4 className={`mb-1 ${FS.small} font-bold text-[#1B1F24]`}>{view === "files" ? "상세 파일" : "찾은 상세 파일"}</h4>
        {fileId ? <FileView key={fileId} id={fileId} onGo={setFileId} withNote={fileId !== row.file?.id} onNoteSaved={onNoteSaved} />
          : <p className={`rounded-[10px] bg-[#F5F6F8] p-3 ${FS.small} text-[#5B6470]`} data-file-none="">찾은 상세 파일 없음. 같은 챔버에서 이 줄 시각에 맞는 상세 파일이 없습니다.</p>}
      </section>
    </div>
  );
}

/** 기록 탭 > 로그 파일. standalone 이면(장비 화면이 그려지지 않을 때) 상세 보기 단추를 따로 둔다 */
export default memo(function Ch12LogFiles({ standalone }: { standalone?: boolean }) {
  const mode = useChk2Mode();
  const [ownDetail, setOwnDetail] = useState(false);
  const detail = standalone ? ownDetail : mode.detail;
  const [view, setView] = useState<View>("all");
  const [src, setSrc] = useState<Src>("ch1");
  const [from, setFrom] = useState(""), [to, setTo] = useState(""), [result, setResult] = useState(""), [q, setQ] = useState(""), [qIn, setQIn] = useState("");
  const [page, setPage] = useState(1);
  const [list, setList] = useState<List | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<Row | null>(null);
  const [n, setN] = useState(0);

  const srcs: Src[] = view === "all" ? ["ch1", "ch2"] : ["ch1", "ch2", "pc"];
  const curSrc = srcs.includes(src) ? src : "ch1";
  useEffect(() => {
    const t = setTimeout(async () => {
      const p = new URLSearchParams({ view, src: curSrc, page: String(page), size: "50" });
      if (from) p.set("from", from);
      if (to) p.set("to", to);
      if (result && view !== "success") p.set("result", result);
      if (q) p.set("q", q);
      const r = await fetch(`${API}?${p}`, { cache: "no-store" }).catch(() => null);
      if (!r?.ok) {
        const b = r ? await r.json().catch(() => null) : null;
        return setErr(r ? `로그 파일을 읽지 못했습니다(${b?.detail ?? r.status})` : "웹 서버에 닿지 않습니다");
      }
      setErr(null);
      const next: List = await r.json();
      setList(next);
      setOpen((o) => (o ? next.rows.find((x) => x.key === o.key) ?? o : o));     // 다시 읽었을 때 열린 줄도 새 값으로
    }, 0);
    return () => clearTimeout(t);
  }, [view, curSrc, from, to, result, q, page, n]);
  useEffect(() => { const t = setTimeout(() => setQ(qIn.trim()), 300); return () => clearTimeout(t); }, [qIn]);
  const reset = (f: () => void) => { f(); setPage(1); setOpen(null); };
  /** 비고를 저장하면 다시 불러오지 않고 목록에 바로(같은 공정 = 같은 noteKey 의 줄 모두). 저장된 key 가 보낸 key 와 다르면(그 사이
   *  요약 줄·상세 파일이 새로 들어와 그 공정의 첫 후보가 바뀜) 목록을 다시 읽는다 — 열린 줄은 새 목록의 같은 줄로 */
  const noteSaved = useCallback((sent: string, key: string, note: Note | null) => {
    if (key !== sent) { setN((x) => x + 1); return; }
    const fix = (r: Row) => (r.noteKey === key ? { ...r, note } : r);
    setList((l) => (l ? { ...l, rows: l.rows.map(fix) } : l));
    setOpen((o) => (o ? fix(o) : o));
  }, []);

  const cur = list && list.view === view && list.src === curSrc ? list : null;
  const cols = cur?.columns ?? [];
  const detailBtn = standalone && (
    <button onClick={() => setOwnDetail(!ownDetail)} aria-pressed={ownDetail} title="파일의 모든 열을 파일 순서대로 보입니다."
      className={`flex h-8 items-center gap-1 rounded-[8px] px-2.5 ${FS.small} font-semibold ${
        ownDetail ? "bg-[#3A424D] text-white" : "border border-[#D9DDE3] bg-white text-[#5B6470] hover:bg-[#F5F6F8]"}`}>
      <Code2 size={12} /> 상세 보기 {ownDetail ? "켜짐" : "꺼짐"}
    </button>
  );
  return (
    <Card title={<><FolderOpen size={15} /> 로그 파일</>} right={<span className="flex items-center gap-2">{detailBtn}
      <Btn size="sm" kind="ghost" onClick={() => setN((x) => x + 1)}><RefreshCw size={12} /> 다시 읽기</Btn></span>}>
      <div className="space-y-2" data-logfiles={view}>
        <p className={`${FS.small} text-[#5B6470]`}>
          장비 프로그램이 NAS 에 남긴 공정 로그를 읽기만 합니다. 상세 로그는 장비에서 10분마다 복사되어 최대 10분 늦게 반영됩니다.
        </p>
        {cur && <Sources list={cur.sources} />}
        {cur && !cur.noteState.available && (
          <p className={`${FS.small} text-[#5B6470]`} data-note-off="">비고를 사용할 수 없음({cur.noteState.reason || "DB 에 연결할 수 없음"}). 로그는 그대로 봅니다.</p>
        )}
        {open ? <RowDetail key={open.key} row={open} cols={cols} view={view} noteState={cur?.noteState ?? { available: false, reason: "목록을 읽는 중" }}
          onBack={() => setOpen(null)} onNoteSaved={noteSaved} /> : (
          <>
            <Tabs small value={view} onChange={(v) => reset(() => setView(v))} tabs={VIEWS} wrap />
            <div className={`flex flex-wrap items-center gap-2 ${FS.small} text-[#5B6470]`}>
              <span className="flex overflow-hidden rounded-lg border border-[#D9DDE3]" role="group" aria-label="장비 고르기">
                {srcs.map((k) => (
                  <button key={k} onClick={() => reset(() => setSrc(k))} aria-pressed={curSrc === k}
                    className={`px-2.5 py-1 ${curSrc === k ? "bg-[#3A424D] font-semibold text-white" : "bg-white hover:bg-[#F5F6F8]"}`}>{SRC_LABEL[k]}</button>
                ))}
              </span>
              <label className="flex items-center gap-1">시작일
                <input type="date" value={from} max={to || undefined} onChange={(e) => reset(() => setFrom(e.target.value))} className="rounded-md border border-[#D9DDE3] bg-white px-1.5 py-0.5" />
              </label>
              <label className="flex items-center gap-1">~
                <input type="date" value={to} min={from || undefined} onChange={(e) => reset(() => setTo(e.target.value))} className="rounded-md border border-[#D9DDE3] bg-white px-1.5 py-0.5" />
              </label>
              {view !== "success" && (
                <select value={result} onChange={(e) => reset(() => setResult(e.target.value))} aria-label="결과" className="rounded-md border border-[#D9DDE3] bg-white px-1 py-0.5">
                  <option value="">결과 전체</option><option value="SUCCESS">성공</option><option value="FAIL">실패</option><option value="STOP">정지</option>
                </select>
              )}
              <label className="flex min-w-[10rem] flex-1 items-center gap-1 rounded-md border border-[#D9DDE3] bg-white px-1.5">
                <Search size={12} className="text-[#8A929D]" />
                <input value={qIn} onChange={(e) => { setQIn(e.target.value); setPage(1); }} placeholder={view === "files" ? "공정 이름·파일 이름·비고 검색" : "공정 이름·비고 검색"}
                  aria-label="이름 검색" className="h-7 min-w-0 flex-1 outline-none" />
              </label>
              {(from || to || result || qIn) && (
                <button onClick={() => reset(() => { setFrom(""); setTo(""); setResult(""); setQIn(""); setQ(""); })} className="rounded-lg px-2 py-1 hover:bg-[#F5F6F8]">조건 지우기</button>
              )}
            </div>
            {err && <p className={`${FS.small} text-[#B42318]`}>{err}</p>}
            {!cur && !err && <p className={`${FS.small} text-[#8A929D]`}>읽는 중…</p>}
            {cur && (
              <>
                <div className="overflow-x-auto rounded-[10px] border border-[#E3E6EA]" data-logfiles-table="">
                  <table className={`min-w-full ${FS.small}`}>
                    <thead className="bg-[#F5F6F8] text-[#5B6470]"><tr>
                      {detail && view !== "files"
                        ? [...cols.map((c, i) => <th key={i} className="whitespace-nowrap px-2 py-1.5 text-left font-semibold" title={c.group}>{c.name}{c.unit ? <span className="ml-0.5 font-normal">({c.unit})</span> : null}</th>),
                          <th key="file" className="whitespace-nowrap px-2 py-1.5 text-left font-semibold">상세 파일</th>,
                          <th key="note" className="whitespace-nowrap px-2 py-1.5 text-left font-semibold">비고</th>]
                        : (view === "files" ? [...cols.map((c) => c.name), "비고"] : CORE_HEAD.map(([, h]) => h)).map((h) => (
                          <th key={h} className="whitespace-nowrap px-2 py-1.5 text-left font-semibold">{h}</th>))}
                    </tr></thead>
                    <tbody>
                      {cur.rows.map((r) => (
                        <tr key={r.key} onClick={() => setOpen(r)} className="cursor-pointer border-t border-[#E3E6EA] align-top hover:bg-[#E8EEFC]" data-logrow={r.key}>
                          {view === "files" ? [...r.values.map((v, i) => (
                            <td key={i} className={`px-2 py-1.5 ${i === 0 ? "whitespace-nowrap tabular-nums text-[#5B6470]" : i === 1 ? "font-semibold text-[#1B1F24]" : "text-[#5B6470]"} ${i === 3 ? "break-all" : ""}`}>
                              {i === 2 ? <ResultBadge r={v} /> : v || "-"}
                            </td>
                          )), <td key="note" className="px-2 py-1.5"><NoteCell note={r.note} /></td>] : detail ? [...r.values.map((v, i) => (
                            <td key={i} className="whitespace-nowrap px-2 py-1.5 tabular-nums text-[#1B1F24]">{v}</td>)),
                            <td key="file" className="whitespace-nowrap px-2 py-1.5 text-[#5B6470]">{r.file ? r.file.file : "없음"}</td>,
                            <td key="note" className="px-2 py-1.5"><NoteCell note={r.note} /></td>]
                            : CORE_HEAD.map(([k]) => (
                              <td key={k} className={`px-2 py-1.5 ${k === "time" ? "whitespace-nowrap tabular-nums text-[#5B6470]" : k === "name" ? "font-semibold text-[#1B1F24]" : "text-[#5B6470]"}`}>
                                {k === "result" ? <ResultBadge r={r.core.result} /> : k === "note" ? <NoteCell note={r.note} /> : k === "file"
                                  ? (r.file ? <span className="inline-flex items-center gap-1 whitespace-nowrap"><FileText size={12} />{r.file.seg ? `구간 ${r.file.seg}` : "있음"}</span> : <span className="text-[#8A929D]">없음</span>)
                                  : r.core[k] || "-"}
                              </td>
                            ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!cur.rows.length && <Empty>이 기간·조건의 기록이 없습니다</Empty>}
                </div>
                <div className={`flex flex-wrap items-center justify-between gap-2 ${FS.small} text-[#5B6470]`}>
                  <span className="tabular-nums">{cur.total}줄 · 최신순</span>
                  {cur.pages > 1 && (
                    <span className="flex items-center gap-1">
                      <Btn size="sm" disabled={cur.page <= 1} onClick={() => setPage(cur.page - 1)}><ChevronLeft size={14} /> 앞 쪽</Btn>
                      <span className="px-1 tabular-nums">{cur.page} / {cur.pages}</span>
                      <Btn size="sm" disabled={cur.page >= cur.pages} onClick={() => setPage(cur.page + 1)}>뒤 쪽 <ChevronRight size={14} /></Btn>
                    </span>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Card>
  );
});
