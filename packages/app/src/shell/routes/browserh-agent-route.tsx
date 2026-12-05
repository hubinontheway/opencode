import { BrowserHNativeRpc } from "@opencode/schema/browserh-native"
import { Button } from "@opencode/ui/button"
import { useNavigate } from "@solidjs/router"
import { createSignal, Show } from "solid-js"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useGlobal } from "@/runtime/server/runtime"
import { sessionHref } from "./session"

export function BrowserHAgentRoute() {
  const global = useGlobal()
  const navigate = useNavigate()
  const servers = useServers()
  const [opening, setOpening] = createSignal(false)
  const [error, setError] = createSignal("")
  const connection = () =>
    servers.list.find((server) => server.type === "http" && new URL(server.http.url).origin === window.location.origin)

  async function open() {
    const server = connection()
    if (!server || opening()) return
    const key = ServerConnection.key(server)
    const api = global.serverCtx(key)?.sdk.api
    if (!api) return
    setOpening(true)
    setError("")
    try {
      const { sessionID } = await api.rpc(BrowserHNativeRpc).open({})
      navigate(sessionHref(key, sessionID), { replace: true })
    } catch {
      setError("无法打开 BrowserH 会话。请核对本机 BrowserH 是否已准备好当前原流程。")
    } finally {
      setOpening(false)
    }
  }

  return (
    <main class="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <h1 class="text-20-medium text-v2-text-default">BrowserH</h1>
      <Button type="button" variant="contrast" disabled={!connection() || opening()} onClick={() => void open()}>
        {opening() ? "正在打开会话…" : "打开 BrowserH 会话"}
      </Button>
      <Show when={error()}>
        <p role="alert" class="text-v2-text-default">
          {error()}
        </p>
      </Show>
    </main>
  )
}
