import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"

export type WorkflowView = {
  checkpoint: string | null
  task: unknown
  tools: string[]
}

export type OriginalReceipt = {
  operationId?: string
  result?: {
    attemptId?: string
    nodeResult?: { attemptId?: string; operationId?: string }
  }
}

type Reply = { id: number; result?: unknown; receipt?: OriginalReceipt; error?: string }
type Pending = {
  resolve: (value: unknown) => void
  reject: (reason: Error) => void
  record?: (raw: OriginalReceipt) => Promise<void>
}

/** BrowserH's framed worker uses Node APIs unavailable in the OpenCode host runtime. */
export function startWorkflowProcess(compiledDir: string, stateRoot: string, sessionID: string) {
  const helper = fileURLToPath(new URL("./workflow-process.mjs", import.meta.url))
  const env = Object.fromEntries(
    ["PATH", "HOME", "TMPDIR", "USER", "LOGNAME", "LANG"].flatMap((key) =>
      process.env[key] === undefined ? [] : [[key, process.env[key]]],
    ),
  )
  const child = spawn(process.env.BROWSERH_NODE_EXECUTABLE ?? "node", [helper, compiledDir, stateRoot, sessionID], {
    env,
    stdio: ["pipe", "pipe", "ignore"],
  })
  const pending = new Map<number, Pending>()
  let sequence = 0
  let failure: Error | undefined

  const fail = (error: Error) => {
    failure = error
    for (const request of pending.values()) request.reject(error)
    pending.clear()
  }
  const exited = new Promise<void>((resolve) => child.once("close", () => resolve()))
  child.once("error", fail)
  child.once("exit", () => fail(new Error("BrowserH 本地执行连接已退出，请先核对原回执。")))
  child.stdin.on("error", fail)

  void (async () => {
    for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
      const message = JSON.parse(line) as Reply
      const request = pending.get(message.id)
      if (!request) continue
      if (message.receipt) {
        try {
          await request.record?.(message.receipt)
        } catch (error) {
          request.reject(error instanceof Error ? error : new Error(String(error)))
          pending.delete(message.id)
        }
        continue
      }
      pending.delete(message.id)
      if (message.error) request.reject(new Error(message.error))
      else request.resolve(message.result)
    }
  })().catch((error: Error) => {
    fail(error)
    child.kill()
  })

  const request = (method: string, args: readonly unknown[], record?: Pending["record"]) =>
    new Promise<unknown>((resolve, reject) => {
      if (failure) return reject(failure)
      const id = ++sequence
      const frame = JSON.stringify({ id, method, args }) + "\n"
      pending.set(id, { resolve, reject, ...(record ? { record } : {}) })
      child.stdin.write(frame)
    })

  return {
    async context() {
      return (await request("context", [])) as { view: WorkflowView }
    },
    execute(name: string, input: unknown, checkpoint: string, callID: string, record: NonNullable<Pending["record"]>) {
      return request("execute", [name, input, checkpoint, callID], record)
    },
    failed: () => failure !== undefined,
    async close() {
      child.stdin.end()
      const deadline = setTimeout(() => child.kill(), 5_000).unref()
      try {
        await exited
      } finally {
        clearTimeout(deadline)
      }
    },
  }
}
