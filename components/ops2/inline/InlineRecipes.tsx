"use client";

// 인라인 스퍼터 레시피 탭(웹만) — 25 항목 × 10 단계 표 하나(장비 recipe.py inline-recipe/1). 검사는 장비 묶음 recipe(범위·배수·STOP/RUN/END) —
// lib/ops2/inline/recipe.ts. 웹 저장(ops2_recipe kind 'inline' — 저장·이름 바꾸기·복사·지우기, 오류가 있어도 작성 중 저장은 됨),
// .rcp 가져오기·내보내기(예전 화면 RECIPE.vi 형식), PLC 에 쓰기(명령 RECIPE_WRITE — 확인창·잠금은 운전 탭과 같음, 오류가 있으면 막음).
// 'PLC 값과 다른 칸': state.plcRecipe(장비가 D7000~D7249 를 읽어 보낸 값)와 다른 칸을 파란 테두리로 — PLC 값이 없으면(끊김·오래됨) 비교하지 않는다.
// 미확정 항목(묶음 recipe.items[].confirmed=false)은 '미확정' 표시와 설명.
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { Copy, Download, FilePlus2, Pencil, Save, Trash2, Upload, Cpu } from "lucide-react";
import { FS, Btn, Card, Empty, Issue, SimpleConfirm, type Ask, type Notice } from "../chk/kit";
import { Float } from "../chk/Float";
import { RECIPE_ERROR, type RecipeKind, type useRecipes } from "../chk/useRecipes";
import {
  RcpError, blankRows, cellText, checkCell, checkInlineRows, deviceRecipe, diffWithPlc, inlineRecipeEnvOf, parseCell, parseRcp, rowsFromPlc,
  writeRcp, type InlineRow,
} from "@/lib/ops2/inline/recipe";
import { Pending } from "./InlineStatus";
import { busySequence, type ITag, type InlineBundle, type InlineState } from "./model";

type Recipes = ReturnType<typeof useRecipes>;
type Lock = (kind: string, key?: string) => string | null;
const KIND = "inline" as unknown as RecipeKind;           // 저장 kind(인라인) — 챔버K 타입 이름을 빌려 쓴다(챔버12 와 같음)

export type Draft = { id: string | null; name: string; rows: InlineRow[]; updatedAt: string | null; texts: Record<string, string> };

