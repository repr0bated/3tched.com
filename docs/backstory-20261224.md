# Backstory brief — 2026-12-24

Read-only collection. Three sources were named by the owner: the NotebookLM sync under the
home directory, the homepage, and the home directory. What follows is only what those sources
and the two project repositories support, cited by path. Nothing here was executed against the
live system; every "live" fact is a quotation from a source document.

Two naming facts frame everything below: this project has been renamed twice
(`operation-dbus-proto` → `3tchedDbus` → *Malkovich* for the repo's prose and control-plane
identities, `343bcab6`, 2026-12-24), and its public pitch name has always been **3tched**,
pronounced *"etched"* (`https://3tched.com/kit/positioning.md`).

---

## 1. What the sources are

| Source | Size / shape | What it holds |
| --- | --- | --- |
| `~/.notebooklm-sources` (the sync dir; there is no `~/.notebooklm-sync`) | 50 GB, 158,675 files | NotebookLM notebook exports, `combined-YYYYMMDD*` corpus builds, per-model transcript splits, upload logs |
| `~/.notebooklm-sources/existing-snapshot-20261221` | 137 notebooks | The project's own NotebookLM notebooks, incl. `3tched`, `operation-dbus`, `bigpickle`, `bridge-validation-contract`, `cargeeks-lawsuit` |
| `~/.notebooklm-sources/.local-capture/chunks` | ~2 GB | Raw CLI transcripts (`model-claude-opus-5-5…` etc.) |
| `~/.notebooklm-sources/combined-20261223-r3` | volumes + `manifest.jsonl` (4.1 MB) | Newest corpus build; `family-volumes/{claude,gpt,grok,gemini,glm,kimi,muse,deepseek}` |
| `https://3tched.com` | live HTTP 200 | The homepage |
| `~` = `/home/jeremy` | — | `HANDOFF.md` (1,214 lines), `memory-receipts/RECEIPTS.md`, `claude-handoff/`, `desktop-receipts/`, `muse-continue/` |
| `/srv/git/3tched.com`, `/srv/git/3tchedDbus` | 161 / 1,553 commits | Frontend and backend repos, both `origin` = `github.com/repr0bated/…` |
| `/home/gnoppix` | — | does not exist; `/home/demo` exists on the workstation |

The two `/home` directories share one home: `~` and `/home/jeremy` are the same tree, hostname
`1424` (`~/.notebooklm-sources/incoming/1424/1424/MANIFEST.json`: `"id": "1424", "role": "local"`).
The production host is a different machine, antiX `antix1` (`~/.notebooklm-sources/…` has a
separate `incoming/gnoppix` and `normalized/antix1` tree; `claude-handoff/layout.md` places the
runtime there).

---

## 2. Timeline (only supported beats)

**Before the repos — "Operation D-Bus"**

- **2026-02-16** — A generated spec/design index already covers 39 crates of "operation-dbus"
  (`/srv/git/3tchedDbus/docs/SPEC_AND_DESIGN_INDEX.md`).
- **2026-07-20** — Docs consolidated "from the inspect copy under
  `/mnt/opt-inspect/home/git/operation-dbus-proto/`", i.e. the project predates the current
  checkout and its old name is `operation-dbus-proto`
  (`docs/schema-coupled-plugin-blob-reflection-whitepaper-appendix.md`).
- **2026-08-09** — VPS ZeroClaw handoff: dashboard on `vps:8080`, gateway default
  `openrouter/deepseek-v4-flash-free`; OpenWrt router briefly changed by mistake and restored
  (`docs/VPS-ZEROCLAW-HANDOFF-2026-08-09.md`).
- **2026-09-14** — `8d01947e` "initialize verified source baseline": the backend repo's first
  commit, an import of the prior work.

**3tched becomes a product surface**

- **2026-09-17** — `b597d72` "3tched chat interface baseline wired to the :8090 door"; same day
  `a8d497f` "verified end-to-end through the door from a real browser" (`/srv/git/3tched.com`).
- **2026-09-18/19** — Rename/deploy churn: `ffe1fec` `deploy:op-web` → `publish:op-web`;
  `286f6a1` mode picker (personal/project/control-plane/accountability/notebooklm/ui-render);
  `131ffe1` OIA1 assertion from the decoy issuer; backend `2ab594d5` retires the host's WireGuard
  peer link.
