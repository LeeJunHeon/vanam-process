"""챔버12 로그 파일 화면(기록 > 로그 파일) 검사용 fixture 만들기 — npm run ops2:ch12-logfiles 가 이 폴더의 root/ 를 읽는다.

python3 scripts/fixtures/ch12-logs/make_fixture.py [--repo ../Chamber.Total_program] [--ref origin/main]

- 전체 요약 CSV(Sputter/Calib/Database/Ch{n}_log.csv)와 성공 요약 엑셀(Process_log/CH{n}.xlsx)은 장비 프로그램(v1) 정본 코드를
  그대로 돌려 만든다: controller/data_logger.py DataLogger.finalize_and_write_log(동기 경로 _write_row_sync),
  util/gdrive_logger.py _build_data·_save_sync·save_pc_only. 정본은 --repo 의 --ref 에서 git archive 로 꺼내고(작업 트리·커밋 그대로),
  PySide6(QObject·Slot)만 빈 대역으로 바꿔 끼운다. 시각은 datetime.now 를 고정 값으로 바꿔 넣는다(엑셀 PC 줄·끝 시각 줄).
- 상세 로그(Sputter/Logs/CH1&2/CH{n}/*.txt, Plasma_Cleaning/PC_*.log)는 runtime/chamber_runtime.py _open_run_log·append_log·
  _close_run_log, runtime/plasma_cleaning_runtime.py _open_run_log·append_log 와 같은 이름 규칙·머리·줄 모양으로 쓴다(그 함수들은
  런타임 객체에 묶여 있어 따로 부를 수 없다 — 파일 이름은 같은 식 (dir / f"CH{n}_{safe}_{ts_ms}").with_suffix(".txt") 로 만든다).
  점 이름 공정(v1 버그 — 시각이 빠진 파일 하나에 여러 공정이 이어 쓰임)·실패 줄만 있는 파일·파워 2개 줄(엑셀) 표본을 넣는다.
- legacy/ (--legacy 만 따로: python3 make_fixture.py --legacy — 정본 저장소 없이 root/ 의 머리 줄·값을 본떠 만든다)는 옛 기록 표본이다.
  2026-04-27 이전 v1 은 CSV 시각을 분까지만('YYYY-MM-DD HH:MM'·'YYYY-MM-DD H:MM') 남겼고, 상세 파일 이름은 ms 가 없거나
  (CH1_x_20260305_192637.txt), 이름이 없거나(CH1_20251216_015910.txt), 끝에 _k 가 붙었다(CH1_x_20260306_112610_1.txt).
  엑셀 줄 이름이 CSV 와 다른 줄·CSV 에 없는 엑셀 줄·자기 파일이 없는 줄·머리 없는 시각 없는 파일도 넣는다. 공정 이름은 지어낸 것.
"""
import argparse
import contextlib
import datetime as _dt
import importlib
import io
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import types
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE / "root"
SRC_FILES = ["util/gdrive_logger.py", "util/log_hub.py", "controller/data_logger.py", "lib/config_common.py"]


def extract_v1(repo: Path, ref: str, dest: Path) -> str:
    """정본 파일을 git archive 로 꺼낸다(저장소는 읽기만). 커밋 해시를 돌려준다."""
    sha = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "--short", ref], text=True).strip()
    data = subprocess.check_output(["git", "-C", str(repo), "archive", ref, *SRC_FILES])
    with tarfile.open(fileobj=io.BytesIO(data)) as t:
        t.extractall(dest, filter="data")
    for pkg in ("util", "controller", "lib"):
        (dest / pkg / "__init__.py").touch()
    return sha


class FakeNow:
    """gdrive_logger 의 datetime 대역 — now() 만 고정 값. 정본이 isinstance(value, datetime) 로 날짜 칸 서식을 정하므로
    fixture 의 시각은 모두 이 클래스의 인스턴스로 만든다(진짜 datetime 의 하위 클래스라 data_logger 쪽 검사도 통과)."""
    class datetime(_dt.datetime):
        @classmethod
        def now(cls, tz=None):  # noqa: D401
            return FakeNow.at


