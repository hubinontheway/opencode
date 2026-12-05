import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

const restrictedFields = new Set([
  "authorization",
  "apikey",
  "clientsecret",
  "commandtoken",
  "capability",
  "password",
  "cookie",
  "secret",
])
const evidenceFields = ["modelInput", "currentNode", "chromeDispatch", "rawReceipt", "adoption"]

function safeTrace(trace) {
  const fields = Object.fromEntries(
    evidenceFields.map((key) => {
      const field = JSON.stringify(trace[key]) ?? "null"
      return [
        key,
        Buffer.byteLength(field) > 4 * 1024 * 1024 ? { truncated: true, bytes: Buffer.byteLength(field) } : trace[key],
      ]
    }),
  )
  return JSON.stringify({ ...trace, ...fields }, (key, value) =>
    restrictedFields.has(key.toLowerCase()) ? "[redacted]" : value,
  )
}

function evidenceFromLedger(ledgerPath, trace) {
  if (!trace.operationId) return trace
  let db
  try {
    db = new DatabaseSync(ledgerPath, { readOnly: true })
    const rows = db
      .prepare(
        "SELECT body FROM events WHERE kind='executorDispatched' AND json_extract(body,'$.operationId')=? ORDER BY eventId LIMIT 100",
      )
      .all(trace.originalOperationId ?? trace.operationId)
    const adopted = trace.attemptId
      ? db.prepare("SELECT body FROM graph_attempts WHERE attemptId=?").get(trace.attemptId)
      : db
          .prepare(
            "SELECT body FROM graph_attempts WHERE json_extract(body,'$.operationId')=? ORDER BY rowid DESC LIMIT 1",
          )
          .get(trace.operationId)
    return {
      ...trace,
      chromeDispatch: rows.map(({ body }) => JSON.parse(body)),
      adoption: adopted ? JSON.parse(adopted.body) : trace.adoption,
    }
  } finally {
    db?.close()
  }
}

/** The BrowserH ledger can update adoption after OpenCode has recorded the original tool result. */
export function createTraceStore(stateRoot, browserHSessionID) {
  const sessionKey = createHash("sha256").update(browserHSessionID).digest("hex")
  const root = join(stateRoot, "opencode-native-trace", sessionKey)
  const binding = join(root, "session")
  const ledger = join(stateRoot, "ledger-next.sqlite")
  const target = (sessionID, callID) =>
    join(
      root,
      createHash("sha256")
        .update(JSON.stringify([sessionID, callID]))
        .digest("hex") + ".json",
    )

  async function boundSession() {
    try {
      return await readFile(binding, "utf8")
    } catch (error) {
      if (error?.code === "ENOENT") return null
      throw error
    }
  }

  return {
    boundSession,
    async bind(sessionID) {
      if (!/^ses_[A-Za-z0-9]+$/.test(sessionID)) throw new Error("Invalid native session")
      await mkdir(root, { recursive: true, mode: 0o700 })
      try {
        await writeFile(binding, sessionID, { flag: "wx", mode: 0o600 })
        return true
      } catch (error) {
        if (error?.code !== "EEXIST") throw error
        return (await boundSession()) === sessionID
      }
    },
    async save(trace) {
      if ((await boundSession()) !== trace.sessionID) throw new Error("Native session ownership has changed")
      const temp = join(root, randomUUID() + ".tmp")
      try {
        await writeFile(temp, safeTrace(trace), { flag: "wx", mode: 0o600 })
        await rename(temp, target(trace.sessionID, trace.callID))
      } finally {
        await rm(temp, { force: true })
      }
    },
    async read(sessionID, callID) {
      if (!/^[\w.-]{1,256}$/.test(callID) || (await boundSession()) !== sessionID) return null
      let trace
      try {
        trace = JSON.parse(await readFile(target(sessionID, callID), "utf8"))
      } catch (error) {
        if (error?.code === "ENOENT") return null
        throw error
      }
      if (trace.sessionID !== sessionID || trace.callID !== callID) return null
      try {
        return JSON.parse(safeTrace(evidenceFromLedger(ledger, trace)))
      } catch {
        return trace
      }
    },
  }
}
