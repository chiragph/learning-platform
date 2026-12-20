import { describe, expect, it } from 'vitest';
import { score, type Activity, type Course } from './score.js';
import { announcement } from './announcements.controller.js';
import { sharedName } from './board.controller.js';

describe('community rules', () => {
  it('accepts explicit profile names and rejects contact details or control characters', () => {
    expect(sharedName(null)).toBeNull();
    expect(sharedName('   Ada    Lovelace  ')).toBe('Ada Lovelace');
    expect(sharedName('आर्या')).toBe('आर्या');
    for (const input of [
      undefined,
      {},
      3,
      '',
      ' A ',
      'X'.repeat(41),
      'contact@example.test',
      'A\nB',
      'A\u202eB',
    ]) {
      expect(() => sharedName(input)).toThrow();
    }
  });
  it('counts stable activity references once and grants the course bonus only after review', () => {
    const types = ['theory', 'lab', 'quiz', 'workshop'] as const;
    const activities: Activity[] = types.map((type) => ({
      id: 'author-' + type,
      type,
      title: type,
      reference: { id: type, kind: type },
    }));
    const course: Course = {
      id: 'test',
      title: 'test',
      description: '',
      updatedAt: null,
      modules: [
        {
          id: 'unit',
          title: 'Unit',
          activities: [...activities, activities[2]],
        },
      ],
    };
    const progress = {
      lessons: ['unknown', 'theory', 'theory'],
      challenges: ['lab'],
      projects: ['workshop'],
      labChecks: { lab: { passed: true } },
      quizzes: { quiz: { best: 100 } },
    };
    expect(score([course], progress, new Set())).toMatchObject({
      xp: 70,
      finished: 0,
      completed: 3,
    });
    expect(score([course], progress, new Set(['workshop']))).toMatchObject({
      xp: 220,
      finished: 1,
      completed: 4,
    });
    progress.quizzes.quiz.best = 70;
    expect(score([course], progress, new Set())).toMatchObject({ xp: 60 });
    progress.quizzes.quiz.best = 69;
    progress.labChecks.lab.passed = false;
    expect(score([course], progress, new Set())).toMatchObject({ xp: 10 });
  });
  it('rejects unsafe images, invalid time windows and noninteger caps', () => {
    const body = {
      title: 'Hello',
      body: 'Message',
      startsAt: '2026-12-01T00:00:00Z',
      endsAt: null,
      maxViews: null,
    };
    expect(announcement(body)).toMatchObject({
      title: 'Hello',
      maxViews: null,
    });
    for (const override of [
      { endsAt: body.startsAt },
      { maxViews: 0 },
      { maxViews: 1.5 },
      { title: '  ' },
      { image: 'data:image/png;base64,PHN2Zz4=' },
      { image: 'https://example.test/image.png' },
    ]) {
      expect(() => announcement({ ...body, ...override })).toThrow();
    }
  });
});