FakeNow.at = FakeNow.datetime(2026, 1, 1)


def stub_pyside():
    qt = types.ModuleType("PySide6")
    core = types.ModuleType("PySide6.QtCore")

    class QObject:
        def __init__(self, parent=None):
            pass

    def Slot(*_a, **_k):
        return lambda f: f
    core.QObject, core.Slot = QObject, Slot
    qt.QtCore = core
    sys.modules["PySide6"], sys.modules["PySide6.QtCore"] = qt, core


# ───────── 공정 표본 ─────────
T = FakeNow.datetime


def p(name, **kw):
    base = dict(process_name=name, Process_name=name, base_pressure=7e-6, working_pressure=5.0, process_time=10.0,
                shutter_delay=1.0, use_ms=True, Ar_flow=20.0, **{"G1 Target": "Ti", "G2 Target": "", "G3 Target": ""})
    base.update(kw)
    return base


# (챔버, 시작 시각, 공정 값, 결과 SUCCESS/FAIL/STOP, 상세 파일 이름 시각(None = 파일 없음), 엑셀 줄 시각(None = 시작 시각, 'skip' = 엑셀 없음))
RUNS = [
    (1, T(2026, 11, 2, 9, 0, 0), p("Ar 20", use_rf_pulse=True, rf_pulse_power=120, rf_pulse_freq=500, rf_pulse_duty=40),
     "SUCCESS", T(2026, 11, 2, 9, 0, 1, 234000), None),
    (1, T(2026, 11, 2, 10, 0, 0), p("Si 35W", use_dc_pulse=True, dc_pulse_power=35, dc_pulse_freq=100, dc_pulse_duty=10),
     "FAIL", T(2026, 11, 2, 10, 0, 2, 0), "skip"),
    (1, T(2026, 11, 2, 10, 30, 0), p("Ti 100W", use_rf_pulse=True, rf_pulse_power=100, rf_pulse_freq=500, rf_pulse_duty=40),
     "SUCCESS", T(2026, 11, 2, 10, 30, 0, 800000), None),
    (1, T(2026, 11, 2, 10, 45, 0), p("No file run", use_rf_pulse=True, rf_pulse_power=80), "STOP", None, "skip"),
    (1, T(2026, 11, 2, 11, 0, 0), p("Ar20_O2_1.5", O2_flow=1.5, use_rf_pulse=True, rf_pulse_power=150),
     "SUCCESS", T(2026, 11, 2, 11, 0, 0, 912000), None),
    (1, T(2026, 11, 2, 12, 0, 0), p("Ar20_O2_1.5", O2_flow=1.5, use_rf_pulse=True, rf_pulse_power=150),
     "FAIL", T(2026, 11, 2, 12, 0, 1, 100000), "skip"),
    (1, T(2026, 11, 2, 13, 0, 0), p("Cu 50W", use_dc_pulse=True, dc_pulse_power=50), "FAIL", T(2026, 11, 2, 13, 0, 0, 400000), "skip"),
    (1, T(2026, 11, 2, 14, 0, 0), p("Ar 20", use_rf_pulse=True, rf_pulse_power=120, rf_pulse_freq=500, rf_pulse_duty=40),
     "SUCCESS", T(2026, 11, 2, 14, 0, 0, 700000), T(2026, 11, 2, 14, 20, 0)),          # 엑셀 줄이 끝 시각(드문 경우)
    (2, T(2026, 11, 3, 9, 0, 0), p("DCP+RF mix", use_dc_pulse=True, dc_pulse_power=100, dc_pulse_freq=100, dc_pulse_duty=10,
                                   use_rf_power=True, rf_power=200, N2_flow=3.0, **{"G2 Target": "Al"}),
     "SUCCESS", T(2026, 11, 3, 9, 0, 0, 300000), None),                                  # 파워 2개 — 엑셀 같은 시각 2줄
    (2, T(2026, 11, 3, 10, 0, 0), p("한글 공정", use_dc_power=True, dc_power=150), "SUCCESS", T(2026, 11, 3, 10, 0, 1, 0), None),
    (2, T(2026, 11, 3, 11, 0, 0), p("Al 200W", use_rf_power=True, rf_power=200), "STOP", T(2026, 11, 3, 11, 0, 0, 500000), "skip"),
]

