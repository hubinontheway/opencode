import { createInterface } from "node:readline"
import { connectWorkflow } from "./workflow.mjs"

const [compiledDir, stateRoot, sessionID] = process.argv.slice(2)
const workflow = await connectWorkflow({ compiledDir, stateRoot, sessionID })

// 单行 JSON 写入 stdout，通过回调等待写入完成，提供背压。
function send(payload) {
  return new Promise((resolve) => process.stdout.write(JSON.stringify(payload) + "\n", resolve))
}

async function fail(id, error) {
  // 仅保留既有 Error.message（最长 512 字符），不含诊断或凭据。
  const message = error?.message?.slice(0, 512) ?? "未知错误"
  await send({ id, error: message })
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
for await (const line of rl) {
  if (!line.trim()) continue
  const { id, method, args } = JSON.parse(line)
  try {
    if (method === "context") {
      await send({ id, result: await workflow.context() })
    } else if (method === "execute") {
      const [name, input, checkpoint, callID] = args
      const result = await workflow.execute(name, input, checkpoint, callID, async (raw) => {
        await send({ id, receipt: raw })
      })
      await send({ id, result })
    } else {
      throw new Error(`不支持的方法: ${method}`)
    }
  } catch (error) {
    await fail(id, error)
  }
}