- **2026-09-23** — `9fc232d` public door CA certificate and import instructions.
- **2026-09-25** — `388c38f` brand plan, site copy and visual-concept catalog, authored
  `Jeremy Hobson <jeremy@ghostbridge.tech>`; the tagline "Etched in schema" and the
  digest-node motif are locked here and settled again in the live kit
  (`docs/brand/brand-plan.md`).

**Build-out on antiX**

- **2026-10-02/03** — `wgdecoy` router key swap; OD-98 identity "leaf" landed; `3tchedFS` becomes
  the calling path instead of `:8080` (`HANDOFF.md` tail, oldest entries).
- **2026-10-05** — OD-111 clean provisioning; OD-115 minimal `3tchedFS` plugin; OD-116 fs schema;
  bridge seccomp filter installed (`.archive/handoff/HANDOFF-archive-20261126.md`).
- **2026-10-16/19** — Seed FUSE folders, host ingress with rotating overlays, first chatbot
  provisioning attempts (same archive; `HANDOFF.md`).
- **2026-10-19** — Settled network design recorded: one two-way WARP tunnel from a decoy,
  `10.0.0.2` the host, port 8090 the only service path (`.archive/network-history.md`).
- **2026-10-29/30** — Owner-approved rewrite branch (`rewrite-fresh-bridge`); the into-main merge
  is abandoned rather than fixed (`HANDOFF.md`).
- **2026-11-01–07** — Compliance corpus vectorize runner; CMS/Cozo preview; owner approves
  discarding the old baseline application data while keeping identity and grants; OD-126 sparse
  Cozo stores (`.archive/handoff/…`, `HANDOFF.md`).
- **2026-11-05** — `3tched-in-Schema` published at `github.com/repr0bated/3tched-in-Schema`
  `a8db788` with a demo on `3tched.pages.dev` (`HANDOFF.md`).
- **2026-11-19** — Agent-orchestration centre approved; owner makes every caller operation go
  through the identity-bound FUSE `operations/<plugin>/<method>/call` namespace
  (`.kiro/specs/agent-orchestration-center/requirements.md`).
- **2026-11-21/22** — Release 297; FUSE mount diagnosis; `identity-provisioning` native tests pass
  (`~/.notebooklm-sources/…/plugin-blob-schema-drift`, `~/bridge-fuse-diagnosis.md`,
  `~/identity-provisioning-verification-current.md`).

**Kiroween, then the Gnoppix desktop**

- **2026-12-01** — Kiroween handoff written: submission due **Friday 2026-12-04, 2:00 PM PT**;
  Rust AI-SDK chat path planned (`~/KIROWEEN-CHATGPT-HANDOFF.md`).
- **2026-12-06** — Blob/schema drift report: 76 of 78 plugins byte-identical across reseals;
  `chat_router` and `threetched` have no single version (`~/plugin-blob-schema-drift-20261206.md`).
- **2026-12-14** — Memory plugin proven all 10 methods over the FUSE mount; the nested-operation
  refusal that broke cognitive memory is fixed (`~/memory-receipts/RECEIPTS.md`).
- **2026-12-18** — Kiroween container removed, data included; picker latency cut from 41 blob
  reads to 1; `./dev-release.sh` becomes the only dev entry point; Gnoppix starts XFCE at boot
  as `gnoppix` (`HANDOFF.md` 07:20Z, `~/claude-handoff/HANDOFF-claude-2026-12-18.md`).
- **2026-12-20/21** — Desktop opened behind chat on login; canvas frame coalescing; chat mode
  moved to a chatbot setting (`/srv/git/3tched.com` log).
- **2026-12-22** — Gnoppix desktop receipts (desktop state only reachable on the signed-in
  route); Linux desktop integration requirements approved at `79ed1d1430`
  (`~/desktop-receipts/RECEIPTS.md`, `.kiro/specs/linux-desktop-integration/requirements.md`).
- **2026-12-23** — Grok GB69 XFCE json-render desktop recovered (`4368d6a`); live log, native app
  access, seals.