# Plasma Cleaning — (엑셀 채널, 끝 시각(엑셀 줄), PC 파일 시작 시각 목록(그 채널), 값)
PCS = [
    (1, T(2026, 11, 2, 15, 10, 0), [T(2026, 11, 2, 15, 0, 0)], dict(time=10, sp_ar=20, sp_pressure=5, sp_power=150)),
    (1, T(2026, 11, 2, 17, 0, 0), [], dict(time=5, sp_ar=20, sp_pressure=5, sp_power=120)),                 # 파일 없음
    (2, T(2026, 11, 3, 13, 0, 0), [T(2026, 11, 3, 12, 50, 0), T(2026, 11, 3, 13, 0, 0)], dict(time=10, sp_ar=20, sp_pressure=5, sp_power=200)),
    (2, T(2026, 11, 3, 14, 0, 0), [T(2026, 11, 3, 13, 30, 0)], dict(time=20, sp_ar=25, sp_pressure=4, sp_power=250)),
]
PC_OTHER_CH = [(1, T(2026, 11, 3, 13, 35, 0))]          # 다른 채널 파일(CH2 줄에 붙으면 안 됨)


def safe_name(raw: str) -> str:
    """runtime/chamber_runtime.py _open_run_log 와 같은 규칙."""
    s = re.sub(r'[\\/:*?"<>|]+', "_", raw.strip() or "Untitled")
    s = re.sub(r"\s+", " ", s).strip().replace(" ", "_").strip(" .")
    return s[:60] if s else "Untitled"


def run_log_path(ch: int, name: str, at: _dt.datetime) -> Path:
    ts_ms = at.strftime("%Y%m%d_%H%M%S_%f")[:-3]
    return (ROOT / "Sputter" / "Logs" / "CH1&2" / f"CH{ch}" / f"CH{ch}_{safe_name(name)}_{ts_ms}").with_suffix(".txt")


def write_run_log(ch: int, name: str, at: _dt.datetime, result: str, params: dict):
    """chamber_runtime 상세 로그 한 런(머리·줄·END). 같은 경로면 이어 쓴다(점 이름 버그 그대로)."""
    path = run_log_path(ch, name, at)
    path.parent.mkdir(parents=True, exist_ok=True)

    def ln(dt, src, msg):
        return f"[{dt.strftime('%Y-%m-%d %H:%M:%S')}] [CH{ch}:{src}] {msg}\n"
    t = at
    out = ["# ==== Sputter Run ====\n", f"# started_at = {(at + _dt.timedelta(milliseconds=3)).isoformat()}\n",
           f"# chamber = CH{ch}\n", f"# process_name = {name}\n", "# origin = ui\n",
           f"# time_min = {float(params.get('process_time', 0)):.2f}\n", "# ============================\n"]
    if result == "FAIL" and name.startswith("Cu"):
        # 실패 줄만 있는 파일(시작하자마자 실패)
        out += [ln(t, "Process", "[ERROR] 공정 시작 실패: DC Pulse 연결 실패(E512)"),
                ln(t + _dt.timedelta(seconds=1), "Process", "❌ 공정 실패 — 사유 DEVICE_CONNECT_FAILED"),
                ln(t + _dt.timedelta(seconds=1), "Logger", "FAIL: 정리 순서 끝")]
    else:
        out.append(ln(t, "Logger", f"새 로그 파일 시작: {path.name}"))
        for i in range(1, 40):
            t = at + _dt.timedelta(seconds=i * 15)
            out.append(ln(t, "MFC", f"[poll] Ar {params.get('Ar_flow', 0):.1f} sccm, P {params.get('working_pressure', 0):.2f} mTorr"))
            if i == 10:
                out.append(ln(t, "Process", "⚠ Reflected 경고: 12.0 W(기준 10.0 W)"))
            if i == 20 and result != "SUCCESS":
                out.append(ln(t, "Process", "공정 실패: 압력 안정화 시간 초과" if result == "FAIL" else "사용자 STOP — 정리 순서 시작"))
                break
        out.append(ln(t, "Process", "공정 완료" if result == "SUCCESS" else "공정 종료(결과 " + result + ")"))
    out.append("# ==== END ====\n")
    with open(path, "a", encoding="utf-8", newline="") as f:
        f.writelines(out)


