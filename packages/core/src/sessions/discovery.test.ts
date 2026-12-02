import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { fakeHarness } from "../harness/fake.ts";
import { titleFromPrompt } from "../launch/service.ts";
import { createSessionsService } from "./service.ts";
import { PROJECT, setup } from "./test-setup.ts";

const BEFORE = "2026-10-17T11:00:00.000Z";
const BASELINE = "2026-10-17T12:00:00.000Z";
const LATER = "2026-10-17T13:00:00.000Z";
const LATEST = "2026-10-17T14:00:00.000Z";

test("the initial discovery pass starts without waiting for its first polling interval", async () => {
  const s = setup({ projectsRescanMs: 60_000 });
  try {
    s.harness.seed({ sessionId: "external", cwd: s.projectPath, updatedAt: BEFORE });
    assert.equal(s.sessions.get("external"), null);
    await setImmediate();
    assert.equal(s.sessions.get("external")?.activityAt, null);
    assert.equal(s.sessions.get("external")?.lastRunAt, BEFORE);
  } finally {
    await s.sessions.close();
    s.services.library.close();
    s.deps.db.close();
  }
});

test("discovery retains the first baseline through a failing scan and service restart", async t => {
  const s = setup();
  let sessions = s.sessions;
  try {
    s.deps.now = () => new Date(BASELINE);
    const list = s.harness.list;
    s.harness.list = async () => { throw new Error("temporarily unavailable"); };
    const log = t.mock.method(console, "error", () => {});
    assert.equal(await sessions.discover(PROJECT), 0);
    assert.equal(log.mock.callCount(), 1);
    await sessions.close();

    s.deps.now = () => new Date(LATEST);
    s.harness.list = list;
    s.harness.seed({ sessionId: "historical", cwd: s.projectPath, updatedAt: BEFORE });
    s.harness.seed({ sessionId: "new-work", cwd: s.projectPath, updatedAt: LATER });
    s.harness.seed({ sessionId: "undated", cwd: s.projectPath, updatedAt: "unknown" });
    sessions = s.services.sessions = createSessionsService(s.deps, s.services);
    assert.equal(await sessions.discover(PROJECT), 3);
    assert.equal(sessions.get("historical")?.activityAt, null);
    assert.equal(sessions.get("historical")?.updatedAt, BEFORE);
    assert.equal(sessions.get("new-work")?.activityAt, LATER);
    assert.equal(sessions.get("undated")?.activityAt, null);
  } finally {
    await sessions.close();
    s.services.library.close();
    s.deps.db.close();
  }
});

test("a generated title replaces the launch placeholder but never a chosen title", async () => {
  const s = setup();
  try {
    const launched = await s.sessions.start({ project: PROJECT, prompt: { text: "Fix the login redirect" } });
    assert.match(launched.title, /^New session · /);
    await s.harness.rename(launched.id, "Fix the login redirect");
    s.harness.seed({ sessionId: "placeholder", cwd: s.projectPath, title: "New session · Dec 1, 2:32 PM", updatedAt: BEFORE });
    s.harness.seed({ sessionId: "chosen", cwd: s.projectPath, title: "My own title", updatedAt: BEFORE });
    await s.sessions.discover(PROJECT);
    s.harness.seed({ sessionId: "placeholder", cwd: s.projectPath, title: "Generated name", updatedAt: LATER });
    s.harness.seed({ sessionId: "chosen", cwd: s.projectPath, title: "Generated name", updatedAt: LATER });
    await s.sessions.discover(PROJECT);
    assert.equal(s.sessions.get("placeholder")?.title, "Generated name");
    assert.equal(s.sessions.get(launched.id)?.title, launched.title);
    await s.harness.rename(launched.id, "Generated for launch");
    await s.sessions.discover(PROJECT);
    assert.equal(s.sessions.get(launched.id)?.title, "Generated for launch");
    assert.equal(s.sessions.get("chosen")?.title, "My own title");
  } finally {
    await s.sessions.close();
    s.deps.db.close();
  }
});

test("a generated title keeps the timestamps and later native activity can surface", async () => {
  const s = setup();
  try {
    s.deps.now = () => new Date(BASELINE);
    s.harness.seed({ sessionId: "external", cwd: s.projectPath, title: "Untitled session", updatedAt: BEFORE });
    await s.sessions.discover(PROJECT);

    s.deps.now = () => new Date(LATEST);
    s.harness.seed({ sessionId: "external", cwd: s.projectPath, title: "A generated title", updatedAt: LATER });
    await s.sessions.discover(PROJECT);
    assert.equal(s.sessions.get("external")?.title, "A generated title");
    assert.equal(s.sessions.get("external")?.updatedAt, BEFORE);
    assert.equal(s.sessions.get("external")?.activityAt, null);
    await s.sessions.discover(PROJECT);
    assert.equal(s.sessions.get("external")?.activityAt, null);

    s.harness.seed({ sessionId: "external", cwd: s.projectPath, title: "A generated title", updatedAt: LATEST });
    await s.sessions.discover(PROJECT);
    assert.equal(s.sessions.get("external")?.activityAt, LATEST);
    assert.equal(s.sessions.get("external")?.lastRunAt, LATEST);
  } finally {
    await s.sessions.close();
    s.services.library.close();
    s.deps.db.close();
  }
});