- **2026-12-24** — Control plane renamed **Malkovich** (`343bcab6`); sign-up page, Routing
  surface, Desktop shell; commit `docs(xfce): demo by the 1st` sets the next deadline.

**Reversals and decisions that changed direction**

| Decided | Against | Source |
| --- | --- | --- |
| 2026-12-24 | The control plane's old names (`Assistant`, `3tchedChatbot`, `3tchedCtlChatbot`) — prose renamed to Malkovich, wire names kept | `343bcab6` body |
| 2026-12 | Runtime uses the dev-build, not golden; golden only for client delivery | `claude-handoff/layout.md` |
| 2026-12-18 | Lungs socket for per-container mounts; kept only on the host mount until "Gnoppix ships" | `HANDOFF.md` 07:20Z |
| 2026-11 | A mount does not say who is calling; identity rides the call | `claude-handoff/identity-model.md` |
| 2026-11-07 | Old baseline application data/artifacts (identity, keys, grants preserved) | `HANDOFF.md` |
| 2026-10-30 | The into-main merge — abandoned, rewrite branch owns architecture | `HANDOFF.md` |
| 2026 whole | `crates/op-web/ui`, `zeroclaw-gui`, `operation-dashboard-ui-07` as the display stack | `3tched.com/README.md` |

---

## 3. Roster

| Who | Relation | Source |
| --- | --- | --- |
| **Jeremy Hobson** (`repr0bated`, `jeremy@ghostbridge.tech`, `jeremy@3tched.com`) | Owner, sole developer, committer of every project change; pronounces the name "etched" | `388c38f` author; `docs/brand/brand-plan.md`; `https://3tched.com/kit/README.md` |
| **ghostbridge.tech** | His own domain and, as **GhostBridge**, a privacy-router product with a pitch deck ("Privacy Router in the Cloud… enterprise-grade privacy without the hardware") | `~/.notebooklm-sources/existing-snapshot-20261221/claude-export-logs-…/4cb66246__GhostBridge-Pitch-Deck.pptx.txt` |
| **repr0bated** (GitHub) | Namespace for all forks and repos: `3tchedDbus`, `3tched.com`, `3tched-in-Schema`, `operation-dashboard-ui-07`, `subsidiary`, `python-sdk`, `serde`, `mio`, `buf`, `nickel`, `tracing`, `netlink-packet-core`, `fedramp-automation` | both repos' `origin`; `existing-snapshot-20261221/operation-dbus__7808dae8/*GitHub_-_repr0bated*` |
| **antiX / antix1** | Host OS and the production server (`ssh vps`, `10.0.0.2`); the runtime lives here, not on the workstation | `3tchedDbus/README.md`; `claude-handoff/layout.md` |
| **Gnoppix** | Desktop distro used as the native-desktop pilot; separate VPS; `gnoppix-demo` is the pilot's human identity; a `Gnoppix` container carries Jeremy's own working identity (~950 caps, intentional) | `.kiro/specs/linux-desktop-integration/design.md`; `claude-handoff/identity-model.md` |
| **Malkovich** | The control-plane container/identity, renamed on 2026-12-24; "the vessel is read-write… always on, root without execution rights, delegating" | `343bcab6` body |
| **threetched / ZeroClaw** | Upstream system; never modified | `claude-handoff/identity-model.md`; `3tched.com/README.md` |
| **Kiroween** | Kiro hackathon; entered as a personal project, deadline 2026-12-04 14:00 PT | `3tchedDbus/KIROWEEN.md` |
| **Emergent** | Brand engagement `9955e772-bbb4-4fc6-81d1-a0580ad973fa`; produced the brand plan, site copy, concepts and the live kit; the homepage is served from `assets.emergent.sh` | `docs/brand/*`; `https://3tched.com/` |
| **Subsidiary** | His earlier container UI project; the private container UI and comic preview are adapted from it | `3tched.com/NOTICE` |
| **3tched LLC** | The company behind the product; "The product and company (3tched LLC)" | `3tchedDbus/docs/wiki/src/guide/what-is-3tched.md` |
| **Perspective** | The host's wildcard TLS identity and UI domain (e.g. `my.perspective.3tched.com`) | `3tchedDbus/docs/wiki/src/guide/what-is-3tched.md` |
| **demo** | Second workstation account; empty of project work | `/home/demo` listing |
| **Cargeeks lawsuit** | A NotebookLM notebook name only — a legal matter, topic unrecorded in the notebook | `existing-snapshot-20261221/cargeeks-lawsuit__bd116ee9` (only `sources.json`) **[UNVERIFIED]** |
| **Models as named workers** | Claude Opus 5.5 / "Claude Duet", Codex, Composer 2.5 (Cursor), Grok, omp, Hermes, Devin, Haiku, bigpickle, opencode; `Luna` and `Sol` are Cargo/read-only roles, `sonic` a non-Cargo execution role | `HANDOFF.md` rows; `.archive/handoff/HANDOFF-archive-20261126.md:2825` |

