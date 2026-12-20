const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { hashPassword } = require('../dist/auth/password.js');

module.exports = async function communityChecks({
  db,
  http,
  auth,
  instructor,
}) {
  const password = randomUUID();
  const email = 'admin@example.test';
  const actor = await db.user.create({
    data: {
      email,
      name: 'Admin',
      role: 'ADMIN',
      passwordHash: await hashPassword(password),
    },
  });
  const admin = await auth('login', { email, password });
  const login = { email: 'reader@example.test', password };
  const first = await auth('register', {
    ...login,
    name: 'Reader',
    role: 'ADMIN',
  });
  const reader = await db.user.findUniqueOrThrow({
    where: { email: login.email },
  });
  assert.equal(reader.role, 'STUDENT');
  const get = (cookie, path) => http.get('/api/' + path).set('Cookie', cookie);
  const post = (cookie, path, data = {}) =>
    http
      .post('/api/' + path)
      .set('Cookie', cookie)
      .send(data);
  const patch = (cookie, path, data) =>
    http
      .patch('/api/' + path)
      .set('Cookie', cookie)
      .send(data);
  const notices = 'admin/announcements',
    inbox = 'community/announcements';
  await get(first, notices).expect(403);
  await get(instructor, 'admin/overview').expect(403);
  await get(admin, inbox).expect(403);
  await http.get('/api/admin/users').expect(401);
  await post(admin, notices).set('Origin', 'https://example.test').expect(403);
  await http
    .post('/api/admin/announcements')
    .set('Cookie', admin)
    .send('text')
    .expect(415);
  for (const path of [
    'account',
    'users',
    'users/' + reader.id,
    'instructors',
    'courses',
    'activity',
    'overview',
    'analytics',
    'settings',
    'filter-options',
  ]) {
    const response = await get(admin, 'admin/' + path).expect(200);
    assert.doesNotMatch(
      JSON.stringify(response.body),
      /passwordHash|tokenHash|correctOptionId|sessionId/,
    );
  }
  const readers = (
    await get(
      admin,
      'admin/users?role=STUDENT&search=readER&pageSize=1',
    ).expect(200)
  ).body;
  assert.equal(readers.total, 1);
  assert.equal(readers.items[0].id, reader.id);
  assert.equal(
    (await get(admin, 'admin/users?search=%25').expect(200)).body.total,
    0,
  );
  await get(admin, 'admin/users?pageSize=101').expect(400);
  assert.equal(
    (await get(admin, 'admin/analytics?courseId=not-a-course').expect(200)).body
      .learning.averageQuizScore,
    null,
  );
  const draft = {
    title: 'Test',
    body: 'Welcome',
    startsAt: new Date(0).toISOString(),
    endsAt: null,
    maxViews: 2,
  };
  await post(admin, notices, { ...draft, maxViews: 0 }).expect(400);
  await post(admin, notices, {
    ...draft,
    image: 'data:image/svg+xml;base64,dGVzdA==',
  }).expect(400);
  const png =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgQIAQreFLwAAAABJRU5ErkJggg==';
  const { body: item } = await post(admin, notices, {
    ...draft,
    image: png,
    alt: 'Example',
  }).expect(201);
  await get(first, inbox + '/' + item.id + '/image')
    .expect('Content-Type', /image\/png/)
    .expect(200);
  await post(admin, notices, {
    ...draft,
    endsAt: new Date(2000).toISOString(),
  }).expect(201);
  await post(admin, notices, {
    ...draft,
    startsAt: new Date(Date.now() + 86400000).toISOString(),
  }).expect(201);
  await patch(admin, notices + '/' + item.id, {
    ...draft,
    revision: 1,
    alt: 'Sample',
    body: 'Edited',
  }).expect(200);
  await patch(admin, notices + '/' + item.id, { ...draft, revision: 1 }).expect(
    409,
  );
  const arrivals = await Promise.all(
    [1, 2].map(() => post(first, inbox + '/arrival').expect(201)),
  );
  assert.deepEqual(
    arrivals.flatMap((r) => r.body).map((n) => n.body),
    ['Edited'],
  );
  const second = await auth('login', login);
  assert.equal(
    (await post(second, inbox + '/arrival').expect(201)).body.length,
    1,
  );
  const third = await auth('login', login);
  assert.equal(
    (await post(third, inbox + '/arrival').expect(201)).body.length,
    0,
  );
  assert.equal((await get(third, inbox).expect(200)).body.length, 1);
  await post(first, inbox + '/' + item.id + '/acknowledge').expect(201);
  assert.equal((await get(third, inbox)).body[0].acknowledged, true);
  await patch(admin, notices + '/' + item.id, {
    revision: 2,
    archived: true,
  }).expect(200);
  await get(first, inbox + '/' + item.id + '/image').expect(404);
  const board = 'community/leaderboard';
  assert.equal((await get(first, board).expect(200)).body.enabled, false);
  await patch(admin, 'admin/leaderboard', { enabled: true }).expect(200);
  const course = await db.learningCourse.findFirstOrThrow({
    where: { archived: false, liveVersionId: { not: null } },
    include: { liveVersion: true },
  });
  const lesson = course.liveVersion.document.modules
    .flatMap((m) => m.activities)
    .find((a) => a.type === 'theory');
  assert.ok(lesson);
  await db.learningProgress.create({
    data: {
      studentId: reader.id,
      document: {
        lessons: [lesson.reference.id, lesson.reference.id],
        drafts: { playground: { html: 'private-draft'.repeat(7500) } },
        quizHistory: { test: [{ answers: ['private-answer'] }] },
        visits: [
          {
            activityId: 'lesson:' + lesson.reference.id,
            detail: 'private-visit',
          },
        ],
        quizzes: { example: { best: 80, details: 'private-quiz' } },
        labChecks: { example: { passed: true, code: 'private-code' } },
      },
    },
  });
  const { scoreInputs } = require('../dist/community/score.js');
  const [report] = await scoreInputs(db, {
    kind: 'report',
    studentId: reader.id,
  });
  assert.equal(report.id, reader.id);
  assert.deepEqual(report.progress.visits, [
    { activityId: 'lesson:' + lesson.reference.id },
  ]);
  assert.deepEqual(report.progress.quizzes.example, { best: 80 });
  assert.deepEqual(report.progress.labChecks.example, { passed: true });
  assert.doesNotMatch(JSON.stringify(report), /private-|drafts|quizHistory/);
  assert.equal((await scoreInputs(db, { kind: 'board' })).length, 0);
  const before = (await get(first, board).expect(200)).body;
  assert.equal(before.me.xp, 10);
  assert.equal(before.total, 0);
  await patch(first, board, { displayName: 'Asha' }).expect(409);
  await patch(first, board, { joined: true, displayName: 'Asha' }).expect(400);
  const joined = (
    await patch(first, board, { joined: true, xp: 9999 }).expect(200)
  ).body;
  assert.equal(joined.entries[0].xp, 10);
  assert.equal(joined.me.rank, 1);
  assert.ok(
    !JSON.stringify(joined).includes(reader.id) &&
      !JSON.stringify(joined).includes(reader.email),
  );
  const adminBoard = (await get(admin, 'admin/leaderboard').expect(200)).body;
  assert.equal(adminBoard.total, 1);
  assert.equal(adminBoard.entries[0].alias, joined.me.alias);
  assert.equal(adminBoard.me, null);
  assert.equal(adminBoard.entries[0].displayName, null);
  assert.equal(joined.me.displayName, null);
  await patch(first, board, { displayName: login.email }).expect(400);
  const shared = (
    await patch(first, board, { displayName: '  Asha   Dev  ' }).expect(200)
  ).body;
  assert.equal(shared.me.displayName, 'Asha Dev');
  assert.equal(shared.entries[0].displayName, 'Asha Dev');
  assert.equal(shared.me.xp, joined.me.xp);
  assert.equal(shared.me.rank, joined.me.rank);
  const observer = await auth('register', {
    name: 'Observer',
    email: 'observer@example.test',
    password,
  });
  for (const [cookie, path] of [
    [observer, board],
    [admin, 'admin/leaderboard'],
  ]) {
    const result = (await get(cookie, path).expect(200)).body;
    assert.equal(result.entries[0].displayName, 'Asha Dev');
    assert.equal(result.entries[0].alias, joined.me.alias);
    assert.ok(
      !JSON.stringify(result).includes(reader.email) &&
        !JSON.stringify(result).includes(reader.id),
    );
  }
  await patch(first, board, { displayName: 'Asha D' }).expect(200);
  await patch(admin, 'admin/leaderboard', { enabled: false }).expect(200);
  const paused = (await get(first, board)).body;
  assert.equal(paused.membership.displayName, 'Asha D');
  assert.equal((await get(observer, board)).body.membership, null);
  await patch(first, board, { displayName: null }).expect(200);
  await patch(admin, 'admin/leaderboard', { enabled: true }).expect(200);
  assert.equal((await get(observer, board)).body.entries[0].displayName, null);
  await patch(first, board, { displayName: 'Asha' }).expect(200);
  await patch(first, board, { joined: false }).expect(200);
  assert.equal((await get(admin, 'admin/leaderboard')).body.total, 0);
  await patch(first, board, { joined: true }).expect(200);
  assert.equal(
    (await get(admin, 'admin/leaderboard')).body.entries[0].displayName,
    null,
  );
  const coursePath = 'admin/courses/' + course.id + '/archive';
  for (const archived of [true, false]) {
    await patch(admin, coursePath, { archived, reason: 'Test course' }).expect(
      200,
    );
    assert.equal((await get(first, board)).body.me.xp, archived ? 0 : 10);
  }
  const suspend = { status: 'suspended', reason: 'Test status change' };
  await patch(admin, 'admin/users/' + actor.id + '/status', suspend).expect(
    409,
  );
  await patch(admin, 'admin/users/' + reader.id + '/status', suspend).expect(
    200,
  );
  await get(first, board).expect(401);
  await post(first, 'auth/login', login).expect(401);
  assert.equal((await get(admin, 'admin/leaderboard')).body.total, 0);
  await patch(admin, 'admin/users/' + reader.id + '/status', {
    ...suspend,
    status: 'active',
  }).expect(200);
  await get(first, board).expect(401);
  console.log(
    'PASS: role boundaries, scheduled notices, view limits, image access, ranking, archive and suspension.',
  );
};