def write_pc_log(ch: int, at: _dt.datetime, sp: dict):
    """plasma_cleaning_runtime _open_run_log·append_log 와 같은 모양."""
    d = ROOT / "Sputter" / "Logs" / "CH1&2" / "Plasma_Cleaning"
    d.mkdir(parents=True, exist_ok=True)
    path = d / f"PC_{at.strftime('%Y%m%d_%H%M%S')}_CH{ch}.log"
    lines = ["# ==== Plasma Cleaning Run ====\n", f"# started_at = {(at + _dt.timedelta(milliseconds=5)).isoformat()}\n",
             f"# chamber = CH{ch}\n", "# mfc_gas = CH1_MFC\n", "# mfc_pressure = CH1_MFC\n",
             f"# params: gas_idx=1, flow={float(sp.get('sp_ar', 20)):.1f} sccm, IG_target=5.000e-06 Torr, "
             f"SP4={float(sp.get('sp_pressure', 5)):.2f} mTorr, RF={float(sp.get('sp_power', 100)):.1f} W, "
             f"time={float(sp.get('time', 10)):.2f} min\n", "# ============================\n"]
    for i in range(0, 30):
        t = at + _dt.timedelta(seconds=i * 20)
        lines.append(f"[{t.strftime('%H:%M:%S')}] RF: For.P {float(sp.get('sp_power', 100)):.1f} W, Ref.P 1.2 W\n")
    lines.append(f"[{(at + _dt.timedelta(minutes=10)).strftime('%H:%M:%S')}] MAIN: 공정 완료\n")
    path.write_text("".join(lines), encoding="utf-8")


VAR = HERE / "variants"


def make_variants():
    """머리글 이름 기준 읽기 시험용 — 같은 값을 열 순서를 바꾸고 새 열을 끼워 다시 쓴 CH1 CSV·엑셀(variants/ — 검사가 root 위에 덮어 쓴다)."""
    import csv
    from openpyxl import Workbook, load_workbook
    if VAR.exists():
        shutil.rmtree(VAR)
    src = ROOT / "Sputter" / "Calib" / "Database" / "Ch1_log.csv"
    with open(src, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.reader(f))
    head = rows[0]
    order = [head.index("Result"), head.index("Process Name")] + [i for i in range(len(head)) if head[i] not in ("Result", "Process Name")]
    out = VAR / "Sputter" / "Calib" / "Database" / "Ch1_log.csv"
    out.parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        for k, r in enumerate(rows):
            r = [r[i] if i < len(r) else "" for i in order]
            w.writerow(r[:3] + (["Operator Note"] if k == 0 else [f"메모, 쉼표 \"따옴표\" {k}"]) + r[3:])
    wb0 = load_workbook(ROOT / "Process_log" / "CH1.xlsx")
    wb = Workbook()
    wb.remove(wb.active)
    for ws0 in wb0:
        ws = wb.create_sheet(ws0.title)
        ncol = ws0.max_column
        cols = list(range(1, ncol + 1))
        cols = cols[2:3] + cols[:2] + cols[3:]                       # 세 번째 열(Process Name)을 맨 앞으로
        for r in range(1, ws0.max_row + 1):
            vals = [ws0.cell(r, c).value for c in cols]
            extra = {1: "추가 묶음", 2: "Extra Col", 3: "단위"}.get(r, f"x{r}")
            vals = vals[:2] + [extra] + vals[2:]                    # 새 열을 세 번째에
            for c, v in enumerate(vals, 1):
                cell = ws.cell(r, c, v)
                if r > 3 and isinstance(v, _dt.datetime):
                    cell.number_format = "YYYY-MM-DD HH:MM:SS"
    out = VAR / "Process_log" / "CH1.xlsx"
    out.parent.mkdir(parents=True, exist_ok=True)
    wb.save(out)