---

## 4. The pitch, in the owner's own words

The brand language is his, written down as a "language lock" and published at
`https://3tched.com/kit/positioning.md`:

> "3tched, pronounced **"etched."** Always lowercase; always the numeral 3. The name is not an acronym. Retained tagline: **Etched in schema**"

> "**Control and accountability, as one operation.**"

> "A single typed schema governs identity, authority, policy, and evidence — so proof is a byproduct of operating correctly, not a report assembled later."

> "Most systems separate the work from the proof. … 3tched is a schema-driven operating environment where identity, authority, policy, state, and evidence stay connected. People and AI act under the same identity, authority, and policy."

> "AI agents are now acting on live systems faster than anyone can audit them after the fact. Accountability has to happen at the moment of action — that is what 3tched makes structural."

Guardrails he set (`https://3tched.com/kit/brand-guardrails.md`): "Not a crypto/blockchain project", "Not an AI wrapper on other people's tools", "Not after-the-fact compliance tooling"; amber `#C6892F` means evidence and nothing else; "Tamper-evident", never "tamper-proof"; "A working foundation under active development."

On the homepage (same words, live at the time of writing):

> "3tched — Systems that govern themselves as they operate."
> "Instead of reconstructing proof after something happens, 3tched is designed to produce evidence as a consequence of the system operating correctly."
> "Identity, authority, policy, state, and evidence stay connected."
> "The iContainer encloses the chatbot brain, execution heart, shared lungs, FUSE spinal cord, schema skeleton, evidence eyes, and end-user hands and feet."
> "Architecture, not a deployment certificate."

The backend README's plainer framing, for contrast (`/srv/git/3tchedDbus/README.md`): "a native,
deterministic control plane for Linux infrastructure on an antiX host, in which a container is an
identity bound to that person's identity sled".

The rules he has had to repeat, in his own phrasing (`HANDOFF.md`, `claude-handoff/`): "The
container is the identity." · "i am gnoppix now" · "you are impersonating me" (when called through
the host mount) · "Never print" SID1 or the sled genesis · "It should be read once." · "push after
every turn" · "just tell me the result of whatever you did" · on checks: "if we run into a problem,
we'll run the checks. But if we don't run into a problem, then we won't."

---

## 5. The product: the accountability view

The pitch is made literal here, and it is the reason the rest exists. The chat's own picker has
carried an **accountability** mode since `286f6a1` (2026-09-19); the view itself is requirement 6c of
the canvas spec (`3tchedDbus/.kiro/specs/chat-canvas-ui/requirements.md`) and the panel is
`src/svelte/AccountabilityEvidence.svelte`, whose heading is the owner's own phrase: **"Put the
chatbot on trial"**.

**Shape.** One surface: the chat at the top, semantic search at the bottom. The panel toggles between
them — `Semantic` and `Chatbot` — with the search's placeholder "Which tool calls changed this
policy?" and the chat's "Why did this tool call return that result?", and the standing note "Drafts
are not testimony." The user puts the chatbot on trial about its own actions and asks why, when, who,
where, what, in whatever order they like. The chatbot answers from its own trail; the search
(`container-chat/accountability/search.ts`, over `snowball.search_own_events`) grounds each answer by
returning the matching entries — event id, event hash, previous hash, plugin, method, timestamp,
decision, score — with capability fields stripped before anything is shown.

