// What an assistant can ask to be woken for (MCP Events). Each is something a
// client did on an agreement the person sent. Convex reads this too, so it
// imports nothing.

const KINDS: { name: string; description: string; carries: RegExp }[] = [
  {
    name: "client.signed",
    description: "Everyone signed an agreement your person sent, or a change to one.",
    carries: /^agreement\.signed$/,
  },
  {
    name: "client.term",
    description: "A client gave notice on an agreement your person sent, or asked for, approved, declined or withdrew a renewal or an early end.",
    carries: /^(notice|renewal|early_end)\./,
  },
  {
    name: "client.request",
    description: "A client asked a question or for a change on an agreement your person sent, declined it, or withdrew a request.",
    carries: /^(question\.received|change\.requested|agreement\.declined|request\.withdrawn)$/,
  },
];

/** The event an assistant subscribes to that carries this one from the log, if any does. */
export const kindCarrying = (event: string) => KINDS.find((one) => one.carries.test(event))?.name;

/** What events/list gives. An event names no one and quotes nothing: the assistant reads the agreement as its person. */
export const EVENTS = KINDS.map(({ name, description }) => ({
  name,
  description,
  delivery: ["webhook"],
  inputSchema: {
    type: "object",
    properties: { document_id: { type: "string", description: "Only this agreement, by the documentId or link from list_documents. Leave out for every agreement your person sent." } },
    additionalProperties: false,
  },
  payloadSchema: {
    type: "object",
    properties: {
      what: { type: "string", description: "What happened, such as agreement.signed, notice.given, renewal.requested, early_end.requested, question.received, change.requested or agreement.declined." },
      document_id: { type: "string", description: "Pass it to get_document as documentId, unchanged. It works for seven days, for this account only." },
      ask: { type: "integer", description: "For a question, change or refusal, its number in readerAsks." },
    },
    required: ["what", "document_id"],
    additionalProperties: false,
  },
}));
