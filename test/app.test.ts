import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { NextRequest } from "next/server";
import { POST as applyPlan } from "@/app/api/apply-plan/route";
import { POST as explain } from "@/app/api/explain/route";
import { POST as extract } from "@/app/api/extract/route";
import { POST as plan } from "@/app/api/plan/route";
import { getInsertableBlocks, normalizeGoogleEvents } from "@/lib/calendar";
import { sampleCalendarEvents, sampleCommitments, sampleConstraints, sampleGoals } from "@/lib/fixtures";
import { computeScore, deriveWarnings, SCORE_WEIGHTS } from "@/lib/scoring";
import type { PlanBlock, PlanBlockType, PlanOption } from "@/lib/types";

// No test reaches NVIDIA or Google: fetch is replaced and every call recorded.
type Sent = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
const realFetch = globalThis.fetch;
let sent: Sent[] = [];
let reply: (request: Sent) => Response;

beforeEach(() => {
  sent = [];
  process.env.NIM_API_KEY = "test";
  delete process.env.NIM_BASE_URL;
  delete process.env.NIM_MODEL;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const request = {
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)),
    };
    sent.push(request);
    return reply(request);
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const nimSays = (content: unknown, finish_reason = "stop") => () =>
  Response.json({
    choices: [{ finish_reason, message: { content: typeof content === "string" ? content : JSON.stringify(content) } }],
  });

type Handler = (req: NextRequest) => Promise<Response>;
async function call(handler: Handler, body: unknown) {
  const request = new Request("http://localhost/", { method: "POST", body: JSON.stringify(body) });
  const res = await handler(request as NextRequest);
  return { status: res.status, json: await res.json() };
}

const at = (h: number, m = 0) => `2026-01-05T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00-08:00`;
const block = (type: PlanBlockType, start: string, end: string): PlanBlock =>
  ({ title: type, type, start, end, location: null, actionable: true });
const rated = (v: number) =>
  ({ goal_alignment: v, deadline_safety: v, commute_burden: v, downtime_protection: v, flexibility: v });
const option = (title: string, v: number, blocks = [block("deep_work", at(9), at(11)), block("downtime", at(11), at(12))]) =>
  ({ title, score_breakdown: rated(v), summary: "s", warnings: [], blocks });
const planRequest = { events: sampleCalendarEvents, commitments: sampleCommitments, goals: sampleGoals, constraints: sampleConstraints };

test("plan: asks for schema-bound JSON and ranks by our own score", async () => {
  reply = nimSays({ options: [option("low", 0.4), option("high", 0.9)] });
  const { status, json } = await call(plan, planRequest);
  assert.equal(status, 200);
  assert.deepEqual(json.options.map((o: PlanOption) => [o.title, o.score]), [["high", 0.9], ["low", 0.4]]);
  assert.equal(json.bestOptionId, json.options[0].id);
  assert.notEqual(json.options[0].id, json.options[1].id);

  assert.equal(sent[0].url, "https://integrate.api.nvidia.com/v1/chat/completions");
  assert.equal(sent[0].headers.Authorization, "Bearer test");
  const format = sent[0].body.response_format as { type: string; json_schema: { schema: { properties: { options: { minItems: number; maxItems: number } } } } };
  assert.equal(format.type, "json_schema");
  const { minItems, maxItems } = format.json_schema.schema.properties.options;
  assert.deepEqual([minItems, maxItems], [2, 3]);
});

test("plan: sorts blocks, and leaves out impossible ones with a warning", async () => {
  const blocks = [block("downtime", at(14), at(15)), block("proposed", at(13), at(12)), block("deep_work", at(9), at(11)), block("buffer", "soon", "later")];
  reply = nimSays({ options: [option("a", 0.9, blocks), option("b", 0.5)] });
  const best = (await call(plan, planRequest)).json.options[0];
  assert.deepEqual(best.blocks.map((b: PlanBlock) => b.type), ["deep_work", "downtime"]);
  assert.ok(best.warnings.some((w: string) => w.startsWith("2 block(s)")));
});

test("plan: bad answers are errors, not empty plans", async () => {
  for (const [answer, message] of [
    [nimSays("Sorry, I can't."), /did not return JSON/],
    [nimSays({ options: [option("only one", 0.5)] }), /wrong shape/],
    [nimSays({ options: [option("a", 7), option("b", 0.5)] }), /wrong shape/],
    [nimSays('{"options":[{"ti', "length"), /cut off/],
    [() => new Response("no", { status: 401 }), /NIM 401/],
  ] as const) {
    reply = answer;
    const { status, json } = await call(plan, planRequest);
    assert.equal(status, 500);
    assert.match(json.error, message);
  }
});