LEG = HERE / "legacy"

# 옛 기록 — (CSV Timestamp 글(None = CSV 줄 없음), 엑셀 줄 시각(None = 엑셀 줄 없음), 공정 이름, 엑셀 공정 이름(None = 같음), 결과)
LEGACY_ROWS = [
    ("2025-10-31 8:30", None, "Alpha", None, "SUCCESS"),
    ("2025-10-31 9:57", None, "Beta 5W", None, "SUCCESS"),
    ("2025-11-04 19:55", None, "Delta", None, "SUCCESS"),
    ("2025-11-04 21:07", T(2025, 11, 4, 21, 7, 21), "Gamma", None, "SUCCESS"),          # 분 단위 CSV 줄 + 초 단위 엑셀 줄
    ("2025-11-05 9:50", None, "Eps", None, "SUCCESS"),                                    # 같은 공정이 CSV 에 분 단위·초 단위로 두 번
    ("2025-11-05 09:50:19", None, "Eps", None, "SUCCESS"),
    ("2025-11-06 10:00:05", T(2025, 11, 6, 10, 0, 5), "Zeta 1", "Zeta 1 (renamed)", "SUCCESS"),   # 엑셀에서 이름을 고친 줄
    (None, T(2025, 11, 7, 11, 0, 10), "Eta", None, "SUCCESS"),                           # CSV 에 없는 엑셀 줄
    ("2025-11-08 13:20", None, "Kappa", None, "SUCCESS"),
    ("2025-11-08 13:40", None, "Lambda", None, "STOP"),                                    # 자기 파일 없음
    ("2025-12-16 1:59", None, "Mu", None, "SUCCESS"),                                      # 파일 이름에 공정 이름 없음
    ("2026-03-05 15:35:43", None, "Theta", None, "SUCCESS"),
    ("2026-03-05 15:43:30", None, "Iota", None, "SUCCESS"),
    ("2026-03-05 19:26:37", None, "Omicron", None, "SUCCESS"),                               # 초까지만 있는 이름
    ("2026-03-06 11:26:10", None, "Pi", None, "FAIL"),                                   # 끝에 _1
]
LEGACY_FILES = [
    "CH1_Alpha_20251031_083000.txt", "CH1_Beta_5W_20251031_095712.txt", "CH1_Delta_20251104_195532.txt", "CH1_Gamma_20251104_210719.txt",
    "CH1_Eps_20251105_095017.txt", "CH1_Zeta_1_20251106_100003_120.txt", "CH1_Eta_20251107_110008.txt", "CH1_Kappa_20251108_132011.txt",
    "CH1_20251216_015910.txt", "CH1_Theta_20260305_153540_790.txt", "CH1_Iota_20260305_154328_328.txt", "CH1_Omicron_20260305_192637.txt",
    "CH1_Pi_20260306_112610_1.txt",
]
# 줄 강조 표본(정상 공정에 나오는 이름=값·정지 낱말, WARN 으로 시작하는 오류 낱말 줄)
LEGACY_LINES = [
    "[2025-11-04 21:07:19] [CH1:Logger] 새 로그 파일 시작",
    "[2025-11-04 21:07:30] [CH1:PLC] poll ok plc_error=0, write_fail=0",
    "[2025-11-04 21:07:31] [CH1:Process] state stopped=False",
    "[2025-11-04 21:07:40] [CH1:Process] WARN: MFC 응답 오류 — 다시 시도",
    "[2025-11-04 21:07:41] [CH1:Process] ⚠ Reflected 경고: 12.0 W",
    "[2025-11-04 21:07:42] [CH1:Process] 압력 주의 구간",
    "[2025-11-04 21:07:50] [CH1:Process] [ERROR] RF 연결 실패",
    "[2025-11-04 21:17:19] [CH1:Camera] 카메라 녹화 정지",
    "[2025-11-04 21:17:19] [CH1:Process] 정지 신호 수신됨",
    "[2025-11-04 21:17:20] [CH1:Process] 공정 완료",
]


