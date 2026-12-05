import { createEffect, createSignal, onCleanup, Show, For } from "solid-js"
import { BasicTool } from "./basic-tool"
import { useData } from "../context"
import type { BrowserHTraceView } from "../context/data"

const toolTitles: Readonly<Record<string, string>> = {
  browserh_observe: "读取页面",
  browserh_trial: "试跑节点",
  browserh_adopt: "采纳原回执",
}

export function isBrowserHTool(name: string): boolean {
  return Object.hasOwn(toolTitles, name)
}

// 组件属性,与 BasicTool 结构保持一致
interface BrowserHToolTraceProps {
  tool: string
  id?: string
  sessionID?: string
  status?: string
  open?: boolean
  defaultOpen?: boolean
  forceOpen?: boolean
  locked?: boolean
  onOpenChange?: (open: boolean) => void
  error?: string
}

// 面板字段与展示标签的固定顺序
const TRACE_FIELDS = [
  ["modelInput", "模型输入"],
  ["currentNode", "当前节点"],
  ["chromeDispatch", "Chrome 实际派发"],
  ["rawReceipt", "原回执"],
  ["adoption", "采纳结果"],
] as const

/** Keep the evidence headings visible together. Raw model requests and receipts expand on demand. */
function evidenceSummary(key: keyof BrowserHTraceView, value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined
  if (key === "chromeDispatch" && Array.isArray(value)) return `${value.length} 条派发`
  if (typeof value !== "object") return undefined
  if (key === "modelInput" && "messages" in value && Array.isArray(value.messages))
    return `${value.messages.length} 条消息`
  if (key === "currentNode" && "nodeId" in value && typeof value.nodeId === "string") return value.nodeId
  if (key === "rawReceipt" && "operationId" in value && typeof value.operationId === "string") return value.operationId
  if (key === "adoption" && "adopted" in value) return value.adopted === true ? "已采纳" : "待采纳"
}

// 浏览器H工具追踪组件,展示工具执行证据
export function BrowserHToolTrace(props: BrowserHToolTraceProps) {
  const data = useData()
  const [localOpen, setLocalOpen] = createSignal(!!props.defaultOpen)
  const [trace, setTrace] = createSignal<BrowserHTraceView | null>(null)
  const [loading, setLoading] = createSignal(false)
  const [refresh, setRefresh] = createSignal(0)
  const [readFailed, setReadFailed] = createSignal(false)

  // 打开状态:外部强制打开优先,其次外部 open,最后本地状态
  const open = () => props.forceOpen || (props.open ?? localOpen())

  // 切换打开状态并同步外部
  const toggle = (value: boolean) => {
    setLocalOpen(value)
    props.onOpenChange?.(value)
  }

  // 监听打开状态与上下文变化,重新拉取证据
  createEffect(() => {
    const isOpen = open()
    const sessionID = props.sessionID ?? data.sessionID
    const id = props.id
    void props.status
    void refresh()

    setTrace(null)
    setReadFailed(false)
    setLoading(false)
    if (!isOpen || !sessionID || !id || !data.readBrowserHTrace) return
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    setLoading(true)
    void data.readBrowserHTrace({ sessionID, callID: id }, controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return
        setTrace(value)
        setLoading(false)
      },
      () => {
        if (controller.signal.aborted) return
        setReadFailed(true)
        setLoading(false)
      },
    )
  })

  // 手动重新拉取证据
  const reload = () => {
    setTrace(null)
    setRefresh((v) => v + 1)
  }

  return (
    <BasicTool
      icon={props.tool === "browserh_adopt" ? "check" : props.tool === "browserh_trial" ? "code" : "globe"}
      trigger={{ title: toolTitles[props.tool] ?? props.tool, subtitle: props.tool }}
      status={props.status}
      open={open()}
      onOpenChange={toggle}
      hasContent={true}
      allowOpenWhilePending
      locked={props.locked}
      defer
    >
      <div data-browserh-trace data-browserh-call-id={props.id}>
        <div class="px-3 py-2 flex flex-col gap-2">
          <div class="flex items-center gap-2">
            <button class="text-v2-text-link text-12-regular" type="button" onClick={reload}>
              重新读取证据
            </button>
            <Show when={loading()}>
              <span role="status">正在读取证据…</span>
            </Show>
          </div>
          <Show when={props.error || trace()?.failure}>
            <p role="status">{trace()?.failure ?? props.error}</p>
          </Show>
          <Show when={!loading() && !trace()}>
            <p role="status">{readFailed() ? "读取证据失败。" : "证据尚未记录。"}</p>
          </Show>
          <Show when={trace()} keyed>
            {(record) => (
              <For each={TRACE_FIELDS}>
                {([key, label]) => (
                  <details data-browserh-section={key}>
                    <summary class="text-13-medium">
                      {label}
                      <Show when={evidenceSummary(key, record[key])}>
                        {(summary) => <span class="text-12-regular text-v2-text-faint ml-2">{summary()}</span>}
                      </Show>
                    </summary>
                    <pre class="text-12-regular overflow-x-auto max-h-80 leading-relaxed whitespace-pre-wrap break-words">
                      {record[key] == null ? "暂无记录" : JSON.stringify(record[key], null, 2)}
                    </pre>
                  </details>
                )}
              </For>
            )}
          </Show>
        </div>
      </div>
    </BasicTool>
  )
}
