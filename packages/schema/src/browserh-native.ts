import { Schema } from "effect"

/**
 * BrowserH 原生 RPC 协议契约：
 * - trace 事件的 rawReceipt 是外部回执的原始透传，可能为 null 或任意 DTO 结构，故保持 unknown；
 * - failure 仅在该次调用失败时出现，成功时缺省；
 * - operationId / attemptId 为可选的追踪字段，仅在链路追踪启用时下发。
 */
export const BrowserHTrace = Schema.Struct({
  sessionID: Schema.String,
  callID: Schema.String,
  name: Schema.String,
  modelInput: Schema.Unknown,
  currentNode: Schema.Unknown,
  chromeDispatch: Schema.Unknown,
  rawReceipt: Schema.Unknown,
  adoption: Schema.Unknown,
  failure: Schema.optionalKey(Schema.String),
  operationId: Schema.optionalKey(Schema.String),
  originalOperationId: Schema.optionalKey(Schema.String),
  attemptId: Schema.optionalKey(Schema.String),
})

export type BrowserHTrace = typeof BrowserHTrace.Type

export const BrowserHNativeRpc = {
  id: "browserh-native",
  methods: {
    open: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
    },
    trace: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String, callID: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.NullOr(BrowserHTrace)),
    },
  },
  events: {},
} as const