**Rules the answer has to obey** (requirement 6c): every answer cites the receipt it rests on, and
the UI shows that receipt's hash and whether its chain head is anchored; the chatbot answers only
from its own receipts and committed state; if there is no receipt it says it has no record; it
answers who, what, where, when, who authorized and why it went wrong from the receipt's actor
(method + subid), object path, timestamp, chain event, approval and outcome; and when asked *why* it
decided, it answers only from the rationale recorded at the time — turn, tool proposal, recorded
reasoning, persona pieces — and **never constructs a new explanation after the fact**. Any cited
receipt can be checked against the public record. This is what makes the third *not* — "not
after-the-fact compliance tooling" (`https://3tched.com/kit/brand-guardrails.md`) — true rather than
a slogan: the trail is written while the turn runs (the receipt, its ledger append and the checkpoint
are one commit with one writer, `3tchedDbus/crates/op-grpc-bridge/src/runtime_checkpoint.rs` →
`runtime_sled_ledger::append_from_tracker`, per
`3tchedDbus/docs/wiki/src/architecture/audit-chain.md`), so the
evidence is contemporaneous and the trial reads it, instead of a reconstruction assembled later.

**The memory loop underneath.** The chatbot is fed all the vectors as learning material. The trail
it is judged on is the same material it learns from, so accountability and learning are one cycle,
not two features: act → receipt and vector → the vectors become the learning material → the trial
reads the same material back. "Chat is verification, history vectorized at end of chat" (`HANDOFF.md`,
owner, 2026-12-03). Consequently the vectors and the ledger must both be durable — losing either
loses both halves of the cycle at once.

**Where that data lives, and its state.** Vectors are a subvolume of the chain itself: the origin
embeds a block and writes raw vectors to the chain's `vectors/` member, and Qdrant is only a
disposable index filled on the replica after transport
(`3tchedDbus/crates/op-cognitive/src/chain_vectors.rs` module docs). The durable vector and state
members must be in the send set; cache categories need not
(`3tchedDbus/docs/btrfs-cache-numa-pinning-20261224.md`). The off-site home for them is the
**quadrant**, reached by `btrfs send | receive`. The record is a **graph**, not a flat index: Cozo is
the graph store (nodes and edges — the crate graph alone is 1,259 nodes and 2,853 edges,
`3tchedDbus/docs/crate-graph/CRATE-REVIEW.md`, so edges outnumber nodes and the edge count outruns
the record count), Qdrant is the vectors.

That durability is **pending**, and the doc says so: the cache/NUMA mechanism it depends on is not
running on the host, the quadrant transport steps have never been exercised, and the running binary
predates the code (`3tchedDbus/docs/btrfs-cache-numa-pinning-20261224.md`, verdicts `[UNVERIFIED]` for steps 2–6).

**The compliance corpus is the database**, and it ships with the product: it is a Cozo/RocksDB store
plus corpus files (`compliance-datasets-provenance/README.md`), and its collector app is published
into the dashboard by `compliance-datasets-provenance/scripts/publish-op-web.sh` at `$OP_WEB_STATIC_DIR/compliance`, served behind
the door by `3tchedDbus/crates/op-grpc-bridge/src/compliance_http.rs` and reached WARP-facing at
`https://100.96.0.5:8090/compliance/`. The address resolves like this: the installed app exists at
`/usr/local/share/op-dbus/dashboard/compliance` on this host; `https://3tched.com/compliance/`
returns only the landing SPA (a client-side route, no corpus), and `https://3edge.com` is an
unrelated host.

**Known limits — do not claim past them.** The compliance vectors are complete; the **coding vectors
are not** — there is no knowledge base for coding vectors yet, only the collection names and a
phased indexing plan (`3tchedDbus/docs/planning/openclaw-chatbot-and-code-indexing.md`). The
knowledge gate is `pending_revectorization` until its collections exist with points, and the search
collection `snowball_footprints` was reported lost
(`3tchedDbus/.kiro/specs/mcp-door-adapter/design.md`). The live check of
the view itself is still open: `search_own_events` returns `outcome_unknown` (task 11.2, operation
`5e9fceac-…`), so the shipped panel currently says "Not connected" and records drafts only. The
"489 documents on chunk format v3" status is project notes that the wiki did not re-check
(`3tchedDbus/docs/wiki/src/unconfirmed.md`).

### Why the trial panel is dark

Diagnosed read-only on antix1, 2026-12-24, as the caller the panel uses. No code, grant or store
changed.

