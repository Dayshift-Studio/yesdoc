# Skills

`yesdoc/SKILL.md` is an Agent Skill: it tells an assistant when to reach for yesdoc and the short way through it. Copy the `yesdoc` folder into your assistant's skills folder (for Claude Code, `.claude/skills/` in a project or `~/.claude/skills/`), or fetch it from https://yesdoc.app/skill.md. The skill provides instructions only. [Connect your AI](https://yesdoc.app/connect) to authorize access to your account.

The file is generated from `skillMd` in `apps/demo/src/agents.ts`, and a test keeps the two the same. The plugin in `plugins/yesdoc` carries a shorter, connector-only skill generated from `pluginSkillMd` in the same file, because Anthropic's directory refuses a plugin whose skill fetches instructions from a server or calls other APIs. The same test keeps it in step. Every install also serves its own copy at `/skill.md`, written for its own address and settings.
