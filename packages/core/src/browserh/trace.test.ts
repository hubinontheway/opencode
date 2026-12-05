import { afterEach, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { createTraceStore } from "./trace.mjs"

const temp: string[] = []

afterEach(async () => {
  await Promise.all(temp.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

test("the original OpenCode card reads later adoption from its exact BrowserH attempt", async () => {
  const root = await mkdtemp(join(tmpdir(), "browserh-trace-"))
  temp.push(root)
  const db = new DatabaseSync(join(root, "ledger-next.sqlite"))
  try {
    db.exec(`
      CREATE TABLE events (eventId INTEGER PRIMARY KEY, kind TEXT, body TEXT);
      CREATE TABLE graph_attempts (attemptId TEXT PRIMARY KEY, body TEXT);
    `)
    const operationId = "op-read"
    const attemptId = "attempt-read"
    db.prepare("INSERT INTO events(kind, body) VALUES (?, ?)").run(
      "executorDispatched",
      JSON.stringify({ operationId, dispatchKind: "invoke" }),
    )
    db.prepare("INSERT INTO events(kind, body) VALUES (?, ?)").run(
      "executorDispatched",
      JSON.stringify({ operationId: "op-other", dispatchKind: "invoke" }),
    )
    db.prepare("INSERT INTO graph_attempts VALUES (?, ?)").run(
      attemptId,
      JSON.stringify({ operationId, adopted: false }),
    )

    const trace = createTraceStore(root, "original-browserh-session")
    expect(await trace.bind("ses_Original")).toBe(true)
    expect(await trace.bind("ses_Other")).toBe(false)
    expect(await trace.read("ses_Original", "call_read")).toBeNull()
    await trace.save({
      sessionID: "ses_Original",
      callID: "call_read",
      name: "browserh_trial",
      modelInput: { messages: ["check"], apiKey: "mock-sensitive-value" },
      currentNode: { nodeId: "read" },
      rawReceipt: { operationId, attemptId },
      chromeDispatch: null,
      adoption: null,
      operationId,
      attemptId,
    })
    const before = await trace.read("ses_Original", "call_read")
    expect(before).toMatchObject({
      modelInput: { messages: ["check"], apiKey: "[redacted]" },
      chromeDispatch: [{ operationId, dispatchKind: "invoke" }],
      adoption: { operationId, adopted: false },
    })

    db.prepare("UPDATE graph_attempts SET body=? WHERE attemptId=?").run(
      JSON.stringify({ operationId, adopted: true }),
      attemptId,
    )
    const restarted = createTraceStore(root, "original-browserh-session")
    const after = await restarted.read("ses_Original", "call_read")
    expect(after).toMatchObject({ adoption: { operationId, adopted: true } })
    expect(after?.rawReceipt).toEqual(before?.rawReceipt)
    expect(await restarted.read("ses_Other", "call_read")).toBeNull()
    expect(await createTraceStore(root, "another-browserh-session").read("ses_Original", "call_read")).toBeNull()
  } finally {
    db.close()
  }
})
