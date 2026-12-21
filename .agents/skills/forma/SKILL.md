---
name: forma
description: Maintain the responsive styling of ordinary 3tched AI SDK chatbot replies with Forma tokens, UX audits and healing previews. Exclude UI Generator, application generation, previews and the retired dashboard.
---

# Forma for the chat canvas

Use the existing Svelte and json-render catalog. The bridge owns model guidance.
Keep AI SDK requests, patch contents, saved candidates and permissions intact.
Require both an ordinary originating turn and a matching current mode in
`src/container-chat/shell/ChatCanvas.svelte`. Keep `ui_render`, unknown modes
and gallery previews outside the styling scope.

## Work locally

Install the pinned npm CLI and run its diagnostics. Its Python dependencies
are listed in the package's `src/scripts/requirements.txt`.

```sh
npm install -g @foysalzihak/forma-cli@1.1.0
forma doctor
npm run forma:tokens
npm run forma:audit
npm run forma:preview -- src/container-chat/canvas/registry/Button.svelte
```

- Review the CSS diff after token generation. The Go exporter writes global
  tokens into a temporary directory. The import keeps only fluid spacing and
  type sizes under `.canvas-area.forma-chat`. Keep the comic palette and fonts.
- Treat the audit as suggestions. The critic can flag a missing page title
  or call to action in a small component that needs neither.
- Preview healing only on a copy. Inspect the diff for generic labels, hidden
  SVGs and empty alt text. Preserve meaningful accessible names. Apply a
  reviewed correction by hand where needed.

Consult [reasoning rules 18 and 92](https://github.com/fzihak/forma/blob/v1.1.0/src/knowledge/reasoning_rules.json)
for quick feedback, clear hierarchy and touch targets. Review narrow tables
and status labels against the [component guides](https://github.com/fzihak/forma/blob/v1.1.0/src/components/library.json).
Scope styles to the active chat reply in `src/container-chat/canvas/forma.css`.
The browser and container build use the checked-in CSS without a CLI install.

Run `npm test -- src/container-chat/shell/ChatForma.test.ts` for the
Personal → UI Generator → Personal transition and `npm run build:container`
for the active site.
