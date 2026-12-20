import test from "node:test";
import assert from "node:assert/strict";
import { application, button, click, mount, React } from "./admin-test-helpers.mjs";

const entry = {
  alias: "Learner A0123456", rank: 1, xp: 170, finished: 1, mine: true, joined: true,
};

test("profile name stays private until shared and can be withdrawn", async () => {
  const app = application();
  const { Leaderboard } = app.load("app/components/community/leaderboard.tsx");
  const { StudentProfileProvider } = app.load("app/components/student/profile-provider.tsx");
  const changes = [];
  let displayName = null;
  app.setTransport(async (url, options) => {
    assert.equal(url, "/api/community/leaderboard");
    if (options.method === "PATCH") {
      const body = JSON.parse(options.body);
      changes.push(body);
      displayName = body.displayName;
    }
    const me = { ...entry, displayName };
    return Response.json({ enabled: true, entries: [me], total: 1, me });
  });
  const target = await mount(() => React.createElement(
    StudentProfileProvider, { studentId: "profile-test", displayName: "Asha Dev" },
    React.createElement(Leaderboard),
  ));
  const labels = () => [...target.node.querySelectorAll(".cm-podium bdi, tbody bdi")].map(el => el.textContent);
  try {
    assert.deepEqual(changes, []);
    assert.deepEqual(labels(), [entry.alias, entry.alias]);
    await click(button(target.node, "Share profile name"));
    assert.deepEqual(labels(), ["Asha Dev", "Asha Dev"]);
    await click(button(target.node, "Use alias"));
    assert.deepEqual(labels(), [entry.alias, entry.alias]);
    assert.deepEqual(changes, [{ displayName: "Asha Dev" }, { displayName: null }]);
  } finally { await target.close(); }
});

test("admin podium and table show shared names alongside aliases for private profiles", async () => {
  const app = application();
  const { Leaderboard } = app.load("app/components/community/leaderboard.tsx");
  const entries = [
    { ...entry, mine: false, displayName: "Asha Dev" },
    { ...entry, mine: false, alias: "Learner B0123456", displayName: null },
  ];
  app.setTransport(async () => Response.json({ enabled: true, entries, total: 2, me: null }));
  const target = await mount(() => React.createElement(Leaderboard, { admin: true }));
  try {
    for (const selector of [".cm-podium bdi", "tbody bdi"]) {
      assert.deepEqual([...target.node.querySelectorAll(selector)].map(el => el.textContent),
        ["Asha Dev", "Learner B0123456"]);
    }
    assert.equal(button(target.node, "Share profile name"), undefined);
  } finally { await target.close(); }
});
