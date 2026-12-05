# BrowserH native workflow

The fork adds the **BrowserH** primary agent and the **/agent** entry to the OpenCode Web app. The entry opens the native Session for the currently assigned BrowserH workflow. OpenCode owns the composer, model requests, event history, interruption and tool timeline. The existing BrowserH worker owns Chrome, node verification, result adoption and workflow progression.

This source prototype attaches to one already prepared read-only BrowserH Session at a time. It uses the BrowserAgentTS Node 24 worker interface verified at BrowserAgentTS revision `d2095431`. The Node helper uses that revision's existing framed local transport. OpenCode's BrowserH tools and the trace RPC are registered in the fork when the trusted launch configuration is present.

## Source workbench

Build the web app with the fork's pinned Bun. Run the source CLI in a dedicated directory with an already prepared BrowserH worker and a tool-capable provider configured through OpenCode.

```sh
bun install --frozen-lockfile
bun run --cwd packages/app build

BROWSERH_COMPILED_DIR=/absolute/path/to/BrowserAgentTS/.build/src \
BROWSERH_STATE_ROOT=/absolute/path/to/browserh-state \
BROWSERH_SESSION_ID=original-browserh-session-id \
BROWSERH_OPENCODE_DIRECTORY=/absolute/path/to/opencode-session-directory \
bun run /absolute/path/to/opencode/packages/cli/src/index.ts serve --stdio --port 0
```

Set the shell working directory to `BROWSERH_OPENCODE_DIRECTORY` before starting the CLI. The CLI uses its normal configuration, authentication and provider selection. If Node 24 is installed outside the shell's search path, set the trusted `BROWSERH_NODE_EXECUTABLE` to its executable path. Open `/agent` on the running local server and select **打开 BrowserH 会话**. OpenCode's normal pairing flow keeps the browser authenticated across reloads.

## Local trace

Open a BrowserH tool in the native timeline. Its trace shows the provider's JSON request body, the BrowserH node, actual Chrome dispatch events, the original tool receipt and the current adoption state. The records use the OpenCode Session and tool call IDs. The trace lookup joins exact BrowserH operation and attempt IDs, so the original trial card reflects later adoption without changing its recorded receipt. A tool that reuses an earlier result shows the original dispatch referenced by that result.

The prototype stores evidence locally under `opencode-native-trace` in the BrowserH state directory. Named credential fields in JSON are redacted. The model's free-form message text and business output remain part of the local trace, so the state directory has the same data-handling requirements as the original workflow.

The source prototype covers two dependent read-only nodes and resuming the original Session after interruption. The current entry attaches a prepared workflow. Workflow authoring and first-time Chrome preparation still use the existing BrowserH runtime.
