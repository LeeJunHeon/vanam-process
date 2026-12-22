"use client";

// 인라인 공정 이력 — 구역(L/L·P/C·Full Auto)·레시피 이름·시작한 사람(사람 이름 또는 '장비')·결과(실패면 알람 글)·스캔·소요.
// 챔버K·챔버12 공정 이력(Chk2Logs.RunList)은 그대로 두고 인라인만 이 표를 쓴다(runs API 가 인라인에만 errorText·alarms·scan 을 더한다).
import { FS, Card } from "../chk/kit";
import { RunResultTag } from "../chk/Chk2Logs";
import { fmtKst } from "@/lib/ops2/time";
import { reasonText, zoneLabel, type InlineBundle } from "./model";

export type InlineRunRow = {
  runId: string; name: string | null; recipeName: string | null; startedBy: string | null; chamber?: string | null;
  startedAt: string | null; endedAt: string | null; result: string | null; reasonCode: string | null;
  errorText?: string | null; alarms?: number[]; scanCount?: number | null; scanSet?: number | null;
};

/** 시작한 사람 — 장비(PLC 화면·자동)면 '장비', 웹·노트북은 그 사람 */
export function starterText(by: string | null | undefined): string {
  if (!by || by === "plc") return "장비";
  if (by === "local" || by === "hmi") return "노트북";
  return by.replace(/^web:/, "");
}

function dur(a: string | null, b: string | null): string {
  if (!a || !b) return "";
  const sec = Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 1000));
  return sec < 3600 ? `${Math.floor(sec / 60)}분 ${sec % 60}초` : `${Math.floor(sec / 3600)}시간 ${Math.floor((sec % 3600) / 60)}분`;
}

export default function InlineRuns({ bundle, runs }: { bundle: InlineBundle | null; runs: InlineRunRow[] }) {
  return (
    <Card title="공정 이력">
      {!runs.length ? <p className={`py-5 text-center ${FS.body} text-[#8A929D]`}>기록된 공정이 없습니다</p> : (
        <div className="overflow-x-auto">
          <table className={`w-full min-w-[640px] ${FS.body}`} data-inline-runs="">
            <thead>
              <tr className="text-left text-[#5B6470]">
                <th className="py-1.5 pr-3 font-medium whitespace-nowrap">시작</th>
                <th className="py-1.5 pr-3 font-medium">공정 · 레시피</th>
                <th className="py-1.5 pr-3 font-medium whitespace-nowrap">시작한 사람</th>
                <th className="py-1.5 pr-3 font-medium">결과</th>
                <th className="py-1.5 font-medium whitespace-nowrap text-right">소요</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.runId} className="border-t border-[#E3E6EA] align-top text-[#5B6470]" data-inline-run={r.result ?? "run"}>
                  <td className="py-2 pr-3 whitespace-nowrap tabular-nums">{fmtKst(r.startedAt)}</td>
                  <td className="py-2 pr-3">
                    <b className="block text-[#1B1F24]">{r.name ?? (r.chamber ? zoneLabel(bundle, r.chamber) : "공정")}</b>
                    <span className={FS.small}>{r.recipeName ? `레시피 ${r.recipeName}` : "레시피 모름"}{typeof r.scanSet === "number" ? ` · 스캔 ${r.scanCount ?? "—"}/${r.scanSet}` : ""}</span>
                  </td>
                  <td className="py-2 pr-3 whitespace-nowrap">{starterText(r.startedBy)}</td>
                  <td className="py-2 pr-3">
                    <RunResultTag endedAt={r.endedAt} result={r.result} />
                    {r.reasonCode && <p className={`mt-0.5 ${FS.small}`}>{reasonText(bundle, r.reasonCode)}</p>}
                    {r.errorText && <p className={`mt-0.5 ${FS.small} font-semibold text-[#B42318]`} data-inline-run-error="">{r.errorText}</p>}
                  </td>
                  <td className="py-2 whitespace-nowrap text-right tabular-nums">{dur(r.startedAt, r.endedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