**Where the method is.** The live sealed declaration is in
`/dev/shm/opdbus/plugin-blobs/snowball.cec72a567aae82ff.blob` and its `…idx` method table, seeded
from `3tchedDbus/crates/op-plugins/src/state_plugins/snowball_plugin.rs:513-522`, capability constant
`:123`. What the caller sees is `operations/snowball/search_own_events/metadata.json` on its own
mount: `side_effect: read`, `required_capability: cap.obs.snowball.events.self.search@v1`,
`subid: obs.service.snowball.events.self.search@v1`. Dispatch is served —
`3tchedDbus/crates/op-grpc-bridge/src/runtime_misc_snowball.rs:34` admits the method, `:54` routes it;
a second canonical path exists at `3tchedDbus/crates/op-grpc-bridge/src/mutation_engine.rs:5139` →
`accountability_search.rs:11-22`. The gate sits at `runtime_misc_snowball.rs:613-642`: it requires
that capability, reads the asking session's context in process, and refuses unless the session is in
Accountability mode.

**Reproduction.** Same call, both mounts, identical request
`{"query":"which tool calls changed this policy","limit":5}`:

```text
Gnoppix container_bound mount, session mode `personal`:
  stage: outcome_unknown
  … kind=Denied own-session evidence search requires this session's Accountability mode
Host mount (/run/mounts/3tchedFS), session mode `personal`:
  stage: outcome_unknown
  … kind=Denied own-session evidence search requires this session's Accountability mode
```

The refusal is correct, but the caller never sees `Denied` — both mounts collapse it into
`outcome_unknown`, "canonical execution did not establish disclosure"
(`runtime_fuse.rs:2635`, `runtime_plugin_bus.rs:911`), and the fsync fails `EIO`.

After `project.select_context {"mode":"accountability"}`, the same call **completes** on both mounts
(`outcome: completed`, `embedding_model: voyage-4-large`), so the capability is held and the route
serves. What it returns is the defect: on Gnoppix, `matches: []` with `rejected_hits: 5`.

**Why every hit is rejected.** Qdrant's `snowball_footprints` answers (5 hits) but the bridge resolves
each hit's `event_hash` against the *retained* chain (`runtime_misc_snowball.rs:671` builds the map,
`:695-707` rejects a miss). The two stores have diverged: the chain holds 3,374 events and starts at
event id 332, 2026-12-22T04:43Z; the collection holds 5,311 points, 191 of them for this session,
spanning 2026-12-17T20:58Z–2026-12-24T13:11Z. Every indexed event from before the 22nd has left the
chain, so those hits die silently as `rejected_hits`. `verify_chain` still says `valid: true` over the
3,374 it keeps. A query aimed at retained events resolves normally (event 11769 came back, 4
rejected), so the mechanism is not broken — the pruned tail is.

**The two halves, judged separately.** (1) `search_own_events`: served, capability held, query fine,
result untrustworthy because it cannot tell "no record" from "record pruned". (2) The panel's evidence
read: hashes and timestamps render, but nothing exposes whether the chain head is anchored or lets the
user check a receipt against the public record — `op-public-record` is a binary
(`/usr/local/libexec/op-dbus/bin/op-public-record`), not a sealed method, and `publications/` on the
mount is empty. Requirement 6c.1 and 6c.4 have no caller-reachable source.

**The client is not the blocker, except once.** The wired trial view is
`src/container-chat/accountability/AccountabilityView.svelte` ("On the stand", mounted at
`src/container-chat/shell/Shell.svelte:41`), which really does call `searchOwnEvents`
(`accountability/search.ts:28`) and builds the question with `standQuestion` (`:52`). It never selected
Accountability mode, so on a fresh session the first search always refused; it now selects the mode
on entry and shows the refusal. The older dashboard panel
`src/svelte/AccountabilityEvidence.svelte` is the one that says "Not connected" (`:22`) because it
only appends drafts (`:60`, `:90`) — two panels, one spec, neither satisfying it.

