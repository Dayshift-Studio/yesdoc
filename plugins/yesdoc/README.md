# YesDoc

YesDoc turns an agreement into a living page. You draft a quote, proposal, estimate, booking, retainer or contract by talking with your AI, and send one link. Your client reads it, picks between the options you offered, asks about a part or proposes a change, and signs on the page. After signing, the same page keeps the record: what was agreed, what is due next, and every change since.

The other side works the same way. Paste a YesDoc link you were sent and your AI reads it with you, compares the options against what you told it, and leaves private notes beside the parts worth a second look.

People always sign themselves. Your AI drafts, reads, previews and asks; it never signs or accepts for anyone, and it sends an agreement only when you tell it to.

## What's in this plugin

- **The YesDoc connector** (`.mcp.json`): the hosted MCP server at `https://yesdoc.dev/mcp`. It draws the agreement right in the chat where your Claude app can, so you can edit it, try the client's choices and send it without leaving the conversation.
- **The YesDoc skill** (`skills/yesdoc/SKILL.md`): tells Claude when to reach for YesDoc and which connector tools to use, for senders and for people who received an agreement.

## Install

Start with [Connect your AI](https://yesdoc.app/connect). In Claude Code, check `/mcp` first. If you already added YesDoc, authenticate that connection. Install the plugin only if you need a new connection and have repository access.

```
/plugin marketplace add Dayshift-Studio/yesdoc
/plugin install yesdoc@yesdoc
```

Connect with the email you use for YesDoc. If prompted, enter the code on the YesDoc page and approve the named assistant. This also creates an account for a new email. Check Account → Your AI before drafting. Recipients can still review and sign in a browser without an account.

## Try it

- "Write up a quote for a backyard fence, 40 feet of cedar with an optional gate, and send it to me so I can see what my client gets."
- Paste a received YesDoc link on its own.
- "Turn this PDF into something my client can sign."

## What it runs and sends

The plugin runs no local code and installs nothing. It holds one skill file and the address of the YesDoc connector. The skill works only through that connector's tools: it never has Claude fetch instructions from a website, call another API or upload files anywhere else.

When you use the connector, the agreements you draft, read or send go to YesDoc at yesdoc.dev, along with any file you ask it to prepare for signing. Signers' names and emails go to YesDoc so it can deliver the link and the signed copy. The links people open to read and sign are on yesdoc.app, the same service. Sign-in uses OAuth with your YesDoc account. YesDoc does not read your chat history, memory or other files.

- Privacy policy: https://yesdoc.app/privacy
- Terms: https://yesdoc.app/terms
- Support: https://yesdoc.app/support
- Trust and how signatures hold up: https://yesdoc.app/trust

## License

MIT. The YesDoc service itself is open source under AGPL-3.0 at https://github.com/Dayshift-Studio/yesdoc.
