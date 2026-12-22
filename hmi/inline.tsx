// 노트북 로컬 화면 진입점 — 인라인 스퍼터(In-Line Sputter) v2 장비 화면(InlineDevice)을 local 모드로. scripts/hmi-build.mjs --target inline 이
// esbuild 로 묶어 In-Line-Sputter v2\hmi 에 넣는다(로컬 서버 v2/inline/local_server.py 가 정적 파일로 낸다 — 같은 주소의 /api/v1/*).
// 챔버12 진입점(hmi/ch12.tsx)과 같은 모양. 웹 앱(next build)에는 들어가지 않는다.
import { StrictMode, useRef } from "react";
import { createRoot } from "react-dom/client";
import { InlineDevice } from "@/components/ops2/inline/InlinePage";

function App() {
  const dirtyRef = useRef(false);                 // 로컬 화면에는 레시피 탭이 없다(InlineDevice 가 받는 자리만)
  return (
    <div className="mx-auto max-w-[1920px] space-y-3 p-3 sm:p-4">
      <InlineDevice equipment="local" mode="local" dirtyRef={dirtyRef} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