test("a missing key is reported before any request is made", async () => {
  delete process.env.NIM_API_KEY;
  assert.match((await call(plan, planRequest)).json.error, /NIM_API_KEY/);
  assert.equal(sent.length, 0);
});

test("extract: returns commitments, even inside a code fence", async () => {
  const commitments = sampleCommitments;
  reply = nimSays("<think>hm</think>\n```json\n" + JSON.stringify({ commitments }) + "\n```");
  const { json } = await call(extract, { rawText: "dinner at 7", currentDate: "2026-01-05", timezone: "America/Los_Angeles" });
  assert.deepEqual(json.commitments, commitments);
  const messages = sent[0].body.messages as { content: string }[];
  assert.match(messages[1].content, /2026-01-05[\s\S]*America\/Los_Angeles[\s\S]*dinner at 7/);
});

test("extract: empty text needs no request", async () => {
  assert.deepEqual((await call(extract, { rawText: "  " })).json, { commitments: [] });
  assert.equal(sent.length, 0);
});

test("explain: returns the explanation, and needs a plan", async () => {
  const answer = { explanation: "Because.", tradeoffs: ["less slack"], risks: [] };
  reply = nimSays(answer);
  assert.deepEqual((await call(explain, { plan: option("a", 0.5) })).json, answer);
  assert.equal((await call(explain, {})).status, 400);
});

test("apply: writes each block to Google Calendar and reports each result", async () => {
  reply = ({ body }) => (body.summary === "commute" ? new Response("no", { status: 403 }) : Response.json({ id: "1" }));
  const blocks = [block("deep_work", at(9), at(11)), block("commute", at(11), at(12))];
  const { json } = await call(applyPlan, { accessToken: "t", blocks });
  assert.deepEqual(json.results.map((r: { ok: boolean }) => r.ok), [true, false]);
  assert.match(sent[0].url, /googleapis\.com\/calendar\/v3\/calendars\/primary\/events$/);
  assert.deepEqual(sent[0].body.start, { dateTime: at(9) });
  assert.equal((await call(applyPlan, { blocks })).status, 400);
});

test("only new, actionable blocks are written back", () => {
  const blocks = [block("existing", at(9), at(10)), block("proposed", at(10), at(11)), { ...block("buffer", at(11), at(12)), actionable: false }];
  assert.deepEqual(getInsertableBlocks({ blocks } as PlanOption).map((b) => b.type), ["proposed"]);
});

test("Google events are normalized, including all-day ones", () => {
  const [timed, allDay] = normalizeGoogleEvents([
    { id: "x", summary: "Class", start: { dateTime: at(9) }, end: { dateTime: at(10) } },
    { start: { date: "2026-01-05" }, end: { date: "2026-01-06" } },
  ]);
  assert.deepEqual([timed.title, timed.start, timed.isAllDay], ["Class", at(9), false]);
  assert.deepEqual([allDay.title, allDay.isAllDay], ["Untitled Event", true]);
});

test("weights add up to 1", () => {
  assert.ok(Math.abs(Object.values(SCORE_WEIGHTS).reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.ok(Math.abs(computeScore({ ...rated(0), deadline_safety: 1 }) - 0.3) < 1e-9);
});

test("each warning rule fires on its own condition", () => {
  const goals = { deepWorkHours: 0, downtimeMinutes: 0 };
  const limits = { maxCommuteMinutes: 30, minBufferMinutes: 10, dayEndsAt: "22:00" };
  const warn = (blocks: PlanBlock[], g = goals) => deriveWarnings(blocks, g, limits).join();
  assert.equal(warn([block("proposed", at(9), at(10))]), "");
  assert.match(warn([block("proposed", at(8), at(18))]), /overloaded/);
  assert.match(warn([block("commute", at(9), at(10))]), /Commute/);
  assert.match(warn([], { ...goals, deepWorkHours: 2 }), /Deep work/);
  assert.match(warn([], { ...goals, downtimeMinutes: 30 }), /Downtime/);
  assert.match(
    warn([block("proposed", at(9), at(10)), block("deep_work", at(10), at(11)), block("downtime", at(11), at(12)), block("proposed", at(12), at(13))]),
    /context switching/
  );
});
