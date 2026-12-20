import { Prisma } from '../generated/prisma/client.js';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdminGuard, type Verified } from './access.js';
import { text } from './announcements.controller.js';
import { score, scoreInputs, type Course } from './score.js';
const domain = require('../../domain/learning.cjs');
type Filters = Record<string, string>;
const person = { id: true, name: true, email: true } as const;
const fields = {
  ...person,
  role: true,
  suspendedAt: true,
  createdAt: true,
} as const;
const user = ({
  suspendedAt,
  ...u
}: {
  id: string;
  name: string;
  email: string;
  role: string;
  suspendedAt: Date | null;
  createdAt: Date;
}) => ({
  ...u,
  status: suspendedAt ? 'suspended' : 'active',
});
function pagination(q: Filters) {
  const page = Number(q.page ?? 1),
    pageSize = Number(q.pageSize ?? 20);
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  )
    throw new BadRequestException();
  const skip = (page - 1) * pageSize;
  if (!Number.isSafeInteger(skip)) throw new BadRequestException();
  return { page, pageSize, skip };
}
function page<T>(items: T[], q: Filters) {
  const { page, pageSize, skip } = pagination(q);
  return {
    page,
    pageSize,
    total: items.length,
    items: items.slice(skip, skip + pageSize),
  };
}
const matches = (q: Filters, ...values: string[]) =>
  !q.search ||
  values.join(' ').toLowerCase().includes(String(q.search).toLowerCase());
