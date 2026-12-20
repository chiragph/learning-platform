import { Prisma } from '../generated/prisma/client.js';
import { createHash } from 'node:crypto';
import type { PrismaService } from '../prisma/prisma.service.js';

export type Activity = {
  type: 'quiz' | 'lab' | 'theory' | 'workshop';
  id: string;
  title: string;
  reference: { id: string; kind: string };
};
export type Course = {
  id: string;
  title: string;
  description: string;
  updatedAt: string | null;
  modules: { id: string; title: string; activities: Activity[] }[];
};
type Progress = {
  lessons?: string[];
  challenges?: string[];
  projects?: string[];
  labChecks?: Record<string, { passed: boolean }>;
  quizzes?: Record<string, { best: number }>;
  visits?: { activityId: string }[];
};

type ScoreRow = {
  id: string;
  rankOptIn: boolean;
  displayName: string | null;
  updatedAt: Date | null;
  progress: Progress;
  reviewed: string[];
};

type Audience =
  | { kind: 'board'; viewerId?: string }
  | { kind: 'report'; studentId?: string; since?: Date };

// Keep private drafts, code, review text and quiz history out of aggregate reads.
// Only the viewer can get a private score on the student-facing board.
export function scoreInputs(db: PrismaService, audience: Audience) {
  const where =
    audience.kind === 'board'
      ? Prisma.sql`u.suspended_at IS NULL AND (u."rankOptIn" OR u.id=${audience.viewerId ?? null}::uuid)`
      : Prisma.sql`TRUE
      ${audience.studentId ? Prisma.sql`AND u.id = ${audience.studentId}::uuid` : Prisma.empty}
      ${audience.since ? Prisma.sql`AND p."updatedAt" >= ${audience.since}` : Prisma.empty}`;
  const visits =
    audience.kind === 'report'
      ? Prisma.sql`(SELECT jsonb_agg(jsonb_build_object('activityId',entry->'activityId'))
          FROM jsonb_array_elements(fields."visits") AS entry)`
      : Prisma.sql`NULL`;
  return db.$queryRaw<ScoreRow[]>`
    SELECT u.id,u."rankOptIn",p."updatedAt",
      ${audience.kind === 'board' ? Prisma.sql`CASE WHEN u."rankOptIn" THEN u.rank_display_name END` : Prisma.sql`NULL`} AS "displayName",
      jsonb_build_object(
        'lessons',fields."lessons",
        'projects',fields."projects",
        'challenges',fields."challenges",
        'visits',${visits},
        'quizzes',(SELECT jsonb_object_agg(key,jsonb_build_object('best',value->'best'))
          FROM jsonb_each(fields."quizzes")),
        'labChecks',(SELECT jsonb_object_agg(key,jsonb_build_object('passed',true))
          FROM jsonb_each(fields."labChecks") WHERE value->'passed'='true'::jsonb)
      ) AS progress,
      ARRAY(SELECT s."referenceId" FROM learning_submissions s
            WHERE s."studentId"=u.id AND s.status='reviewed') AS reviewed
    FROM users u LEFT JOIN learning_progress p ON p."studentId"=u.id
    LEFT JOIN LATERAL jsonb_to_record(p.document) AS fields(
      lessons jsonb,projects jsonb,challenges jsonb,visits jsonb,quizzes jsonb,"labChecks" jsonb
    ) ON TRUE
    WHERE u.role='STUDENT' AND ${where}`;
}

export function score(courses: Course[], p: Progress, reviewed: Set<string>) {
  const earned = new Map<string, number>();
  const visited = new Set(p.visits?.map((v) => v.activityId));
  let started = 0,
    finished = 0,
    lessons = 0,
    labs = 0;
  for (const course of courses) {
    let done = 0,
      seen = false;
    const activities = course.modules.flatMap((m) => m.activities);
    for (const a of activities) {
      const { id, kind } = a.reference,
        key = kind + ':' + id;
      if (visited.has(key)) seen = true;
      const best = p.quizzes?.[id]?.best ?? 0;
      let points = 0;
      switch (a.type) {
        case 'theory':
          if (p.lessons?.includes(id)) points = 10;
          break;
        case 'quiz':
          if (best >= 70) points = best === 100 ? 30 : 20;
          break;
        case 'lab':
          if (p.challenges?.includes(id) && p.labChecks?.[id]?.passed)
            points = 30;
          break;
        case 'workshop':
          if (p.projects?.includes(id) && reviewed.has(id)) points = 50;
          break;
      }
      if (points) {
        done++;
        if (!earned.has(key)) {
          if (a.type === 'theory') lessons++;
          if (a.type === 'lab') labs++;
          earned.set(key, points);
        }
      }
    }
    if (seen || done) started++;
    if (done && done === activities.length) finished++;
  }
  const xp = [...earned.values()].reduce((a, b) => a + b, 0) + 100 * finished;
  return { xp, started, finished, lessons, labs, completed: earned.size };
}

export async function standings(db: PrismaService, userId?: string) {
  const enabled = !!(
    await db.communitySettings.findUnique({ where: { id: 1 } })
  )?.enabled;
  if (!enabled && userId) {
    // Students can still withdraw consent while the board is paused.
    const member = await db.user.findFirst({
      where: { id: userId, rankOptIn: true },
      select: { rankDisplayName: true },
    });
    return {
      enabled,
      entries: [],
      me: null,
      total: 0,
      membership: member ? { displayName: member.rankDisplayName } : null,
    };
  }
  const [records, users] = await Promise.all([
    db.learningCourse.findMany({
      where: { archived: false, liveVersionId: { not: null } },
      select: { liveVersion: { select: { document: true } } },
    }),
    scoreInputs(db, { kind: 'board', viewerId: userId }),
  ]);
  const courses = records.map(
    (r) => r.liveVersion.document as unknown as Course,
  );
  const rows = users.map((u) => {
    const { xp, finished } = score(courses, u.progress, new Set(u.reviewed));
    const alias =
      'Learner ' +
      createHash('sha256').update(u.id).digest('hex').slice(0, 8).toUpperCase();
    return {
      alias,
      displayName: u.displayName,
      xp,
      finished,
      mine: u.id === userId,
      joined: u.rankOptIn,
      rank: null as number | null,
    };
  });
  const ranked = rows
    .filter((r) => r.joined && r.xp > 0)
    .sort((a, b) => b.xp - a.xp || a.alias.localeCompare(b.alias));
  ranked.forEach((r, i) => {
    r.rank = ranked[i - 1]?.xp === r.xp ? ranked[i - 1].rank : i + 1;
  });
  return {
    enabled,
    entries: ranked.slice(0, 50),
    me: rows.find((r) => r.mine) ?? null,
    total: ranked.length,
  };
}