test("session list limits use the last run, while updates keep their own timestamp", async () => {
  const s = setup();
  try {
    for (const [id, at] of [["older-run", BEFORE], ["newer-run", LATER]] as const)
      s.sessions.ensureExternal({ id, at, harness: "claude", project: PROJECT, cwd: s.projectPath });

    s.deps.now = () => new Date(LATEST);
    const renamed = await s.sessions.update("older-run", { title: "Renamed", pinned: true });
    assert.equal(renamed.updatedAt, LATEST);
    assert.equal(renamed.lastRunAt, BEFORE);
    assert.equal(s.sessions.list({ limit: 1 })[0]?.id, "newer-run");
    assert.equal(s.sessions.list({ since: LATEST })[0]?.id, "older-run");

    s.sessions.patch("older-run", { activityAt: LATEST });
    assert.equal(s.sessions.get("older-run")?.lastRunAt, LATEST);
    assert.equal(s.sessions.list({ limit: 1 })[0]?.id, "older-run");
  } finally {
    await s.sessions.close();
    s.services.library.close();
    s.deps.db.close();
  }
});

test("discovery keeps prompt previews short until the harness reports a name", async () => {
  const s = setup();
  try {
    const text = "Investigate the login redirect and document the expected behavior. ".repeat(5).trimEnd();
    const short = titleFromPrompt(text);
    const session = await s.sessions.start({ project: PROJECT, prompt: { text }, title: short });
    await s.harness.rename(session.id, text);
    s.harness.seed({ sessionId: "external", cwd: s.projectPath, title: text, firstPrompt: text });

    await s.sessions.discover(PROJECT);
    assert.equal(s.sessions.get(session.id)?.title, short);
    assert.equal(s.sessions.get("external")?.title, short);

    // Repair a row that already adopted the long preview on an earlier scan.
    s.sessions.patch(session.id, { title: text.slice(0, 200) });
    await s.sessions.discover(PROJECT);
    assert.equal(s.sessions.get(session.id)?.title, short);

    await s.harness.rename(session.id, "Investigate login redirects");
    await s.harness.rename("external", "Document login behavior");
    await s.sessions.discover(PROJECT);
    assert.equal(s.sessions.get(session.id)?.title, "Investigate login redirects");
    assert.equal(s.sessions.get("external")?.title, "Document login behavior");
  } finally {
    await s.sessions.close();
    s.services.library.close();
    s.deps.db.close();
  }
});

test("native title changes stay quiet and metadata edits do not hide later terminal work", async () => {
  const s = setup();
  try {
    s.deps.now = () => new Date(BASELINE);
    s.harness.seed({ sessionId: "external", cwd: s.projectPath, title: "Original name", updatedAt: BEFORE });
    await s.sessions.discover(PROJECT);

    await s.sessions.update("external", { title: "My new name" });
    s.harness.seed({ sessionId: "external", cwd: s.projectPath, title: "My new name", updatedAt: LATER });
    await s.sessions.discover(PROJECT);
    assert.equal(s.sessions.get("external")?.activityAt, null);

    const pinTime = "2026-10-17T15:00:00.000Z";
    s.harness.seed({ sessionId: "external", cwd: s.projectPath, title: "My new name", updatedAt: LATEST });
    s.deps.now = () => new Date(pinTime);
    await s.sessions.update("external", { pinned: true });
    await s.sessions.discover(PROJECT);
    assert.equal(s.sessions.get("external")?.activityAt, LATEST);
    assert.equal(s.sessions.get("external")?.updatedAt, pinTime);
  } finally {
    await s.sessions.close();
    s.services.library.close();
    s.deps.db.close();
  }
});

test("overlapping discovery requests share a scan and limit native listings in flight", async () => {
  const s = setup();
  const release = Promise.withResolvers<void>();
  let calls = 0;
  let active = 0;
  let peak = 0;
  try {
    s.deps.now = () => new Date(BASELINE);
    const harnesses = [s.harness, ...Array.from({ length: 4 }, (_, i) => fakeHarness({ id: `test-${i}` }))];
    const last = harnesses.at(-1)!;
    for (const harness of harnesses) {
      s.deps.harnesses[harness.id] = harness;
      const list = harness.list;
      harness.list = async path => {
        calls++;
        active++;
        peak = Math.max(peak, active);
        await release.promise;
        active--;
        return list(path);
      };
    }
    const first = s.sessions.discover(PROJECT);
    const second = s.sessions.discover(PROJECT);
    assert.equal(calls, 3);
    s.deps.now = () => new Date(LATEST);
    last.seed({ sessionId: "new-while-queued", cwd: s.projectPath, updatedAt: LATER });
    release.resolve();
    assert.deepEqual(await Promise.all([first, second]), [1, 1]);
    assert.equal(s.sessions.get("new-while-queued")?.activityAt, LATER);
    assert.equal(calls, 5);
    assert.equal(peak, 3);
  } finally {
    release.resolve();
    await s.sessions.close();
    s.services.library.close();
    s.deps.db.close();
  }
});

test("closing settles discovery requests and discards a late harness result", async () => {
  const s = setup();
  const release = Promise.withResolvers<void>();
  try {
    const list = s.harness.list;
    s.harness.list = async path => {
      await release.promise;
      return list(path);
    };
    s.harness.seed({ sessionId: "late", cwd: s.projectPath });
    const scan = s.sessions.discover(PROJECT);
    await s.sessions.close();
    assert.equal(await scan, 0);
    release.resolve();
    await setImmediate();
    assert.equal(s.sessions.get("late"), null);
  } finally {
    release.resolve();
    await s.sessions.close();
    s.services.library.close();
    s.deps.db.close();
  }
});