**Verdict, in the four terms offered.** Not a missing capability, not a method withheld from the
route, not a failing query, not an empty store: it is **a Cozo/Qdrant query whose results a pruned
chain cannot confirm**, behind a **mode gate the view never set** (both fixed 2026-12-24), with the anchoring half absent.
Secondary and separate: the `qdrant` plugin speaks REST on 6333, which the nft table
`qdrant_grpc_only` rejects ("REST disabled, gRPC-only on 6334"), so plugin-level qdrant reads fail
too; the search path uses gRPC 6334 and is unaffected.

**What would light it, smallest first.**

1. Select the mode in the view: one `project.select_context {"mode":"accountability"}` before the
   first search, and again on mount — a few lines in `AccountabilityView.svelte`. **Done
   2026-12-24** — the view selects the mode on entry and before every search, and shows the
   refusal in its error line.
2. Stop hiding the reason: carry `Denied` through the fuse/plugin-bus disclosure path so a refusal
   reads "switch to Accountability" instead of `outcome_unknown`, and let the panel retry a denial.
   **Done 2026-12-24** — the bridge records a denial as a refusal before effect, keeps its own
   message, and hands it to the caller.
3. Reconcile the two stores: rebuild `snowball_footprints` from the retained chain and drop points
   whose event left it, then keep the rule — prune vectors when the chain prunes, or stop pruning.
4. Give the second half a source: wrap `op-public-record` (or its Cozo link) as a sealed read, so a
   cited hash can report its anchoring state and be checked against the public record.

---

## 6. Where the homepage lives

- **Live:** `https://3tched.com` — HTTP 200 via Cloudflare, served as a single-page React app
  (`/static/js/main.48345ac0.js`) with the Emergent runtime script
  (`assets.emergent.sh/scripts/emergent-main.js`). It is *not* built from this repository's
  routes.
- **Copy on the live site** is mirrored readably as a brand kit at `/kit/*.md`
  (`positioning.md`, `website-copy.md`, `visual-identity.md`, `brand-guardrails.md`, `README.md`)
  with wordmark font, tokens and diagrams under `/kit/`.
- **In this repository** the only route is a catch-all that mounts the chat shell:
  `src/routes/[...path]/+page.svelte` (28 lines), which is why the repo's meta description still
  reads *"3tched — SvelteKit chat with interactive Json Render results"* while the live page reads
  differently. The built shell is `dist/index.html`; deploy target is op-web (port 8080), and the
  brand docs say the landing treatment "is a review surface… not a verified before/after edit of an
  existing site" (`https://3tched.com/kit/README.md`).
- Five lines of the live index, quoted: the `<title>` above; the og pair "3tched — Systems that
  govern themselves as they operate." and "Instead of reconstructing proof after something
  happens…"; the `<meta name="description">` "3tched is building a schema-driven operating
  environment…"; the noscript block "Please enable JavaScript to view the site. Start a
  conversation: jeremy@3tched.com."; and the injected nav link "Demo" → `/demo/`.

---

## 7. What was already delivered

- **The door path, end to end, from a real browser**, 2026-09-17 (`a8d497f`), over gRPC-Web/TLS to
  `:8090` with exactly one identity credential (`3tched.com/README.md`).
- **A public door CA certificate** and import instructions (`9fc232d`).
- **The `memory` plugin, all 10 methods**, store → recall → update → delete → compact, each with an
  operation id, over the mounted FUSE `call` file (`memory-receipts/RECEIPTS.md`, 2026-12-14).
- **A near-consistent sealed catalog**: 76 of 78 plugins byte-identical between live, live-build and
  dev reseals; 79 sealed objects; `chat_router` and `threetched` are the two that vary
  (`plugin-blob-schema-drift-20261206.md`).
- **Picker latency** from minutes to 4.6–5.7 s by removing repeated blob parses (`HANDOFF.md`).
- **A booting Gnoppix XFCE session** as `gnoppix`, plus a maintained `opdbus-views` re-attach script
  (`HANDOFF.md`; `~/gnoppix-view-reattach.sh`).
- **The compliance corpus** with OSCAL projection endpoint and a resumable Voyage vectorize runner
  (`claude-handoff/HANDOFF-claude-2026-12-18.md`; `/srv/git/compliance-datasets-provenance`).