export default function InlineRecipes({ bundle, st, recipes, lock, onAsk, notify, dirtyRef, start = null }: {
  bundle: InlineBundle | null; st: InlineState | null; recipes: Recipes; lock: Lock; onAsk: (a: Ask) => void;
  notify: (n: Omit<Notice, "id" | "at">) => void; dirtyRef: MutableRefObject<boolean>;
  start?: Draft | null;                                  // 처음 열어 둘 편집(화면 검사 scripts/ops2-inline-ui-check.mjs 가 쓴다 — 화면은 비워 시작)
}) {
  const env = useMemo(() => inlineRecipeEnvOf(bundle), [bundle]);
  const [draft, setDraft] = useState<Draft | null>(start);
  const [dirty, setDirtyState] = useState(false);
  const [busy, setBusy] = useState(false);
  // new = 빈 표로 새 레시피, saveas = 아직 저장 안 한 편집(.rcp·PLC 값)을 새 이름으로 저장
  const [askName, setAskName] = useState<{ mode: "rename" | "copy" | "new" | "saveas"; text: string } | null>(null);
  const [askDiscard, setAskDiscard] = useState<{ what: string; run: () => void } | null>(null);
  const [askDel, setAskDel] = useState(false);
  const [openTo, setOpenTo] = useState<string | null>(null);
  const [compare, setCompare] = useState(true);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const setDirty = useCallback((v: boolean) => { dirtyRef.current = v; setDirtyState(v); }, [dirtyRef]);
  useEffect(() => () => { dirtyRef.current = false; }, [dirtyRef]);
  const list = (recipes.list ?? []).filter((r) => (r.kind as string) === "inline");
  const plcItems = st?.plcRecipe?.items ?? null;

  const open = async (id: string) => {
    const r = await recipes.get(id);
    if (!r.ok) return notify({ tone: "bad", title: "레시피 열기 실패", text: RECIPE_ERROR[r.error] ?? r.error });
    const rows = (r.data.recipe.rows ?? []) as unknown as InlineRow[];
    setDraft({ id, name: r.data.recipe.name, rows, updatedAt: r.data.recipe.updatedAt, texts: {} });
    setDirty(false);
  };
  const tryOpen = (id: string) => (dirty ? setOpenTo(id) : void open(id));
  /** 저장 안 한 변경이 있으면 버릴지 먼저 묻는다(새로·PLC 값으로·.rcp) */
  const guard = (what: string, run: () => void) => (dirty ? setAskDiscard({ what, run }) : run());

  if (!env) return <Card><Empty>장비 정보(레시피 정의)를 받는 중입니다.</Empty></Card>;
  const check = draft ? checkInlineRows(draft.rows, env) : null;
  const bad = new Set((check?.cells ?? []).map((c) => `${c.item}:${c.step}`));
  const diff = draft && compare ? diffWithPlc(draft.rows, plcItems, env) : null;

  const setCell = (item: number, step: number, text: string) => {
    if (!draft) return;
    const it = env.items.find((x) => x.no === item)!;
    const rows = draft.rows.map((r) => (r.no === item ? { ...r, steps: r.steps.map((v, i) => (i === step - 1 ? parseCell(it, text) : v)) } : r));
    setDraft({ ...draft, rows, texts: { ...draft.texts, [`${item}:${step}`]: text } });
    setDirty(true);
  };

  const save = async (mode: "save" | "copy" | "rename" | "new", name: string, rows?: InlineRow[]) => {
    if (!draft && mode !== "new") return;
    setBusy(true);
    const useRows = rows ?? draft?.rows ?? blankRows(env);
    const r = mode === "save" || mode === "rename"
      ? await recipes.save({ kind: KIND, name, rows: useRows as unknown as Record<string, unknown>[], gas: null }, draft!.id, draft!.updatedAt)
      : await recipes.save({ kind: KIND, name, rows: useRows as unknown as Record<string, unknown>[], gas: null });
    setBusy(false);
    if (!r.ok) return notify({ tone: "bad", title: "레시피 저장 실패", text: RECIPE_ERROR[r.error] ?? r.detail ?? r.error });
    const rec = r.data.recipe;
    setDraft({ id: rec.id, name: rec.name, rows: rec.rows as unknown as InlineRow[], updatedAt: rec.updatedAt, texts: {} });
    setDirty(false);
    const ck = r.data.check;
    notify({ tone: ck && ck.errors ? "warn" : "ok", title: `레시피 ${mode === "copy" ? "복사" : mode === "rename" ? "이름 바꿈" : "저장"}: ${rec.name}`,
             text: ck && ck.errors ? `검사 오류 ${ck.errors}개 — 고친 뒤 PLC 에 쓸 수 있습니다` : undefined });
  };

  const del = async () => {
    if (!draft?.id) return;
    setAskDel(false);
    const r = await recipes.remove(draft.id);
    if (!r.ok) return notify({ tone: "bad", title: "레시피 지우기 실패", text: RECIPE_ERROR[r.error] ?? r.error });
    notify({ tone: "ok", title: `레시피 지움: ${draft.name}` });
    setDraft(null);
    setDirty(false);
  };

  const importRcp = async (f: File) => {
    try {
      const rows = parseRcp(new Uint8Array(await f.arrayBuffer()), env);
      setDraft({ id: null, name: f.name.replace(/\.rcp$/i, ""), rows, updatedAt: null, texts: {} });
      setDirty(true);
      notify({ tone: "ok", title: `.rcp 가져옴: ${f.name}`, text: "저장하기 전까지 웹에 남지 않습니다" });
    } catch (e) {
      notify({ tone: "bad", title: ".rcp 가져오기 실패", text: e instanceof RcpError ? e.message : "파일을 읽지 못함" });
    }
  };
  const exportRcp = () => {
    if (!draft) return;
    try {
      const bytes = writeRcp(draft.rows, env);
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/octet-stream" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${draft.name || "recipe"}.rcp`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      notify({ tone: "bad", title: ".rcp 내보내기 실패", text: e instanceof RcpError ? e.message : "만들지 못함" });
    }
  };

  // 공정 중(L/L·P/C PROCESS·FULL AUTO)에는 장비가 BUSY 로 거부한다 — 미리 잠그고 이유를 보인다
  const busySeq = busySequence(bundle, st?.snapshot);
  const writeLock = lock("RECIPE_WRITE") ?? (busySeq ? `공정 중(${busySeq}) — 공정이 끝난 뒤 쓸 수 있습니다` : null);
  const writePlc = () => {
    if (!draft) return;
    onAsk({ kind: "RECIPE_WRITE", label: "레시피 PLC 쓰기", detail: draft.name, args: { name: draft.name, recipe: deviceRecipe(draft.name, draft.rows) },
            lines: [`${env.plcBase ?? "PLC"} 부터 ${env.items.length * env.steps} 워드`, `RUN 단계 ${draft.rows[env.items.length - 1]?.steps.filter((v) => String(v).toUpperCase() === "RUN").length ?? 0}개`,
                    ...(dirty ? ["저장하지 않은 변경도 그대로 씁니다"] : [])], red: true });
  };

  const canEdit = recipes.canEdit;
  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-[280px_minmax(0,1fr)]">
      <Card tight title="레시피" right={canEdit ? undefined : <span className={`${FS.small} text-[#5B6470]`}>보기만</span>}>
        <div className="mb-2 flex flex-wrap gap-1.5">
          <Btn size="sm" disabled={!canEdit} title={canEdit ? undefined : "레시피 저장은 장비 담당자·관리자만"} onClick={() => guard("새 레시피", () => setAskName({ mode: "new", text: "" }))}><FilePlus2 size={13} />새로</Btn>
          <Btn size="sm" disabled={!plcItems} title={plcItems ? "PLC 에 있는 값으로 새 레시피(저장 전)" : "PLC 값이 없음(연결·PLC 확인)"}
            onClick={() => guard("PLC 값으로 새 편집", () => { const rows = rowsFromPlc(plcItems, env); if (rows) { setDraft({ id: null, name: "PLC 값", rows, updatedAt: null, texts: {} }); setDirty(true); } })}>
            <Cpu size={13} />PLC 값으로
          </Btn>
          <Btn size="sm" onClick={() => guard(".rcp 가져오기", () => fileRef.current?.click())}><Upload size={13} />.rcp</Btn>
          <input ref={fileRef} type="file" accept=".rcp" className="hidden" aria-label=".rcp 파일 고르기"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void importRcp(f); }} />
        </div>
        {recipes.error && <Issue level="warn">{recipes.error}</Issue>}
        {!list.length ? <p className={`${FS.body} text-[#5B6470]`}>{recipes.list === null ? "읽는 중…" : "저장된 레시피가 없습니다."}</p> : (
          <ul className="max-h-[60vh] space-y-1 overflow-y-auto" data-inline-recipe-list="">
            {list.map((r) => (
              <li key={r.id}>
                <button onClick={() => tryOpen(r.id)}
                  className={`flex w-full items-center justify-between gap-2 rounded-[8px] px-2 py-1.5 text-left ${FS.body} ${draft?.id === r.id ? "bg-[#E8EEFC] font-semibold text-[#1D4ED8]" : "hover:bg-[#F5F6F8]"}`}>
                  <span className="min-w-0 truncate">{r.name}</span>
                  {r.check && r.check.errors > 0 && <span className={`${FS.small} font-semibold text-[#B42318]`}>오류 {r.check.errors}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card tight title={draft ? <span className="flex items-center gap-2">{draft.name}{dirty && <span className={`${FS.small} font-semibold text-[#B54708]`}>저장 안 함</span>}</span> : "편집"}
        right={draft && (
          <span className="flex flex-wrap items-center gap-1.5">
            <label className={`flex items-center gap-1 ${FS.small} text-[#5B6470]`}>
              <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} /> PLC 값과 비교
            </label>
          </span>
        )}>
        {!draft ? <p className={`${FS.body} text-[#5B6470]`}>왼쪽에서 레시피를 고르거나 새로 만드세요.</p> : (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              <Btn size="sm" kind="primary" disabled={!canEdit || busy || (!dirty && !!draft.id)} onClick={() => (draft.id ? void save("save", draft.name) : setAskName({ mode: "saveas", text: draft.name }))}><Save size={13} />저장</Btn>
              <Btn size="sm" disabled={!canEdit || !draft.id || busy} onClick={() => setAskName({ mode: "rename", text: draft.name })}><Pencil size={13} />이름 바꾸기</Btn>
              <Btn size="sm" disabled={!canEdit || busy} onClick={() => setAskName({ mode: "copy", text: `${draft.name} 복사` })}><Copy size={13} />복사</Btn>
              <Btn size="sm" kind="danger" disabled={!canEdit || !draft.id || busy} onClick={() => setAskDel(true)}><Trash2 size={13} />지우기</Btn>
              <Btn size="sm" onClick={exportRcp}><Download size={13} />.rcp 내보내기</Btn>
              <Btn size="sm" kind="primary" lock={writeLock} disabled={!!check?.errors.length} title={check?.errors.length ? "검사 오류를 고친 뒤 쓸 수 있습니다" : undefined} onClick={writePlc}>PLC 에 쓰기</Btn>
            </div>
            {busySeq && <p className={`${FS.small} font-semibold text-[#B54708]`} data-inline-recipe-busy="">PLC 에 쓰기 잠김 — 공정 중({busySeq}). 공정이 끝난 뒤 쓸 수 있습니다.</p>}
            {st?.recipePartial && <Issue level="alarm">PLC 레시피가 일부만 바뀜 — 다시 PLC 에 써서 전부 맞추세요.</Issue>}
            {check && check.errors.length > 0 && <Issue level="warn">검사 오류 {check.errors.length}개 — {check.errors[0]}</Issue>}
            {compare && (diff === null ? <p className={`${FS.small} text-[#8A929D]`}>비교할 PLC 값이 없습니다(연결·PLC 값 확인).</p>
              : <p className={`${FS.small} text-[#5B6470]`} data-inline-diff={diff.size}>PLC 값과 다른 칸 {diff.size}개(파란 테두리 — 마우스를 올리면 PLC 값)</p>)}
            <div className="overflow-x-auto">
              <table className={`w-full min-w-[960px] border-collapse ${FS.small}`} data-inline-recipe-grid="">
                <thead>
                  <tr className="text-[#5B6470]">
                    <th className="sticky left-0 z-10 bg-white px-1 py-1 text-left">항목</th>
                    {Array.from({ length: env.steps }, (_, s) => <th key={s} className="px-1 py-1 text-center">단계 {s + 1}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {env.items.map((it, i) => (
                    <tr key={it.no} className={`border-t border-[#EEF0F3] ${it.used ? "" : "text-[#8A929D]"}`}>
                      <th className="sticky left-0 z-10 bg-white px-1 py-0.5 text-left font-normal">
                        <span className="flex items-center gap-1 whitespace-nowrap">
                          <span className="tabular-nums text-[#8A929D]">{it.no}</span> {it.name}{it.unit && <span className="text-[#8A929D]">({it.unit})</span>}
                          {it.confirmed === false && <Pending tags={[{ key: `recipe.${it.no}`, note: it.note ?? "", confirmed: false } as ITag]} />}
                        </span>
                      </th>
                      {Array.from({ length: env.steps }, (_, s) => {
                        const k = `${it.no}:${s + 1}`;
                        const v = draft.rows[i]?.steps[s];
                        const text = draft.texts[k] ?? cellText(v);
                        const err = bad.has(k) ? checkCell(it, v) : null;
                        const dif = diff?.has(k);
                        const plcV = plcItems?.[i]?.steps?.[s];
                        const cls = err ? "border-[#B42318] bg-[#FEE4E2]" : dif ? "border-[#1D4ED8] bg-[#EEF4FF]" : "border-[#D9DDE3] bg-white";
                        return (
                          <td key={s} className="px-0.5 py-0.5">
                            {it.enum ? (
                              <select value={String(v ?? "")} disabled={!canEdit} onChange={(e) => setCell(it.no, s + 1, e.target.value)} aria-label={`${it.name} 단계 ${s + 1}`}
                                title={[err ? `오류: ${err}` : "", dif ? `PLC 값 ${cellText(plcV)}` : ""].filter(Boolean).join(" · ") || undefined}
                                data-cell={k} data-diff={dif ? "1" : undefined} data-err={err ? "1" : undefined}
                                className={`h-8 w-full rounded-[6px] border px-1 ${cls}`}>
                                {it.enum.map((o) => <option key={o} value={o}>{o}</option>)}
                                {!it.enum.includes(String(v ?? "")) && <option value={String(v ?? "")}>{String(v ?? "")}</option>}
                              </select>
                            ) : (
                              <input value={text} disabled={!canEdit || !it.used} inputMode="decimal" onChange={(e) => setCell(it.no, s + 1, e.target.value)}
                                aria-label={`${it.name} 단계 ${s + 1}`} title={[err ? `오류: ${err}` : "", dif ? `PLC 값 ${cellText(plcV)}` : ""].filter(Boolean).join(" · ") || undefined}
                                data-cell={k} data-diff={dif ? "1" : undefined} data-err={err ? "1" : undefined}
                                className={`h-8 w-full min-w-[3.5rem] rounded-[6px] border px-1 text-right tabular-nums ${cls}`} />
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Card>
      <Float>
        {askName && (
          <SimpleConfirm title={askName.mode === "rename" ? "이름 바꾸기" : askName.mode === "copy" ? "복사" : askName.mode === "saveas" ? "새 이름으로 저장" : "새 레시피(빈 표)"} ok={askName.mode === "rename" ? "바꾸기" : "저장"}
            text={<input autoFocus value={askName.text} onChange={(e) => setAskName({ ...askName, text: e.target.value })} aria-label="레시피 이름"
              className={`h-10 w-full rounded-[8px] border border-[#D9DDE3] bg-white px-2 ${FS.body}`} />}
            onCancel={() => setAskName(null)}
            onOk={() => {
              const n = askName.text.trim();
              if (!n) return;
              const m = askName.mode;
              setAskName(null);
              if (m === "rename") void save("rename", n);
              else if (m === "copy") void save("copy", n);
              else if (m === "saveas") void save("new", n, draft?.rows ?? blankRows(env));
              else void save("new", n, blankRows(env));                   // 새로 = 늘 빈 표
            }} />
        )}
        {askDiscard && <SimpleConfirm title="저장하지 않음" ok="버리고 계속" danger text={`저장하지 않은 변경이 있습니다. 버리고 ${askDiscard.what}을(를) 할까요?`}
          onCancel={() => setAskDiscard(null)} onOk={() => { const r = askDiscard.run; setAskDiscard(null); setDirty(false); r(); }} />}
        {askDel && draft && <SimpleConfirm title="레시피 지우기" ok="지우기" danger text={`'${draft.name}' 을(를) 지울까요? 되돌릴 수 없습니다.`} onCancel={() => setAskDel(false)} onOk={() => void del()} />}
        {openTo && <SimpleConfirm title="저장하지 않음" ok="버리고 열기" danger text="저장하지 않은 변경이 있습니다. 버리고 다른 레시피를 열까요?"
          onCancel={() => setOpenTo(null)} onOk={() => { const id = openTo; setOpenTo(null); setDirty(false); void open(id); }} />}
      </Float>
    </div>
  );
}