def make_legacy():
    """옛 기록 표본(legacy/) — root/ 의 CSV 머리 줄·첫 값 줄, 엑셀 머리 3줄·첫 값 줄을 본떠 시각·이름·결과만 바꾼다."""
    import csv
    from openpyxl import Workbook, load_workbook
    if LEG.exists():
        shutil.rmtree(LEG)
    with open(ROOT / "Sputter" / "Calib" / "Database" / "Ch1_log.csv", encoding="utf-8-sig", newline="") as f:
        rows = list(csv.reader(f))
    head, base = rows[0], rows[1]
    iT, iN, iR = head.index("Timestamp"), head.index("Process Name"), head.index("Result")
    out = LEG / "Sputter" / "Calib" / "Database" / "Ch1_log.csv"
    out.parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(head)
        for ts, _x, name, _xn, result in LEGACY_ROWS:
            if ts is None:
                continue
            r = list(base)
            r[iT], r[iN], r[iR] = ts, name, result
            w.writerow(r)
    wb0 = load_workbook(ROOT / "Process_log" / "CH1.xlsx")
    wb = Workbook()
    wb.remove(wb.active)
    for ws0 in wb0:
        ws = wb.create_sheet(ws0.title)
        for r in range(1, 4):
            for c in range(1, ws0.max_column + 1):
                ws.cell(r, c, ws0.cell(r, c).value)
        if ws0.title != "Main Process":
            continue
        names = [ws0.cell(2, c).value for c in range(1, ws0.max_column + 1)]
        cD, cN = names.index("날짜") + 1, names.index("Process Name") + 1
        k = 4
        for _ts, at, name, xname, _result in LEGACY_ROWS:
            if at is None:
                continue
            for c in range(1, ws0.max_column + 1):
                ws.cell(k, c, ws0.cell(4, c).value)
            ws.cell(k, cD, _dt.datetime(at.year, at.month, at.day, at.hour, at.minute, at.second)).number_format = "YYYY-MM-DD HH:MM:SS"
            ws.cell(k, cN, xname or name)
            k += 1
    out = LEG / "Process_log" / "CH1.xlsx"
    out.parent.mkdir(parents=True, exist_ok=True)
    wb.save(out)
    d = LEG / "Sputter" / "Logs" / "CH1&2" / "CH1"
    d.mkdir(parents=True, exist_ok=True)
    for name in LEGACY_FILES:
        body = LEGACY_LINES if "Gamma" in name else ["[CH1:Logger] 새 로그 파일 시작", "[CH1:Process] 공정 완료"]
        (d / name).write_bytes("".join(x + "\n" for x in body).encode("utf-8"))      # 줄 끝 LF(v1 과 같게 — OS 와 무관)
    (d / "CH1_Nu_0.5.txt").write_bytes("머리 없이 쓰인 줄\n[CH1:Process] 공정 완료\n".encode("utf-8"))   # 이름·머리 모두 시각 없음


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=str(HERE.parents[3] / "Chamber.Total_program"))
    ap.add_argument("--ref", default="origin/main")
    ap.add_argument("--legacy", action="store_true", help="legacy/ 만 다시 만든다(root/ 그대로)")
    a = ap.parse_args()
    if a.legacy:
        make_legacy()
        for f in sorted(LEG.rglob("*")):
            if f.is_file():
                print(f.relative_to(LEG), f.stat().st_size)
        return
    if ROOT.exists():
        shutil.rmtree(ROOT)
    tmp = Path(tempfile.mkdtemp(prefix="ch12-v1-"))
    sha = extract_v1(Path(a.repo), a.ref, tmp)
    sys.path.insert(0, str(tmp))
    stub_pyside()
    cfgc = importlib.import_module("lib.config_common")
    cfgc.LOCAL_FALLBACK_ROOT = tmp / "fallback"
    cfgc.DEV_MODE = False
    DL = importlib.import_module("controller.data_logger")
    GL = importlib.import_module("util.gdrive_logger")
    GL.datetime = FakeNow.datetime                       # 엑셀 PC 줄·끝 시각 줄의 datetime.now()(data_logger 는 그대로)
    csv_dir = ROOT / "Sputter" / "Calib" / "Database"
    xlsx_dir = ROOT / "Process_log"
    xlsx_dir.mkdir(parents=True, exist_ok=True)
    for ch, start, params, result, file_at, xlsx_at in RUNS:
        dl = DL.DataLogger(ch=ch, csv_dir=csv_dir, thickness_columns=(ch == 2))
        prm = dict(params, started_at=start, stopped=(result == "STOP"))
        dl.start_new_log_session(prm)
        dl.notify_shutter_open()
        for i in range(5):
            dl.log_mfc_flow("Ar", float(prm["Ar_flow"]) + 0.1 * i)
            if prm.get("O2_flow"):
                dl.log_mfc_flow("O2", float(prm["O2_flow"]))
            if prm.get("N2_flow"):
                dl.log_mfc_flow("N2", float(prm["N2_flow"]))
            dl.log_mfc_pressure(float(prm["working_pressure"]) + 0.01 * i)
            dl.log_ig_pressure(6.5e-6 + 1e-7 * i)
            if prm.get("use_rf_pulse"):
                dl.log_rfpulse_power(float(prm.get("rf_pulse_power", 100)) - 0.5, 1.5)
            if prm.get("use_dc_pulse"):
                dl.log_dcpulse_power(float(prm.get("dc_pulse_power", 50)), 350.0 + i, 0.25)
            if prm.get("use_rf_power"):
                dl.log_rf_power(float(prm.get("rf_power", 100)) - 1.0, 2.0)
            if prm.get("use_dc_power"):
                dl.log_dc_power(float(prm.get("dc_power", 100)), 400.0, 0.37)
        if ch == 2:
            dl.log_heater(25.0, None, None, False)
            dl.set_thickness_record({"end": "time", "final_nm": 12.34, "avg_rate": 0.0206})
        rows = None
        if result == "SUCCESS" and xlsx_at != "skip":
            if xlsx_at is not None:                       # 끝 시각으로 찍힌 줄(시작 시각 없이 now)
                dl._session_started_at = None
                FakeNow.at = xlsx_at
            rows = GL._build_data(ch, dl, "op", "Si wafer", "", None)
            dl._session_started_at = start
        dl.finalize_and_write_log(result == "SUCCESS")
        if rows is not None:
            GL._save_sync(ch, rows, xlsx_dir, 5, 20.0, False, "", tmp / "gfb", "Main Process", *GL._main_cols(ch, ch == 2))
        if file_at is not None:
            write_run_log(ch, params["process_name"], file_at, result, prm)
    for ch, end_at, files, sp in PCS:
        FakeNow.at = end_at
        GL.save_pc_only(ch, dict(sp, process_name="Plasma Cleaning", base_pressure=4.5e-6, avg_ar=float(sp["sp_ar"]) - 0.2,
                                 avg_pressure=float(sp["sp_pressure"]) + 0.05, avg_forp=float(sp["sp_power"]) - 1, avg_refp=1.1,
                                 avg_load=55.0, avg_tune=48.0), xlsx_dir)
        for at in files:
            write_pc_log(ch, at, sp)
    for ch, at in PC_OTHER_CH:
        write_pc_log(ch, at, dict(sp_power=100))
    (ROOT / "SOURCE.txt").write_text(f"Chamber.Total_program {a.ref} {sha} — scripts/fixtures/ch12-logs/make_fixture.py 로 만듦\n",
                                     encoding="utf-8")
    make_variants()
    make_legacy()
    shutil.rmtree(tmp, ignore_errors=True)
    for f in sorted(ROOT.rglob("*")):
        if f.is_file():
            print(f.relative_to(ROOT), f.stat().st_size)


if __name__ == "__main__":
    with contextlib.suppress(KeyboardInterrupt):
        main()
