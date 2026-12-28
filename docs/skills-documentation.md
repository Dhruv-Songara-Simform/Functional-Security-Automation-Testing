# Agents and Skills

Agents say **who** does something. Skills say **how**. Each agent file has a table "Skills to use" that names the skill
for each task, and the skills are also loaded when the agent starts. To improve how a task is done, edit its `SKILL.md`.
Every agent that uses the skill follows the new version in its next session.

```text
.claude/
  agents/<agent>.md            role, order of work, which skill for which task
  skills/<skill>/SKILL.md      method for one task
  skills/<skill>/*.md          reference that is read only when needed
```

Claude Code finds agents and skills only in these folders, and the file must be named `SKILL.md`.

**Entry point:** the `test-website` skill (`/test-website`) runs in the main conversation, asks for the URL and starts the
agents one after another. It is a skill because a subagent cannot ask the user questions.

| Agent | Skills |
|---|---|
| `automation-orchestrator` | test-website, browser-session-management, security-scope-validation, final-test-summary |
| `website-discovery-agent` | website-discovery, authentication-management, playwright-automation |
| `functional-testing-agent` | test-case-generation, pom-code-generation, functional-test-execution, playwright-automation |
| `security-testing-agent` | security-scope-validation, security-test-case-generation, security-testing-execution |
| `failure-analysis-agent` | failure-analysis, evidence-management, playwright-automation |
| `reporting-agent` | html-report-generation, evidence-management, final-test-summary |

## Improving a skill

1. Edit `.claude/skills/<skill>/SKILL.md`. Keep the sections, and keep it short. Move long lists to a file next to it.
2. The `description` line decides when Claude uses the skill. Say what it does and when to use it.
3. Put behaviour that must always happen into `src/`, with a test. A skill is guidance, not enforcement.
4. Start a new Claude Code session and try the task on the demo shop (`npm run demo:site`).
