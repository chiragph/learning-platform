// Run after build. All mutations are confined to a fresh, disposable schema.
// Never inherit the application's (possibly production) database for this test.
const input = process.env.TEST_DATABASE_URL;
const target = input && URL.canParse(input) ? new URL(input) : null;
if (
  !target ||
  !['postgres:', 'postgresql:'].includes(target.protocol) ||
  !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
  target.search ||
  target.hash
) {
  throw new Error(
    'Set TEST_DATABASE_URL to an isolated local PostgreSQL database without query parameters.',
  );
}
// Supertest's cookie jar uses plain HTTP. Production Secure cookies are checked separately.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = target.href;
process.env.FRONTEND_URL = 'http://localhost:3000';
process.env.FRONTEND_ORIGINS = '';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('../dist/generated/prisma/client.js');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { AppModule } = require('../dist/app.module.js');
const { PrismaService } = require('../dist/prisma/prisma.service.js');
const helpers = require('../dist/auth/password.js');
const { provisionInstructor } = require('../scripts/provision-instructor.cjs');
const schema = 'workflow_test_' + randomUUID().replaceAll('-', '');
const pg = new Client({ connectionString: process.env.DATABASE_URL });
let app,
  db,
  created = false;
// Exercise the upgrade on pre-existing records, then roll back the fixture so
// the same schema can also test concurrent initialization from empty tables.
async function checkLegacyMigration(sql) {
  const migrate = sql.replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '');
  await pg.query('BEGIN');
  try {
    const a = randomUUID(),
      b = randomUUID(),
      version = randomUUID();
    await pg.query(
      `INSERT INTO users (id,name,email,password_hash,role,updated_at)
      VALUES ($1,'A','a@example.test','unused','INSTRUCTOR',now()),
             ($2,'B','b@example.test','unused','INSTRUCTOR',now())`,
      [a, b],
    );
    await pg.query(
      'INSERT INTO learning_courses (id,"ownerId") VALUES (\'legacy\', $1)',
      [a],
    );
    await pg.query('SAVEPOINT orphan');
    await assert.rejects(pg.query(migrate), /without a workspace/);
    await pg.query('ROLLBACK TO orphan');
    const doc = { courses: [{ id: 'legacy', title: 'Saved work' }] };
    await pg.query(
      `INSERT INTO instructor_workspaces ("ownerId",revision,document,"updatedAt")
      VALUES ($1, 9, $2, now())`,
      [a, doc],
    );
    await pg.query('SAVEPOINT ambiguous');
    await pg.query(
      `INSERT INTO instructor_workspaces ("ownerId",document,"updatedAt")
      VALUES ($1, '{}', now())`,
      [b],
    );
    await assert.rejects(pg.query(migrate), /Multiple instructor workspaces/);
    await pg.query('ROLLBACK TO ambiguous');
    await pg.query(
      `INSERT INTO learning_publications (id,"courseId",document)
      VALUES ($1,'legacy',$2)`,
      [version, doc],
    );
    await pg.query('UPDATE learning_courses SET "liveVersionId" = $1', [
      version,
    ]);
    await pg.query(migrate);
    const result =
      await pg.query(`SELECT w."ownerId", w.revision, w.document, c."liveVersionId", p.document AS snapshot
      FROM instructor_workspaces w JOIN learning_courses c USING ("ownerId")
      JOIN learning_publications p ON c."liveVersionId" = p.id WHERE w."workspaceKey" = 'shared'`);
    assert.deepEqual(result.rows, [
      {
        ownerId: a,
        revision: 9,
        document: doc,
        liveVersionId: version,
        snapshot: doc,
      },
    ]);
    await assert.rejects(
      pg.query(
        `INSERT INTO instructor_workspaces ("ownerId",document,"updatedAt")
      VALUES ($1, '{}', now())`,
        [b],
      ),
      { code: '23505' },
    );
  } finally {
    await pg.query('ROLLBACK');
  }
  console.log(
    'PASS: upgrade preserves legacy data and rejects ambiguous or duplicate workspaces.',
  );
}
async function main() {
  await pg.connect();
  await pg.query('CREATE SCHEMA "' + schema + '"');
  created = true;
  await pg.query('SET search_path TO "' + schema + '"');
  for (const name of fs
    .readdirSync(path.join(__dirname, '../prisma/migrations'))
    .sort()) {
    const file = path.join(
      __dirname,
      '../prisma/migrations',
      name,
      'migration.sql',
    );
    if (!fs.existsSync(file)) continue;
    // The initial migration explicitly creates public. It is never needed here.
    const sql = fs
      .readFileSync(file, 'utf8')
      .replace('CREATE SCHEMA IF NOT EXISTS "public";', '');
    if (name === '20261218000000_shared_workspace') {
      await checkLegacyMigration(sql);
    }
    await pg.query(sql);
  }
  db = new PrismaClient({
    adapter: new PrismaPg(
      {
        connectionString: process.env.DATABASE_URL,
        // Raw reporting queries and Prisma models must resolve to the same test schema.
        options: '-c timezone=UTC -c search_path=' + schema,
      },
      { schema },
    ),
  });
  const [scope] = await db.$queryRaw`SELECT current_schema() AS name`;
  assert.equal(scope.name, schema);
  const password = randomUUID(),
    secondPassword = randomUUID();
  const firstEmail = 'first@example.test',
    secondEmail = 'second@example.test';
  assert.equal(
    await provisionInstructor(pg, password, helpers, firstEmail),
    'created',
  );
  assert.equal(
    await provisionInstructor(pg, secondPassword, helpers, secondEmail),
    'created',
  );
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue(db)
    .compile();
  app = module.createNestApplication();
  app.setGlobalPrefix('api');
  await app.init();
  const http = request(app.getHttpServer());
  async function auth(action, body) {
    const r = await http
      .post('/api/auth/' + action)
      .set('Origin', 'http://localhost:3000')
      .send(body);
    assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
    return r.headers['set-cookie']
      .map((cookie) => cookie.split(';')[0])
      .join('; ');
  }
  const [instructor, colleague, laptop] = await Promise.all([
    auth('login', { email: firstEmail, password }),
    auth('login', { email: secondEmail, password: secondPassword }),
    auth('login', { email: firstEmail, password }),
  ]);
  await http
    .post('/api/auth/login')
    .send({ email: secondEmail, password })
    .expect(401);
  assert.equal(
    await provisionInstructor(pg, password, helpers, firstEmail),
    'verified',
  );
  const student = await auth('register', {
    name: 'Student One',
    role: 'INSTRUCTOR',
    email: 'one@example.com',
    password,
  });
  const other = await auth('register', {
    name: 'Student Two',
    email: 'two@example.com',
    password,
  });
  async function api(cookie, method, url, body, status = 200) {
    let r = http[method]('/api/learning/' + url)
      .set('Cookie', cookie)
      .set('Origin', 'http://localhost:3000');
    if (body) r = r.send(body);
    r = await r;
    assert.equal(r.status, status, url + ': ' + JSON.stringify(r.body));
    return r.body;
  }
  await http.get('/api/learning/curriculum').expect(401);
  await api(student, 'get', 'instructor', null, 403);
  await api(instructor, 'get', 'progress', null, 403);
  for (const path of ['insights', 'submissions'])
    await api(student, 'get', 'instructor/' + path, null, 403);
  for (const path of ['commands', 'import-drafts', 'reviews'])
    await api(student, 'post', 'instructor/' + path, {}, 403);
  let [workspace, shared, device, catalog] = await Promise.all([
    api(instructor, 'get', 'instructor'),
    api(colleague, 'get', 'instructor'),
    api(laptop, 'get', 'instructor'),
    api(student, 'get', 'curriculum'),
  ]);
  assert.deepEqual(workspace, shared);
  assert.deepEqual(workspace, device);
  assert.equal(workspace.revision, 0);
  assert.equal(await db.instructorWorkspace.count(), 1);
  assert.equal(await db.learningCourse.count(), 3);
  assert.equal(await db.learningPublication.count(), 3);
  assert.deepEqual(catalog.courses.map((c) => c.id).sort(), [
    'css',
    'html',
    'javascript',
  ]);
  await http
    .post('/api/auth/logout?scope=instructor')
    .set('Cookie', laptop)
    .send({})
    .expect(200);
  await api(laptop, 'get', 'instructor', null, 401);
  for (const cookie of [instructor, colleague, student])
    await http.get('/api/auth/me').set('Cookie', cookie).expect(200);
  await http
    .post('/api/learning/instructor/commands')
    .set('Cookie', instructor)
    .set('Origin', 'https://untrusted.example')
    .send({})
    .expect(403);
  await api(
    instructor,
    'post',
    'instructor/import-drafts',
    { raw: '{broken' },
    400,
  );
  const domain = require('../domain/learning.cjs');
  const imported = domain.applyInstructorCommand(workspace.state, {
    type: 'course.create',
    id: 'browser-draft',
    fields: {
      title: 'Browser draft',
      description: 'Preserved authoring work',
      category: 'Web',
      difficulty: 'Beginner',
      duration: '1 hour',
      objectives: ['Preserve edits'],
      color: 'blue',
      icon: 'code',
    },
  }).state;
  workspace = await api(
    instructor,
    'post',
    'instructor/import-drafts',
    { raw: JSON.stringify(imported) },
    201,
  );
  assert.equal(
    workspace.state.courses.find((c) => c.id === 'browser-draft').status,
    'draft',
  );
  await api(
    instructor,
    'post',
    'instructor/import-drafts',
    { raw: JSON.stringify(imported) },
    409,
  );
  const original = await api(student, 'get', 'curriculum');
  assert.equal(original.courses.length, 3);
  assert.ok(
    original.courses.every((c) =>
      c.modules.every((m) =>
        m.activities.every(
          (a) =>
            a.type !== 'quiz' ||
            a.content.questions.every((q) => q.correctOptionId === null),
        ),
      ),
    ),
  );
  let revision = workspace.revision;
  async function command(command, actor = instructor) {
    const r = await api(
      actor,
      'post',
      'instructor/commands',
      { command, expectedRevision: revision },
      201,
    );
    revision = r.revision;
    return r;
  }
  const courseId = 'integration-course';
  await command({
    type: 'course.create',
    id: courseId,
    fields: {
      title: 'Integration course',
      description: 'Learning workflow',
      category: 'Testing',
      difficulty: 'Beginner',
      duration: '1 hour',
      objectives: ['Connect workflows'],
      color: 'blue',
      icon: 'code',
    },
  });
  const loaded = await api(colleague, 'get', 'instructor');
  assert.equal(loaded.revision, revision);
  assert.equal(
    loaded.state.courses.find((c) => c.id === courseId).title,
    'Integration course',
  );
  const moduleId = (
    await command(
      {
        type: 'module.create',
        courseId,
        title: 'First module',
        description: 'Learn and practice',
      },
      colleague,
    )
  ).id;
  const activityId = (
    await command({
      type: 'activity.create',
      courseId,
      moduleId,
      activityType: 'quiz',
      title: 'New quiz',
      description: 'Answer the question',
    })
  ).id;
  await command({
    type: 'quiz.save',
    courseId,
    moduleId,
    activityId,
    expectedUpdatedAt: null,
    expectedRevision: null,
    content: {
      title: 'New quiz',
      instructions: 'Choose the right answer',
      questions: [
        {
          id: 'q1',
          topic: 'Basics',
          prompt: 'Two plus two?',
          options: [
            { id: 'a', text: '4' },
            { id: 'b', text: '5' },
          ],
          correctOptionId: 'a',
          explanation: 'Two and two is four.',
          points: 2,
        },
      ],
    },
  });
  assert.equal((await api(student, 'get', 'curriculum')).courses.length, 3);
  await api(
    instructor,
    'post',
    'instructor/commands',
    {
      command: { type: 'course.status', courseId, status: 'published' },
      expectedRevision: 0,
    },
    409,
  );
  await command(
    { type: 'course.status', courseId, status: 'published' },
    colleague,
  );
  assert.equal((await api(instructor, 'get', 'instructor')).revision, revision);
  const course = (await api(student, 'get', 'curriculum')).courses.find(
    (c) => c.id === courseId,
  );
  assert.ok(course);
  await assert.rejects(
    db.learningPublication.update({
      where: { id: course.publicationId },
      data: { document: {} },
    }),
    /immutable/,
  );
  assert.equal(
    course.modules[0].activities[0].content.questions[0].correctOptionId,
    null,
  );
  let p = await api(student, 'get', 'progress');
  p.progress.quizzes.forged = {
    best: 100,
    latest: 100,
    attempts: 1,
    at: new Date().toISOString(),
  };
  p = await api(student, 'put', 'progress', {
    expectedRevision: p.revision,
    progress: p.progress,
  });
  assert.equal(p.progress.quizzes.forged, undefined);
  const payload = {
    activityId,
    publicationId: course.publicationId,
    requestKey: randomUUID(),
    answers: { q1: 0 },
  };
  const result = await api(student, 'post', 'quiz-attempts', payload, 201);
  assert.equal(result.attempt.percent, 100);
  assert.equal(result.progress.quizzes[activityId].attempts, 1);
  await api(student, 'post', 'quiz-attempts', payload, 201);
  assert.equal(
    (await api(student, 'get', 'progress')).progress.quizzes[activityId]
      .attempts,
    1,
  );
  await api(
    student,
    'post',
    'quiz-attempts',
    { ...payload, answers: { q1: 1 } },
    409,
  );
  assert.deepEqual((await api(other, 'get', 'progress')).progress.quizzes, {});
  assert.equal(
    (await api(instructor, 'get', 'instructor/insights')).courses.find(
      (c) => c.id === courseId,
    ).completed,
    1,
  );
  assert.deepEqual(
    await api(colleague, 'get', 'instructor/insights'),
    await api(instructor, 'get', 'instructor/insights'),
  );
  const independent = await api(
    other,
    'post',
    'quiz-attempts',
    { ...payload, answers: { q1: 1 } },
    201,
  );
  assert.equal(independent.attempt.percent, 0);
  assert.equal(await db.learningQuizAttempt.count(), 2);
  await command(
    { type: 'course.status', courseId, status: 'draft' },
    colleague,
  );
  assert.equal((await api(student, 'get', 'curriculum')).courses.length, 3);
  assert.equal(
    (await api(student, 'get', 'progress')).progress.quizzes[activityId].best,
    100,
  );
  await api(
    student,
    'post',
    'quiz-attempts',
    { ...payload, requestKey: randomUUID() },
    409,
  );
  await command({ type: 'course.status', courseId, status: 'published' });
  const current = (await api(student, 'get', 'curriculum')).courses.find(
    (c) => c.id === courseId,
  );
  assert.notEqual(current.publicationId, course.publicationId);
  assert.equal(await db.learningPublication.count({ where: { courseId } }), 2);
  assert.equal(
    (await api(student, 'post', 'quiz-attempts', payload, 201)).attempt.percent,
    100,
  );
  await api(
    student,
    'put',
    'progress',
    {
      progress: result.progress,
      expectedRevision: result.revision,
      publicationIds: { [courseId]: course.publicationId },
    },
    409,
  );
  const project = original.courses
    .flatMap((c) => c.modules.flatMap((m) => m.activities))
    .find((a) => a.type === 'workshop');
  const id = project.reference.id;
  p = await api(student, 'get', 'progress');
  p.progress.workshops[id] = {
    completedSteps: project.content.steps.map((s) => s.id),
    currentStep: project.content.steps[0].id,
    at: new Date().toISOString(),
  };
  p.progress.drafts['project-' + id] = {
    html: '<h1>Student work</h1>',
    css: '',
    javascript: '',
  };
  p.progress.projects.push(id);
  await api(student, 'put', 'progress', {
    progress: p.progress,
    expectedRevision: p.revision,
  });
  const submissions = await api(instructor, 'get', 'instructor/submissions');
  assert.equal(submissions.records.length, 1);
  const submission = submissions.records[0];
  assert.deepEqual(
    await api(colleague, 'get', 'instructor/submissions'),
    submissions,
  );
  assert.match(
    (
      await api(
        colleague,
        'get',
        'instructor/submissions/' + submission.id + '/code',
      )
    ).html,
    /Student work/,
  );
  assert.match(
    (
      await api(
        instructor,
        'get',
        'instructor/submissions/' + submission.id + '/code',
      )
    ).html,
    /Student work/,
  );
  await api(
    student,
    'get',
    'instructor/submissions/' + submission.id + '/code',
    null,
    403,
  );
  await api(
    instructor,
    'post',
    'instructor/reviews',
    {
      id: submission.id,
      status: 'in-review',
      feedback: 'Private draft',
      expectedRevision: 1,
    },
    201,
  );
  assert.equal(
    (await api(student, 'get', 'submissions')).records[0].feedback,
    '',
  );
  await api(
    colleague,
    'post',
    'instructor/reviews',
    {
      id: submission.id,
      status: 'reviewed',
      feedback: 'Stale review',
      expectedRevision: 1,
    },
    409,
  );
  await api(
    colleague,
    'post',
    'instructor/reviews',
    {
      id: submission.id,
      status: 'changes-requested',
      feedback: 'Please add a navigation link.',
      expectedRevision: 2,
    },
    201,
  );
  assert.match(
    (await api(student, 'get', 'submissions')).records[0].feedback,
    /navigation/,
  );
  assert.equal((await api(other, 'get', 'submissions')).records.length, 0);
  await api(other, 'post', 'submissions/resubmit', { id: submission.id }, 409);
  await api(
    student,
    'post',
    'submissions/resubmit',
    { id: submission.id },
    201,
  );
  assert.equal(
    (await api(instructor, 'get', 'instructor/submissions')).records[0].status,
    'pending',
  );
  await api(
    instructor,
    'post',
    'instructor/reviews',
    {
      id: submission.id,
      status: 'reviewed',
      feedback: 'Looks good.',
      expectedRevision: 4,
    },
    201,
  );
  assert.equal(
    (await api(student, 'get', 'submissions')).records[0].feedback,
    'Looks good.',
  );
  const race = await Promise.all(
    [instructor, colleague].map((cookie) =>
      http
        .post('/api/learning/instructor/commands')
        .set('Cookie', cookie)
        .send({
          command: { type: 'course.archive', courseId, archived: true },
          expectedRevision: revision,
        }),
    ),
  );
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]);
  revision++;
  assert.equal((await api(colleague, 'get', 'instructor')).revision, revision);
  assert.equal((await api(other, 'get', 'curriculum')).courses.length, 3);
  await command(
    { type: 'course.archive', courseId, archived: false },
    colleague,
  );
  assert.equal((await api(other, 'get', 'curriculum')).courses.length, 4);
  console.log(
    'PASS: shared initialization, multi-device login, collaboration, revision conflicts and history.',
  );
  // One browser cookie jar must carry both accounts, regardless of login order.
  for (const first of ['student', 'instructor']) {
    const browser = request.agent(app.getHttpServer());
    const emails = {
      student: 'one@example.com',
      instructor: firstEmail,
    };
    const second = first === 'student' ? 'instructor' : 'student';
    for (const role of [first, second]) {
      const login = await browser
        .post('/api/auth/login')
        .send({ email: emails[role], password })
        .expect(200);
      assert.ok(
        login.headers['set-cookie'].some(
          (c) =>
            c.startsWith('decode_' + role + '_session=') &&
            c.includes('HttpOnly'),
        ),
      );
    }
    for (const role of ['student', 'instructor']) {
      const me = await browser.get('/api/auth/me?scope=' + role).expect(200);
      assert.equal(me.body.user.email, emails[role]);
    }
    await browser.get('/api/learning/progress').expect(200);
    await browser.get('/api/learning/instructor').expect(200);
    await browser.get('/api/auth/me?scope=unknown').expect(400);
    await browser
      .post('/api/auth/logout?scope=' + first)
      .send({})
      .expect(200);
    const stillSignedIn = await browser
      .get('/api/auth/me?scope=' + second)
      .expect(200);
    assert.equal(stillSignedIn.body.user.email, emails[second]);
    await browser
      .get(
        second === 'student'
          ? '/api/learning/progress'
          : '/api/learning/instructor',
      )
      .expect(200);
    // A second logout in the cleared scope cannot revoke the surviving legacy alias.
    await browser
      .post('/api/auth/logout?scope=' + first)
      .send({})
      .expect(200);
    await browser.get('/api/auth/me?scope=' + second).expect(200);
    await browser
      .post('/api/auth/logout?scope=' + second)
      .send({})
      .expect(200);
    await browser.get('/api/auth/me?scope=student').expect(401);
    await browser.get('/api/auth/me?scope=instructor').expect(401);
  }
  await require('./community.integration.cjs')({db,http,auth,instructor});
  console.log(
    'PASS: concurrent instructor/student cookie jar, both login orders, scoped APIs and isolated logout.',
  );
  console.log(
    'PASS: authoring, draft isolation, publishing, grading, replay/conflicts, student isolation, dashboards, history, submissions and feedback.',
  );
}
main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (app) await app.close();
    if (db) await db.$disconnect();
    if (created) {
      await pg.query('ROLLBACK');
      if (!/^workflow_test_[a-f0-9]{32}$/.test(schema))
        throw new Error('Unsafe test schema');
      await pg.query('DROP SCHEMA "' + schema + '" CASCADE');
    }
    await pg.end();
  });
