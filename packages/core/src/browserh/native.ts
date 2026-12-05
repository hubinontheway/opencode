import { Agent } from "@opencode/schema/agent"
import type { JsonSchema } from "effect"
import { isAbsolute } from "node:path"
import { BrowserHNativeRpc } from "@opencode/schema/browserh-native"
import { PluginPromise } from "../plugin/promise.js"
import { createTraceStore } from "./trace.mjs"
import { startWorkflowProcess, type WorkflowView } from "./workflow-client.js"

const agent = "browserh-execute"

const names = {
  observe: "browserh_observe",
  trial: "browserh_trial",
  adopt: "browserh_adopt",
}

const toolDefinitions: { name: string; description: string; input: JsonSchema.JsonSchema }[] = [
  {
    name: names.observe,
    description: "读取当前 BrowserH 真实页面的指定 CSS 元素。",
    input: {
      type: "object",
      properties: { selector: { type: "string" } },
      required: ["selector"],
      additionalProperties: false,
    },
  },
  {
    name: names.trial,
    description: "试跑当前只读节点脚本，BrowserH 执行并独立核对实际结果。",
    input: {
      type: "object",
      properties: {
        actionBody: { type: "string" },
      },
      required: ["actionBody"],
      additionalProperties: false,
    },
  },
  {
    name: names.adopt,
    description: "采纳当前节点已经由 BrowserH 验证的原回执，原框架继续推进工作流。",
    input: { type: "object", properties: {}, additionalProperties: false },
  },
]

export const BrowserHNative = PluginPromise.fromPromise({
  id: "browserh.native",
  async setup(ctx) {
    const compiledDir = process.env.BROWSERH_COMPILED_DIR
    const stateRoot = process.env.BROWSERH_STATE_ROOT
    const sessionID = process.env.BROWSERH_SESSION_ID
    if (!compiledDir || !stateRoot || !sessionID || ctx.location.directory !== process.env.BROWSERH_OPENCODE_DIRECTORY)
      return
    if (!isAbsolute(compiledDir) || !isAbsolute(stateRoot)) throw new Error("BrowserH requires absolute local paths")

    const traces = createTraceStore(stateRoot, sessionID)
    let connection: ReturnType<typeof startWorkflowProcess> | undefined
    const workflow = () => {
      if (connection?.failed()) {
        void connection.close()
        connection = undefined
      }
      return (connection ??= startWorkflowProcess(compiledDir, stateRoot, sessionID))
    }
    let opening
    const open = () =>
      (opening ??= (async () => {
        const existing = await traces.boundSession()
        if (existing) return { sessionID: (await ctx.session.get({ sessionID: existing })).id }
        const { view } = await workflow().context()
        if (!view.tools.length) throw new Error("当前原流程没有待执行的只读节点。")
        const session = await ctx.session.create({
          title: "BrowserH 原流程",
          agent,
          location: { directory: ctx.location.directory },
        })
        if (!(await traces.bind(session.id))) throw new Error("该 BrowserH 原流程已绑定到另一个会话。")
        return { sessionID: session.id }
      })().catch((error: unknown) => {
        opening = undefined
        throw error
      }))

    await ctx.agent.transform((editor) => {
      editor.update(agent, (item) => {
        item.name = Agent.Name.make("BrowserH")
        item.description = "观察真实页面并运行 BrowserH 只读流程"
        item.mode = "primary"
        item.system = "按 BrowserH 当前原节点工作。先观察真实页面；已有原试跑回执时直接采纳。停止或续接后先核对原状态。"
        item.steps = 12
        item.permissions.push(
          { action: "*", resource: "*", effect: "deny" },
          { action: "browserh_*", resource: "*", effect: "allow" },
        )
      })
    })
    await ctx.rpc.register(BrowserHNativeRpc, {
      open: () => open(),
      trace: ({ sessionID, callID }) => traces.read(sessionID, callID),
    })

    let view: WorkflowView | undefined
    let model: { checkpoint: string | null | undefined; input: unknown } | undefined
    let executing = false
    await ctx.session.hook("context", async (event) => {
      if (event.agent !== agent || (await traces.boundSession()) !== event.sessionID) {
        for (const name of Object.values(names)) delete event.tools[name]
        return
      }
      model = undefined
      const current: WorkflowView = (await workflow().context()).view
      view = current
      for (const name of Object.keys(event.tools)) {
        if (!current.tools.includes(name)) delete event.tools[name]
      }
      event.system.push({ type: "text", text: `BrowserH 当前原会话状态\n${JSON.stringify(current)}` })
    })
    await ctx.session.hook("http.request", async (event) => {
      if (event.kind !== "primary" || event.agent !== agent || (await traces.boundSession()) !== event.sessionID) return
      model = { checkpoint: view?.checkpoint, input: await event.request.clone().json() }
    })
    await ctx.tool.transform((editor) => {
      for (const definition of toolDefinitions) {
        editor.add({
          ...definition,
          options: { codemode: false },
          async execute(input, context) {
            if (executing || context.agent !== agent) throw new Error("BrowserH 当前节点已有工具正在执行。")
            executing = true
            try {
              const current = view
              const request = model
              const checkpoint = current?.checkpoint
              if (
                !current ||
                !checkpoint ||
                request?.checkpoint !== checkpoint ||
                (await traces.boundSession()) !== context.sessionID
              )
                throw new Error("BrowserH 节点已变化，请重新读取当前状态。")
              if (await traces.read(context.sessionID, context.id)) throw new Error("该工具调用已登记。")
              context.signal.throwIfAborted()
              const row = {
                sessionID: context.sessionID,
                callID: context.id,
                name: definition.name,
                modelInput: request.input,
                currentNode: current.task,
                chromeDispatch: null,
                rawReceipt: null,
                adoption: null,
              }
              await traces.save(row)
              try {
                const result = await workflow().execute(definition.name, input, checkpoint, context.id, async (raw) => {
                  await traces.save({
                    ...row,
                    rawReceipt: raw,
                    operationId: raw.operationId,
                    attemptId: raw.result?.attemptId ?? raw.result?.nodeResult?.attemptId,
                    originalOperationId: raw.result?.nodeResult?.operationId,
                  })
                })
                return { content: JSON.stringify(result) }
              } catch (cause) {
                const saved = (await traces.read(context.sessionID, context.id)) ?? row
                await traces.save({
                  ...saved,
                  failure: cause instanceof Error ? cause.message : "BrowserH 工具未结算。",
                })
                throw cause
              }
            } finally {
              executing = false
            }
          },
        })
      }
    })
    return () => connection?.close()
  },
})