- **A public schema repo and demo** (`github.com/repr0bated/3tched-in-Schema`, `3tched.pages.dev`).
- **The landing page, brand kit, sign-up page, Routing surface and Desktop shell** (live site;
  commits `0cc3b21`, `e20d35c`, `b33c765`–`69327a2`).
- **The Kiroween submission** by the 2026-12-04 deadline — the handoff reaches the plan but no
  source states the submission landed **[UNVERIFIED]**.

---

## 8. What a new agent must know that no repo file says

1. **Which machine you are on.** `~` is `/home/jeremy` on hostname `1424`, a workstation. The
   runtime, containers and repos live on antiX `antix1` (`ssh vps`, `10.0.0.2`). `/srv/git` on the
   workstation is not the server's `/srv/git`. `~/odbus-combined`, `~/scratch/wt-*` and this
   checkout's siblings are stale copies that will waste a session.
2. **The repo prose now says "Malkovich" but almost nothing else does.** Checkout path stays
   `/srv/git/3tchedDbus`; the container is literally named `Malkovich`; wire names, capability
   strings, `op-assistant-grpc` and `/dev/shm/opdbus/...` were deliberately *not* renamed
   (`343bcab6`). A grep for "3tchedChatbot" is still correct.
3. **You act as a container, never as Jeremy.** "The container is the identity": WireGuard key →
   identity sled → container → its own `3tchedFS` mount. Calling through the host mount as `jeremy`
   earns "you are impersonating me" (`claude-handoff/identity-model.md`).
4. **The identity model is the product**, not plumbing. Sealed SID1 from the sled travels as one
   header; OIA1 is a short-lived Ed25519 arrival proof from the decoy issuer; exactly one credential
   per call plus an exact grant. Never print SID1 or the sled `genesis` — the key material is not
   the story, the binding is.
5. **No caches of sealed state.** SHM (`/dev/shm/opdbus/plugin-blobs`) is the single source of
   truth; fix repeated reads by reading once and passing it down (`HANDOFF.md`).
6. **threetched / ZeroClaw is never modified.** `3tched` is his. Neither is the "lungs" socket coming
   back: per-container mounts are socket-free `container_bound`; only the host mount keeps
   `--lungs-socket`, and only until Gnoppix ships.
7. **Deploy ritual:** `./dev-release.sh --apply` for dev; `./activate-golden.sh` is client delivery
   only; commit and push after every task through the gitleaks hook; no checks or tests before a
   deploy unless something is complicated; report results, not narration (`HANDOFF.md` rules).
8. **Two deadlines defined the shape of the work.** Kiroween 2026-12-04 14:00 PT put the AI-SDK chat
   path and the container UI in place. "Demo by the 1st" (2027-01-01) is the current one: the
   desktop must simply load, with opencode/`deepseek-v4.1-flash` hardcoded and the picker off the
   load path (commit `docs(xfce): demo by the 1st`).
9. **Brand is constrained.** Lowercase "3tched" only; "Etched in schema"; amber `#C6892F` for
   evidence states and nothing else; "tamper-evident" not "tamper-proof"; never call it crypto, an
   AI wrapper, or compliance tooling. The live copy is the source of truth, not any older draft.
10. **The homepage is not this repo's page.** It is an Emergent-hosted SPA at `3tched.com`; this
    repo's `[...path]` route is the authenticated app. Editing `src/routes` will not change the
    landing page.
11. **Provenance matters.** The frontend was cut from `operation-dashboard-ui-07` and Subsidiary
    (`NOTICE`); the Kiroween entry discloses the backend as pre-existing work (`KIROWEEN.md`). A
    claim of "built from scratch" is wrong.

---

## Appendix — home-level notes reviewed

`HANDOFF.md` (read head and tail), `KIROWEEN-CHATGPT-HANDOFF.md`, `memory-receipts/RECEIPTS.md`,
`claude-handoff/{HANDOFF-claude-2026-12-18,identity-model,layout}.md`,
`desktop-receipts/RECEIPTS.md`, `plugin-blob-schema-drift-20261206.md`,
`bridge-fuse-diagnosis.md`, `host-mounts-up.md`, `bridge-chatbot2-errors.md`,
`identity-provisioning-verification-current.md`, `hermes.txt`, `kiroween-identity.txt`.
`/home/gnoppix` does not exist; `/home/demo` holds only desktop dotfiles.
