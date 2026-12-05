/** @file 通过本机 BrowserH IPC 直连单会话原型工作流，不改动 BrowserAgentTS 源码。 */
import { pathToFileURL } from "node:url"
import { join } from "node:path"

/** 动态加载编译产物并锁定已受理宿主元数据。 */
function load(compiledDir, relative) {
  return import(pathToFileURL(join(compiledDir, relative)).href)
}

/** 取得 BrowserH 现有会话返回的原命令，只接受试验定义的三个业务入口。 */
function available(status) {
  if (status.currentTask?.effect !== "read") return {}
  const allowed = (status.graph?.allowedCalls ?? []).filter((call) => typeof call.arguments?.commandToken === "string")
  const adopt = allowed.find(
    (call) => call.tool === "commit" && call.arguments.action === "submit_node" && call.receiptOnly === true,
  )
  if (adopt) return { browserh_adopt: adopt }
  const observe = allowed.find((call) => call.tool === "execute" && call.arguments.action === "execute")
  const trial = allowed.find((call) => call.tool === "execute" && call.arguments.action === "test_candidate")
  return {
    ...(observe ? { browserh_observe: observe } : {}),
    ...(trial ? { browserh_trial: trial } : {}),
  }
}

/** 生成模型可见的当前节点投影，原命令和会话令牌只留在宿主。 */
function project(status, calls) {
  const task = status.currentTask
  return {
    state: status.state,
    checkpoint: task ? `${task.taskId}:${task.expectedCheckpointRevision}` : null,
    task: task ? { nodeId: task.nodeId, inputs: task.inputs, action: task.action } : null,
    verifiedTrialAvailable: Boolean(calls.browserh_adopt),
    tools: Object.keys(calls),
  }
}

/** 导出单会话上下文和原生工具执行入口。 */
export async function connectWorkflow({ compiledDir, stateRoot, sessionID }) {
  const { readWorker } = await load(compiledDir, "control/host/host.js")
  const { callLocal } = await load(compiledDir, "transport/local.js")
  const { observeDispatchCode } = await load(compiledDir, "application/observation/action-agent-observe.js")
  const { actionAgentObservationResult } = await load(compiledDir, "application/observation/action-agent-view.js")
  const { toolResultFeedback } = await load(compiledDir, "contracts/product/tool-guidance.js")
  const metadata = await readWorker(stateRoot)
  if (!metadata) throw new Error("BrowserH session is not admitted")
  // 宿主只持有会话身份，模型仅通过 context 查看已校验投影。
  const context = async () => {
    const status = await callLocal(metadata, "__session_status", { sessionId: sessionID }, 20_000)
    return { view: project(status, available(status)) }
  }
  const execute = async (name, input, checkpoint, callID, record) => {
    const status = await callLocal(metadata, "__session_status", { sessionId: sessionID }, 20_000)
    const calls = available(status)
    if (!Object.hasOwn(calls, name)) throw new Error("Only a currently offered prototype tool may be dispatched")
    const view = project(status, calls)
    if (checkpoint !== view.checkpoint) throw new Error("Stale OpenCode tool call")
    const command = calls[name]
    const parameters = {}
    if (name === "browserh_observe") {
      if (typeof input?.selector !== "string" || Object.keys(input).length !== 1)
        throw new Error("观察需要一个 CSS 选择器。")
      const result = observeDispatchCode(input)
      if ("error" in result) throw new Error(result.error)
      Object.assign(parameters, result)
    }
    if (name === "browserh_trial") {
      if (
        typeof input?.actionBody !== "string" ||
        !input.actionBody.trim() ||
        input.actionBody.length > 20_000 ||
        Object.keys(input).length !== 1
      )
        throw new Error("试跑需要当前节点的动作脚本。")
      parameters.actionBody = input.actionBody
    }
    if (name === "browserh_adopt" && (!input || Object.keys(input).length))
      throw new Error("采纳只使用当前已验证的原回执。")
    const result = await callLocal(metadata, command.tool, { ...command.arguments, ...parameters }, 320_000, {
      callId: callID,
    })
    await record(result)
    if (result.outcome === "failed" || result.outcome === "outcomeUnknown") {
      throw new Error(
        result.outcome === "outcomeUnknown" ? "操作结果待确认，请读取原回执。" : "BrowserH 工具失败，请查看原回执。",
      )
    }
    if (name === "browserh_observe") {
      const feedback = toolResultFeedback(result)
      return actionAgentObservationResult({ ...result, observation: feedback.observation })
    }
    const after = await callLocal(metadata, "__session_status", { sessionId: sessionID }, 20_000)
    const afterView = project(after, available(after))
    return {
      state: afterView.state,
      node: view.task?.nodeId,
      next: afterView.task?.nodeId,
      verifiedTrialAvailable: afterView.verifiedTrialAvailable,
      committed: result.committed === true,
    }
  }
  return { context, execute }
}
