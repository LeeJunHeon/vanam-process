-- 인라인 스퍼터(In-Line Sputter, SNTEK 12-SN-045) v2 장비 연결(ops2) — 추가만(기존 표·열은 바꾸거나 지우지 않는다).
-- prisma/sql/ops2.sql → prisma/sql/ops2-ch12.sql 을 먼저 실행한 뒤에(구역별 공정 기록이 챔버12 가 더한 ops2_run.chamber 열과 그 색인을 쓴다).
-- 새 표·열은 없다: 구역(ll·pc·auto)은 ops2_run.chamber, 레시피는 ops2_recipe(kind 'inline'), 묶음은 ops2_web_schema 그대로.
-- 다시 실행해도 된다(ON CONFLICT DO NOTHING). 운영 DB 에는 인라인 배포 직전에 한 번 실행한다(DBeaver).
-- 시험 장비 INLINE-SIM 은 prisma/sql/ops2-local-test.sql(로컬 DB 전용).

BEGIN;

-- 장비 등록(운영 장비 INLINE). token_hash 는 비워 둔다(비어 있으면 그 장비의 연결은 모두 401) —
-- node scripts/ops2-token.mjs INLINE 이 보여 주는 UPDATE 로 넣는다.
INSERT INTO "process"."ops2_device" ("equipment", "label") VALUES
    ('INLINE', 'In-Line Sputter')
ON CONFLICT ("equipment") DO NOTHING;

COMMIT;
