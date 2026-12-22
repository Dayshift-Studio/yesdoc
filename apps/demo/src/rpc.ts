// The stateless side of MCP's Streamable HTTP, on its own: one JSON-RPC
// message (or a batch) per POST, answered as JSON. No sessions and no event
// stream. The reader's connector uses it; the business's connector has the
// same few lines inline.

export type Rpc = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
export type Reply = { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: { code: number; message: string; data?: Record<string, unknown> } };
export type ToolResult = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean; _meta?: Record<string, unknown> };

export class RpcError extends Error {
  readonly code: number;
  /** More the caller may be told, such as why a callback was refused. */
  readonly data?: Record<string, unknown>;
  constructor(code: number, message: string, data?: Record<string, unknown>) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

/** Answers POST bodies with `answer`, which gets one method and its params at a time. */
export function jsonRpc(answer: (method: string, params: Record<string, unknown>) => Promise<unknown>) {
  /** Answers one message. A notification gets no answer. */
  async function one(message: unknown): Promise<Reply | undefined> {
    const rpc = (message && typeof message === "object" && !Array.isArray(message) ? message : {}) as Rpc;
    const id = typeof rpc.id === "string" || typeof rpc.id === "number" ? rpc.id : null;
    if (rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string") {
      // A reply to something this server never asked is dropped.
      if (rpc.jsonrpc === "2.0" && rpc.method === undefined && ("result" in rpc || "error" in rpc)) return undefined;
      return { jsonrpc: "2.0", id, error: { code: -32600, message: "This is not a JSON-RPC 2.0 request." } };
    }
    if (rpc.id === undefined) return undefined;
    const params = (rpc.params && typeof rpc.params === "object" ? rpc.params : {}) as Record<string, unknown>;
    try {
      return { jsonrpc: "2.0", id, result: await answer(rpc.method, params) };
    } catch (problem) {
      if (problem instanceof RpcError) return { jsonrpc: "2.0", id, error: { code: problem.code, message: problem.message } };
      throw problem;
    }
  }

  return {
    /** Answers a POST body: one message or a batch. Nothing to answer comes back as undefined. */
    async handle(body: unknown): Promise<Reply | Reply[] | undefined> {
      if (!Array.isArray(body)) return one(body);
      if (body.length === 0 || body.length > 50) return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "A batch holds 1 to 50 messages." } };
      const replies: Reply[] = [];
      for (const message of body) {
        const reply = await one(message);
        if (reply) replies.push(reply);
      }
      return replies.length ? replies : undefined;
    },
  };
}
