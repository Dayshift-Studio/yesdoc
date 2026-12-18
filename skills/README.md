# Skills

`yesdoc/SKILL.md` is an Agent Skill: it tells an assistant when to reach for yesdoc and the short way through it. Copy the `yesdoc` folder into your assistant's skills folder (for Claude Code, `.claude/skills/` in a project or `~/.claude/skills/`), or fetch it from https://yesdoc.dev/skill.md.

The file is generated from `skillMd` in `apps/demo/src/agents.ts`, and a test keeps the two the same. The plugin in `plugins/yesdoc` (listed in Anthropic's directory) carries an identical copy, which the same test checks. Every install also serves its own copy at `/skill.md`, written for its own address and settings.