function reason(body: { reason: string }) {
  const s = text(body.reason, 500);
  if (s.length < 5) throw new BadRequestException();
  return s;
}
function series(dates: Date[]) {
  const counts = new Map<string, number>();
  for (const day of dates.map((d) => d.toISOString().slice(0, 10)).sort())
    counts.set(day, (counts.get(day) ?? 0) + 1);
  return [...counts].map(([date, value]) => ({ date, value }));
}
const rate = (done: number, total: number) =>
  total ? Math.round((100 * done) / total) : null;

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminController {
  constructor(@Inject(PrismaService) readonly db: PrismaService) {}

  @Get('settings') settings() {
    return {
      uploadLimitBytes: 512000,
      accountPolicy:
        'Public signup creates students. Admin and instructor access requires explicit provisioning.',
    };
  }
  @Get('account') async account(@Req() req: Verified) {
    return {
      user: user(
        await this.db.user.findUniqueOrThrow({
          where: { id: req.account.user.id },
          select: fields,
        }),
      ),
      capabilities: { editName: true },
    };
  }
  @Patch('account') async rename(
    @Req() req: Verified,
    @Body('name') value: unknown,
  ) {
    const id = req.account.user.id,
      name = text(value, 100);
    if (name.length < 2) throw new BadRequestException();
    await this.db.$transaction([
      this.db.user.update({ where: { id }, data: { name }, select: person }),
      this.db.adminEvent.create({
        data: {
          actorId: id,
          type: 'settings.changed',
          targetId: id,
          label: name,
          kind: 'user',
          description: 'Updated profile name',
        },
      }),
    ]);
    return this.account(req);
  }
  private peopleFilter(q: Filters): Prisma.UserWhereInput {
    const where: Prisma.UserWhereInput = {};
    if (q.status === 'unknown') return { id: { in: [] } };
    if (q.status === 'active') where.suspendedAt = null;
    else if (q.status === 'suspended') where.suspendedAt = { not: null };
    else if (q.status) throw new BadRequestException();
    if (q.role === 'STUDENT' || q.role === 'INSTRUCTOR' || q.role === 'ADMIN')
      where.role = q.role;
    else if (q.role) throw new BadRequestException();
    if (q.search) {
      // Match literal characters in PostgreSQL's case-insensitive substring search.
      const contains = text(q.search, 254).replace(/[\\_%]/g, '\\$&');
      where.OR = [
        { name: { contains, mode: 'insensitive' } },
        { email: { contains, mode: 'insensitive' } },
      ];
    }
    return where;
  }
  private peopleOrder(q: Filters): Prisma.UserOrderByWithRelationInput[] {
    return [
      q.sort === 'name:asc'
        ? { name: 'asc' }
        : q.sort === 'name:desc'
          ? { name: 'desc' }
          : { createdAt: q.sort === 'createdAt:asc' ? 'asc' : 'desc' },
      { id: 'asc' },
    ];
  }
  private async people(q: Filters) {
    return (
      await this.db.user.findMany({
        where: this.peopleFilter(q),
        select: fields,
        orderBy: this.peopleOrder(q),
      })
    ).map(user);
  }
  @Get('users') async users(@Query() q: Filters) {
    const { page, pageSize, skip } = pagination(q);
    const where = this.peopleFilter(q);
    const [total, records] = await this.db.$transaction([
      this.db.user.count({ where }),
      this.db.user.findMany({
        where,
        select: fields,
        orderBy: this.peopleOrder(q),
        skip,
        take: pageSize,
      }),
    ]);
    return { page, pageSize, total, items: records.map(user) };
  }
  @Get('users/:id') async detail(@Param('id', ParseUUIDPipe) id: string) {
    const record = await this.db.user.findUnique({
      where: { id },
      select: fields,
    });
    if (!record) throw new NotFoundException();
    const stats =
      record.role === 'STUDENT'
        ? (await this.stats(await this.catalog({}), id))[0]
        : null;
    return {
      ...user(record),
      participation: {
        courses: stats?.started ?? null,
        completedCourses: stats?.finished ?? null,
        completedActivities: stats?.completed ?? null,
        completionRate: stats ? rate(stats.finished, stats.started) : null,
      },
      capabilities: { changeStatus: record.role !== 'ADMIN' },
    };
  }
  @Patch('users/:id/status') async status(
    @Req() req: Verified,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { status: string; reason: string },
  ) {
    if (!['active', 'suspended'].includes(body?.status))
      throw new BadRequestException();
    const suspend = body.status === 'suspended',
      description = reason(body);
    await this.db.$transaction(async (tx) => {
      const record = await tx.user.findUnique({
        where: { id },
        select: fields,
      });
      if (
        !record ||
        record.role === 'ADMIN' ||
        !!record.suspendedAt === suspend
      )
        throw new ConflictException();
      const updated = await tx.user.updateMany({
        where: { id, role: record.role, suspendedAt: record.suspendedAt },
        data: { suspendedAt: suspend ? new Date() : null },
      });
      if (!updated.count) throw new ConflictException();
      if (suspend)
        await tx.session.updateMany({
          where: { userId: id, expiresAt: { gt: new Date() } },
          data: { expiresAt: new Date() },
        });
      await tx.adminEvent.create({
        data: {
          actorId: req.account.user.id,
          type: suspend ? 'account.suspended' : 'account.reactivated',
          targetId: id,
          kind: 'user',
          label: record.name,
          description,
        },
      });
    });
    return this.detail(id);
  }

  private async catalog(q: Filters) {
    const [workspace, records] = await Promise.all([
      this.db.instructorWorkspace.findUnique({
        where: { workspaceKey: 'shared' },
        select: { document: true },
      }),
      this.db.learningCourse.findMany({
        select: {
          id: true,
          createdBy: { select: person },
          archived: true,
          liveVersion: { select: { createdAt: true, document: true } },
        },
      }),
    ]);
    const drafts =
      (workspace?.document as unknown as { courses: Course[] })?.courses ?? [];
    return drafts.flatMap((c) => {
      const record = records.find((r) => r.id === c.id);
      if (!record) return [];
      const status = record.archived
        ? 'archived'
        : record.liveVersion
          ? 'published'
          : 'draft';
      if (
        (q.status && status !== q.status) ||
        (q.instructorId && q.instructorId !== record.createdBy.id) ||
        (q.courseId && c.id !== q.courseId) ||
        !matches(q, c.title, c.description)
      )
        return [];
      const modules = c.modules.map((m) => ({
        id: m.id,
        title: m.title,
        activities: m.activities.map(({ id, title, type }) => ({
          id,
          title,
          type,
        })),
      }));
      const summary = {
        id: c.id,
        title: c.title,
        description: c.description ?? '',
        status,
        instructor: record.createdBy,
        updatedAt: c.updatedAt ?? null,
        publishedAt: record.liveVersion?.createdAt ?? null,
        moduleCount: modules.length,
        activityCount: modules.reduce((n, m) => n + m.activities.length, 0),
      };
      return [
        {
          summary,
          modules,
          live:
            status === 'published'
              ? (record.liveVersion.document as unknown as Course)
              : null,
        },
      ];
    });
  }
  private async stats(
    catalog: { live: Course | null }[],
    studentId?: string,
    since?: Date,
  ) {
    const courses = catalog.flatMap((c) => (c.live ? [c.live] : []));
    const rows = await scoreInputs(this.db, {
      kind: 'report',
      studentId,
      since,
    });
    return rows.map((u) => ({
      ...score(courses, u.progress, new Set(u.reviewed)),
      updatedAt: u.updatedAt,
    }));
  }
  @Get('courses') async courses(@Query() q: Filters) {
    return page(
      (await this.catalog(q)).map((c) => c.summary),
      q,
    );
  }
  @Get('courses/:id') async course(@Param('id') id: string) {
    const [item] = await this.catalog({ courseId: id });
    if (!item) throw new NotFoundException();
    const stats = await this.stats([item]),
      learners = stats.filter((s) => s.started).length,
      completed = stats.filter((s) => s.finished).length;
    const archived = item.summary.status === 'archived';
    return {
      ...item.summary,
      modules: item.modules,
      participation: {
        learners,
        completed,
        completionRate: rate(completed, learners),
      },
      capabilities: { archive: !archived, restore: archived },
    };
  }
  @Patch('courses/:id/archive') async archive(
    @Req() req: Verified,
    @Param('id') courseId: string,
    @Body() body: { archived: boolean; reason: string },
  ) {
    if (typeof body?.archived !== 'boolean') throw new BadRequestException();
    const { archived } = body,
      description = reason(body);
    await this.db.$transaction(async (tx) => {
      const workspaceKey = 'shared';
      const row = await tx.instructorWorkspace.findUnique({
        where: { workspaceKey },
      });
      const course = (row?.document as any)?.courses.find(
        (c) => c.id === courseId,
      );
      if (!course || !!course.archived === archived)
        throw new ConflictException();
      const { state } = domain.applyInstructorCommand(row.document, {
        type: 'course.archive',
        courseId,
        archived,
      });
      const changed = await tx.instructorWorkspace.updateMany({
        where: { workspaceKey, revision: row.revision },
        data: { revision: { increment: 1 }, document: state },
      });
      if (!changed.count) throw new ConflictException();
      await tx.learningCourse.update({
        where: { id: courseId },
        data: { archived },
      });
      await tx.adminEvent.create({
        data: {
          actorId: req.account.user.id,
          type: archived ? 'course.archived' : 'course.restored',
          targetId: courseId,
          label: course.title,
          kind: 'course',
          description,
        },
      });
    });
    return this.course(courseId);
  }
  private async teaching(q: Filters) {
    const [people, catalog] = await Promise.all([
      this.people({ ...q, role: 'INSTRUCTOR' }),
      this.catalog({}),
    ]);
    return people.map((u) => {
      const courses = catalog
        .filter((c) => c.summary.instructor.id === u.id)
        .map((c) => c.summary);
      return {
        ...u,
        courses,
        publishedCourses: courses.filter((c) => c.status === 'published')
          .length,
        draftCourses: courses.filter((c) => c.status === 'draft').length,
        activeStudents: null,
      };
    });
  }
  @Get('instructors') async instructors(@Query() q: Filters) {
    return page(await this.teaching(q), q);
  }
  @Get('instructors/:id') async instructor(
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const item = (await this.teaching({})).find((u) => u.id === id);
    if (!item) throw new NotFoundException();
    return {
      ...item,
      recentPublications: item.courses
        .filter((c) => c.publishedAt)
        .map((c) => ({
          courseId: c.id,
          title: c.title,
          publishedAt: c.publishedAt,
        }))
        .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime()),
    };
  }
  @Get('filter-options') async options() {
    return {
      courses: (await this.catalog({})).map(({ summary: c }) => ({
        id: c.id,
        label: c.title,
      })),
      instructors: (await this.people({ role: 'INSTRUCTOR' })).map((u) => ({
        id: u.id,
        label: u.name,
      })),
    };
  }

  @Get('activity') async activity(@Query() q: Filters) {
    const logs = await this.db.adminEvent.findMany({
      include: { actor: { select: person } },
      orderBy: { createdAt: 'desc' },
    });
    const entries = logs.map(
      ({ id, type, actor, targetId, label, kind, description, createdAt }) => ({
        id,
        type,
        actor,
        target: { id: targetId, label, kind },
        description,
        createdAt,
      }),
    );
    const accounts = await this.db.user.findMany({
      select: { id: true, name: true, createdAt: true },
    });
    for (const { id, name, createdAt } of accounts)
      entries.push({
        id: 'signup-' + id,
        type: 'user.registered',
        actor: null,
        target: { id, label: name, kind: 'user' },
        description: 'Account created',
        createdAt,
      });
    const versions = await this.db.learningPublication.findMany({
      select: { id: true, courseId: true, createdAt: true },
    });
    const names = new Map(
      (await this.catalog({})).map((c) => [c.summary.id, c.summary.title]),
    );
    for (const { id, courseId, createdAt } of versions)
      entries.push({
        id,
        type: 'course.published',
        actor: null,
        target: {
          id: courseId,
          label: names.get(courseId) ?? courseId,
          kind: 'course',
        },
        description: 'Course published',
        createdAt,
      });
    return page(
      entries
        .filter(
          (e) =>
            (!q.type || e.type === q.type) &&
            (!q.from || e.createdAt >= new Date(q.from)) &&
            (!q.to ||
              e.createdAt <=
                new Date(
                  q.to.length === 10 ? q.to + 'T23:59:59.999Z' : q.to,
                )) &&
            matches(q, e.actor?.name, e.description, e.target.label, e.type),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
      q,
    );
  }

  private async report(q: Filters) {
    const days = { '7d': 7, '30d': 30, '90d': 90, all: 0 }[q.period ?? '30d'];
    if (typeof days !== 'number') throw new BadRequestException();
    const since = new Date(days ? Date.now() - days * 86400000 : 0);
    const [users, catalog] = await Promise.all([
      this.db.user.findMany({ select: { createdAt: true, role: true } }),
      this.catalog(q),
    ]);
    const stats = (await this.stats(catalog, undefined, since)).filter(
      (s) => s.started > 0 && s.updatedAt >= since,
    );
    const sum = (key: 'started' | 'finished' | 'labs' | 'lessons') =>
      stats.reduce((n, s) => n + s[key], 0);
    const roles = ['STUDENT', 'INSTRUCTOR', 'ADMIN'].map((role) => ({
      role,
      count: users.filter((u) => u.role === role).length,
    }));
    const registrations = series(
      users.filter((u) => u.createdAt >= since).map((u) => u.createdAt),
    );
    return {
      generatedAt: new Date(),
      since,
      roles,
      catalog,
      registrations,
      stats,
      sum,
      completionRate: rate(sum('finished'), sum('started')),
    };
  }
  @Get('overview') async overview(@Query() q: Filters) {
    const {
      generatedAt,
      since,
      roles,
      catalog,
      registrations,
      stats,
      completionRate,
    } = await this.report(q);
    const courseDistribution = ['published', 'draft', 'archived'].map(
      (status) => ({
        status,
        count: catalog.filter((c) => c.summary.status === status).length,
      }),
    );
    return {
      generatedAt,
      metrics: {
        students: roles[0].count,
        instructors: roles[1].count,
        courses: catalog.length,
        publishedCourses: courseDistribution[0].count,
        activeLearners: stats.length,
        completionRate,
      },
      registrations,
      learningActivity: series(stats.map((s) => s.updatedAt)),
      courseDistribution,
      recentActivity: (
        await this.activity({ from: since.toISOString(), pageSize: '6' })
      ).items,
    };
  }
  @Get('analytics') async analytics(@Query() q: Filters) {
    const {
      generatedAt,
      since,
      roles,
      catalog,
      registrations,
      stats,
      sum,
      completionRate,
    } = await this.report(q);
    const courseId = { in: catalog.map((c) => c.summary.id) },
      createdAt = { gte: since };
    // Calculate the mean in PostgreSQL. Attempt results also contain answer keys.
    const [submissions, averages] = await Promise.all([
      this.db.learningSubmission.groupBy({
        by: ['status'],
        where: { courseId, createdAt },
        _count: { _all: true },
      }),
      courseId.in.length
        ? this.db.$queryRaw<{ average: number | null }[]>`
        SELECT ROUND(AVG((attempt.result->>'percent')::numeric))::int AS average
        FROM learning_quiz_attempts attempt
        JOIN learning_publications publication ON publication.id=attempt."publicationId"
        WHERE publication."courseId" IN (${Prisma.join(courseId.in)})
          AND attempt."createdAt" >= ${since}
          AND jsonb_typeof(attempt.result->'percent')='number'`
        : [],
    ]);
    const count = (status: string) =>
      submissions.find((s) => s.status === status)?._count._all ?? 0;
    return {
      generatedAt,
      users: { byRole: roles, active: stats.length, registrations },
      learning: {
        participants: stats.length,
        lessonsCompleted: sum('lessons'),
        labsCompleted: sum('labs'),
        courseCompletionRate: completionRate,
        averageQuizScore: averages[0]?.average ?? null,
        activity: series(stats.map((s) => s.updatedAt)),
      },
      workshops: {
        total: submissions.reduce((n, row) => n + row._count._all, 0),
        pending: count('pending') + count('in-review'),
        approved: count('reviewed'),
        changesRequested: count('changes-requested'),
      },
    };
  }
}
