-- 챔버12(CH1&2) 로그 파일 비고 — 표 하나 추가만(기존 표·열은 바꾸거나 지우지 않는다). prisma/sql/ops2.sql·ops2-ch12.sql 다음에.
-- prisma/schema.prisma 의 Ops2Ch12Note 와 같다. 다시 실행해도 된다(IF NOT EXISTS).
-- 운영 DB 에는 이 기능을 배포하기 전에 한 번 실행한다(DBeaver). 실행 전에도 로그 목록·상세·내려받기는 그대로이고 비고만 '사용할 수 없음'.

BEGIN;

-- 공정 하나에 비고 하나. key = 줄 키 'r:{ch1|ch2|pc1|pc2}@{줄 시작 시각}'(요약 줄이 있는 공정 — 줄 키 먼저) 또는
-- 파일 키 'f:{상세 파일 id}'(요약 줄 없이 상세 파일만 있는 공정). 주인 찾기 규칙은 lib/ops2/ch12/logfiles/core.ts noteOwner
CREATE TABLE IF NOT EXISTS "process"."ops2_ch12_note" (
    "key" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops2_ch12_note_pkey" PRIMARY KEY ("key")
);

COMMIT;
