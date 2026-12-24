# Cricket Player Analysis — v2 Cloud Handoff

Use this document to pick up development seamlessly in a fresh conversation (local or remote cloud sandbox) on `timothycedwards42-hue/cricket-player-analysis`.

## 1. Repo & Build Setup
- **Legacy v1 (Retired):** Root `index.html` is now a minimal dark-slate redirect stub to `./v2/` (preserving query and hash params). Full legacy v1 source (~46,900 lines) is archived in git history at commit `2c52ba4`. Keep `assets/ideal-shots/` at root (referenced by `idealCatalog.js`).
- **Studio v2:** Source lives in `v2-src/`, Vite builds output directly into `v2/` for GitHub Pages.
- **Build & Regression Check (run after every v2 change):**
  ```bash
  npm --prefix v2-src run build && node v2-src/scripts/verify_audit.cjs
  ```
- **Git hygiene:** Stage/commit only `v2-src` and `v2` (and `index.html` only if changing the redirect stub). Never commit local untracked helper files (e.g. `start_yt_bridge.command`).

## 2. Constraints & Style Preferences
- **Minimalist dark-slate aesthetic** (`--surface`, `--surface-2`, `--border`, `--accent`, `--batting` emerald `#10b981`, `--bowling` amber `#f59e0b`, `--danger` rose).
- **Zero emojis in v2 UI chrome** (`★`/`☆` text glyphs for team starring and subtle `→`/`↑`/`↓` directional glyphs are fine).
- **Role-scoped visibility:** **Coach Portal** (Teams, Results, Season Stats, Session Plans, Prep Notes, Drill Library, Philosophy & AI) is strictly `Owner` + `Coach View` only — hidden in `Player View`.
- **Both portals open fully collapsed by default** on page load (`briefCollapsed: true` in Player Portal; `showResults`, `showSeasonStats`, `showPrepNotes`, `showSessions` all `false` in Coach Portal).
- Keep replies concise with clickable file links.

## 3. Architecture & File Map (`v2-src/src/`)
- `config.js` — Shared constants, Supabase table name, localStorage helpers.
- `main.js` — App bootstrap, global state, portal/view routing, audience preview banner, live sync wiring, AI handlers.
- `styles/studio.css` — All v2 dark-slate styles (including Coach Portal hierarchy, discipline colour tokens, hero watermark, bars, segmented timeline).

### Data Layer (`v2-src/src/data/`)
- `authSession.js` — Supabase Auth session resolution, Magic Link/password/recovery helpers, SHA-256 share token session state, origin-scoped `x-share-token` fetch wrapper, and Owner admin RPC wrappers (`cpa_create_share_token`, `cpa_list_share_tokens`, `cpa_revoke_share_token`, `cpa_list_user_roles`, `cpa_upsert_user_role`, `cpa_delete_user_role`).
- `supabaseClient.js` — Directory/workspace loading, clip frames, match stats, comments, frame flags, training plan, atomic `logDrillPractice` RPC, 3-tier recording media storage (prefers companion `cricket_analyses` row `<= 8 MB` for secure player playback + private Storage `coach-recordings` signed URLs + `IndexedDB`), clip metadata/delete, batch fetch. Routes reads through redacted `cpa_*` RPCs when in Player mode.
- `localCache.js` — IndexedDB cache (v4, includes `recordings`, `field_snapshot`, and `field_outbox` stores).
- `fieldStorage.js` — Offline-first Field Mode snapshot cache, FIFO concurrency-locked outbox queue (`flushOutboxQueue`), and Supabase sync executors (`session_update`, `team_note`, `player_note`, `voice_memo`, `field_plan_save`).
- `aiAnalysis.js` — Gemini single-clip analysis, session summary, Batch Jobs API (`submit`/`check`/`import`), exported `callGeminiJson` (with `modelOverride` + `AbortSignal`), `generateAiTeamSessionDraft` (injects philosophy, `teamScratchpad`, `teamStatsContext`, `previousReview`, and session `memo`).
- `statVideoBridge.js` — Pure Stat-to-Video matching engine (`buildClipIndex`, `resolveStudioPlayerName`, `findClipsForStat`, `findClipsForMatchDate`, `findClipsForMatchRow`, `findClipsForDismissal`) bridging PlayCricket matches/scorecards/dismissals/query rows directly to Studio clips (exact date -> ±3 day window -> player library fallback).
- `matchExplorerData.js` — Option G-compatible PlayCricket Query Lab engine (`cpa_coach_readonly_query` wrapper + `run_readonly_query` fallback), SQL validator, zero-API-key `buildInstantPresets`, catalog cheat-sheet caching, CSV export, local saved chats/queries, and multi-step `askMatchExplorerAI`.
- `audience.js` — `getAudienceCapabilities(mode)` (`owner` | `coach` | `player`, includes `canManageModels` and `canManageAccess`), drill/recording visibility helpers, `buildShareUrl` (opaque `#token=` + legacy `#share=` fallback).
- `coachingData.js` — Coach workspace sync (`coach_team`, `custom_drills`, `coach_philosophy`), preserves `fieldPlans` on `coach_team` (`saveTeamFieldPlans`), PlayCricket catalog via `cpa_coach_readonly_query` RPC (falls back to `run_readonly_query` only if missing), `clearCoachTeamDetailCache`, favorites sync (`cpa_coach_favorite_teams_v1`), `fetchCoachTeamDetail` (cached per `season|team`), canonical initial-name resolution, `(player, match_key)` deduplication, match scorecards, dismissal/wicket-mode breakdowns, `classifyMatchResult`.
- `teamDrillLibrary.js` — 32 curated CA/ECB/Academy drills, `TTP_PHASE_GUIDES`, `COACHING_PHILOSOPHY_PRESETS`, `PHILOSOPHY_FIELDS`, `buildPhilosophyPromptSummary`.
- `idealCatalog.js` — Ideal Library catalog & finding-to-model matcher.
- `liveSession.js` — Supabase Realtime live sharing (frame/draw/laser/split sync).
- `playerMessage.js` — Session context gathering & draft/AI player message builder.
- `videoCapture.js` — Browser capture, trimming, and frame extraction helpers.

### Field Mode PWA (`v2-src/field/`, `v2-src/public/`, `v2-src/src/field/`)
- `field/index.html` — Multi-page Vite entry for `/v2/field/` (`viewport-fit=cover`, manifest, icons).
- `public/sw.js` — Service Worker (`cpa-field-`, precaches `./field/precache.json` generated by `vite.config.js`, bypasses Supabase/Gemini APIs, Network-First navigations, Cache-First assets).
- `public/field/` — `manifest.webmanifest`, `icon.svg`, `icon-192.png`, `icon-512.png`, plus generated `precache.json`.
- `src/field/fieldMain.js` — Field Mode shell, SW registration, `beforeinstallprompt` + iOS Home Screen hint, Option G Owner/Coach gating with offline grace mode, accessible single-row/mobile-bottom `role="tablist"`, auto-sync on `online`.
- `src/field/fieldGeometry.js` — Pure oval geometry engine (`FIELD_PRESETS`, `clampToFieldBounds`, `classifyFieldPosition` RHB/LHB aware, `flipFieldForHand`, `analyzeFieldSetup`).
- `src/field/trainingTimerPanel.js` — Live Training Timer & Drill Run-Sheet (wall-clock `endAtMs`, Web Audio chime + vibrate, Screen Wake Lock, Auto-next, Quick Session/Drill, Attendance tap chips, Session Review Notes).
- `src/field/voiceMemoPanel.js` — Offline-first `MediaRecorder` audio memos (player/team targets, visibility toggle), Quick Notes with tags, IndexedDB outbox queue with inline playback/retry/download.
- `src/field/fieldPlannerPanel.js` — Interactive SVG Touch Field Planner (11 draggable tokens, pointer capture + tap-to-move + Arrow-key nudge, RHB/LHB flip, live legality warnings, squad assignment, saved team `fieldPlans`, PNG export).
- `src/field/scorebookEngine.js` — Pure cricket scoring engine (`MATCH_FORMAT_PRESETS`, `recordBallEvent`, `undoLastBall`, `computeInningsStats`, `computeChaseInfo`, `buildScorecardText`, `buildScorecardCsv`).
- `src/field/gameDayPanel.js` — GameDay Command Center (match setup, SCA format rules, toss/status, Match-Day XI + C/WK toggles, Pre-Match Checklist, live Fair Rotation & Overs Board, notes, copy summary).
- `src/field/liveFeedEngine.js` — PlayCricket live feed fetcher (`matches`, `innings`, `deliveries`, `player_match_stats`) and delivery aggregator (`summarizeDeliveries`, `groupDeliveriesByOver`, `formatDeliveryChip`, `buildLiveMatchSummaryText`).
- `src/field/liveFeedPanel.js` — Auto-polling Live PlayCricket scoreboard (`30s` / `60s` / `2m` / `Paused`), visibility-aware pause/resume, offline snapshot fallback, recent overs, live batting/bowling scorecards, and FoW.
- `src/field/fieldStyles.css` — Mobile-first dark-slate styles with safe-area padding, `44px` coarse-pointer targets, container queries, 5-tab bottom bar, and shared `authGate.js` styles.

### UI Layer (`v2-src/src/ui/`)
- `authGate.js` — Full-page Sign-In / Share Link Unavailable / Unauthorized User gate plus native `<dialog>` Sign-In & Password Recovery modals (Email + Password, Magic Link, Forgot Password).
- `topBar.js` — Two-level **`Player Portal` | `Coach Portal`** switcher, player/discipline/date selectors, compact Player sub-tabs, Owner/Coach-only `Field Mode` link (`./field/`), right-side `Capture & Cut`, auth controls (`Sign In` / account pill + `Sign Out`), and RLS mode tooltip.
- `coachBrief.js` — Collapsible `Player Snapshot` brief, KPI cards (with clickable `Watch clips →` on latest match), bundled Batting/Bowling Active Drills, Match Stats (clickable Dismissal Breakdown chips + Match Log `Video` column built from `state.workspace.clips`), Session Summary, Session Recordings panel, `Generate Player Message`, direct `Generate Summary`/`Update Summary`.
- `videoWorkbench.js` — Main video stage, arrow frame controls, expandable drawing tools, Frame Strip (AI ±1 frame & manual flags), Clip Comments, Clip Recordings panel, Run AI / Edit Discipline / Delete Clip.
- `canvasDraw.js` — Shared drawing tools (`Free / Line / Arrow / Circle / Plumb / Angle`, 6 colours, widths) and MediaRecorder MIME picker.
- `splitView.js` — Side-by-side / Stacked / Overlay split comparison, dual play, per-surface drawings, live sync, `1280×720` composite recording saved to Clip/Session Recordings.
- `clipExplorer.js` — Cross-session Flag & Clip Explorer (Coach Flags + AI Themes tag cloud, filters, SVG rating trend sparkline, jump-to-frame).
- `trainingPlanPanel.js` — Editable training plan grouped by Batting / Bowling / Fielding / Fitness (`↑`/`↓`, master, delete, atomic `Practiced Today` RPC hook, `Player` ↔ `Coach Only`).
- `recordingsList.js` — Inline `<video>` playback, Download, visibility toggle, Jump to Clip, Delete.
- `matchExplorerPanel.js` — Coach-only **Match Explorer** panel (zero-API-key Instant Reports, AI Query Lab, Raw SQL, Match Tags, Saved Queries/Chats, CSV export, accessible sticky-header tables with auto-detected `Video` bridge column).
- `coachingHub.js` — Coach Portal (`Teams & Plans`, `Match Explorer`, `Drill Library`, `Philosophy & AI`), `openSubTab` & `reset()` hooks, pinned `My Teams` bar, searchable `Browse Teams` modal with `★` starring, Team Hero card with `Match Explorer →` button, pitch SVG watermark & Last-5 Form Strip, season selector, clickable roster, inline Player Season Stats & Match Log (with `Video` column), Recent Results (with `Video` pills & clickable scorecards featuring `Video` columns), Team Season Stats, collapsible `Next Session Prep Notes`, collapsible `Team Training Sessions` with `AI Draft Session` and `Field Timer →` deep link.
- `captureView.js` — Capture & Cut workflow with Auto-Find, zoom-to-clip, movable start/end markers, empty default player name.
- `idealLibrary.js` — Ideal Reference Library (read-only shot/angle pills and no Remove button when `!audience.canManageModels`; Model Vault removed).
- `shareDialog.js` — **Share & Access Control** modal (`Share Links` with revocable opaque `#token=` generation & list, `Team Access` role CRUD, `Security SQL` two-step SQL installer with Owner email injection & live status).
- `commentThread.js` — Reusable comment thread with `readOnly` prop.
- `liveBar.js`, `aiStatusBar.js`, `batchJobsDialog.js`, `aiSettingsDialog.js`, `commandPalette.js` — Supporting controls and dialogs (`Cmd+K` includes Owner/Coach-only `Open Field Mode`).

### SQL Migrations (`v2-src/sql/`)
- `01_option_g_install.sql` — Step 1 safe install (`app_user_roles`, `share_tokens`, `SECURITY DEFINER` helpers with `search_path = public, extensions`, JSONB player redaction RPCs, `cpa_coach_readonly_query`, coach update guard trigger, Owner bootstrap seed). Keeps legacy v1 (`index.html`) working.
- `02_option_g_lockdown.sql` — Step 2 full `anon` lockdown (pre-flight linked-Owner guard, RLS on `cricket_analyses` and PlayCricket tables, `security_invoker = true` on `player_season_stats` view, revoke direct `run_readonly_query`, private `coach-recordings` bucket).

## 4. Supabase Data Conventions
- `cricket_analyses` holds player clip sessions AND special non-player records:
  - `discipline: 'coach_team'` (`team_pc_<slug>` or custom id) — stores `teamMeta` (`players`, `trainingSessions`, `scratchpad`, `fieldPlans`, `gameDays`).
  - `discipline: 'custom_drills'` (`custom_drill_library`) — custom coach drill library.
  - `discipline: 'coach_philosophy'` (`coach_philosophy_global`) — coaching philosophy & AI directives.
  - `discipline: 'live_training'` — companion recording storage rows (`<= 8 MB`) and `live_watch_control` (skipped by v1 & v2 player directories).
- **Access control tables:**
  - `app_user_roles` — maps confirmed Supabase Auth emails/UIDs to `owner` | `coach` | `player` (+ `allowed_players`).
  - `share_tokens` — SHA-256 hashed opaque share tokens (`player` | `coach`, optional `expires_at`, `revoked_at`, usage counters). Never readable directly by `anon`.
- **RLS & redaction rules:**
  - `cpa_is_owner()` strictly checks Supabase Auth (never trusts a share token).
  - Player RPCs evaluate an explicitly passed `p_token` BEFORE `auth.uid()` so Owners testing a `#token=` link in the same browser see true server-redacted data.
  - `cpa_redact_report_for_player` strips Coach Only drills, `comments`, `plan`, `outcomes`, `prepNotes`, `reviewNotes`, and Coach Only `coachVoiceovers`.
- **PlayCricket tables:** `matches`, `innings`, `deliveries`, `player_season_stats`, `player_match_stats`, and `cpa_coach_readonly_query` wrapper over `run_readonly_query` (`GROUP BY season, team`, limit 500 to avoid PostgREST row caps).
- **Stage 1 pairs cricket rule:** In Stage 1 matches (`is_stage_1 = true` or grade matches `Stage 1`), raw `innings.total_score` holds runs off bat + standard extras, and `deliveries` (`is_wicket = true`) holds the true wicket count (since a batter can be dismissed multiple times). Both Field Mode (`liveFeedEngine.js`) and Coach Portal (`coachingData.js`) compute display totals as `rawScore + (oppDeliveryWickets * 4)`.
- **Deduplication rule:** PlayCricket sometimes mixes `"R Edwards"` and `"Roman Edwards"` for the same `match_key`. Resolve unambiguous initial-style names to full names and deduplicate by `(canonicalPlayerLower, match_key)` before aggregating season totals.
- **Metadata preservation:** `upsertTeamLocal` in `coachingHub.js` preserves PlayCricket catalog fields (`seasons`, `latestSeason`, `matchCount`, `playerCount`, `rosterLoaded`, `fieldPlans`, `gameDays`, `isFavorite`) across saves.

## 5. Completed State
- **Player Portal:** Studio workbench, Frame Strip & flags, Comments, Recordings persistence & inline preview, Split View composite recording & drawings, Ideal Library, Capture & Cut, AI single-clip / Batch Jobs / Session Summary, Flag & Clip Explorer, Editable Training Plan (bundled Batting/Bowling), Role-Scoped Sharing (`Access` button), Clickable Match Log & Dismissal-to-Video links, Player Snapshot opens collapsed.
- **Coach Portal:** Two-level Portal switcher, Pinned `My Teams` + `Browse Teams` modal, Team Hero with pitch watermark, `Match Explorer →` button & Last-5 Form Strip, Season selector, Clickable squad & Player Season Stats/Match Log inspector (with `Video` column), Recent Results (with Stage 1 adjusted scores, `Video` pills & clickable scorecards featuring team totals + bonus breakdown), Team Season Stats (`Batting` | `Bowling` tabs), `Next Session Prep Notes`, `Team Training Sessions` with `AI Draft Session`, 32-drill library + custom drills, Philosophy & AI Directives, **Match Explorer** tab (`Instant Reports`, AI Query Lab, Raw SQL, Match Tags, CSV export, Stat-to-Video bridge), all `Teams & Plans` sections open collapsed.
- **Option G (Access Control & RLS):** Live in Supabase. Hybrid Supabase Auth (Email + Password, Magic Link, Recovery) + revocable opaque `#token=` share links with server-side JSONB redaction + two-step SQL rollout + `Share & Access Control` modal + `verify_option_g.cjs`.
- **F2 (Match Explorer & Clickable Stat-to-Video Bridge):** `statVideoBridge.js`, `matchExplorerData.js`, `matchExplorerPanel.js`, wired into both portals and `Cmd+K`, verified by `verify_f2.cjs`.
- **Option C1 (`/v2/field/` Offline-First Oval PWA):** Multi-page Vite build, Service Worker + `precache.json`, IndexedDB v4 snapshot & outbox sync queue, Training Timer & Drill Run-Sheet (expandable drill details, Delete Session, Refresh, cloud-authoritative session sync), Voice Memos & Quick Notes, Touch Field Planner (`fieldGeometry.js`), Owner/Coach-only Studio links, verified by `verify_c1.cjs`.
- **Option C2 (GameDay + Live PlayCricket Feed & Adapter):** Match setup, XI/C/WK & Pre-Match Checklist, live Fair Rotation & Overs Board (`gameDayPanel.js`), auto-polling Live PlayCricket Feed (`liveFeedPanel.js`) with Stage 1 `+4` opponent-wicket bonus rules, 1-tap `hyper-processor` Edge Function relay triggering `sca-scorebook-generator/.github/workflows/watch-live-match.yml`, remote stop via `live_watch_control`, verified by `verify_c2.cjs`.
- **Player Switching & v1 Retirement:** Atomic player switching with request tokens, case/whitespace-safe queries, and race guards (`verify_player_switch.cjs`); legacy v1 disabled with root `index.html` redirecting to `./v2/`.

## 6. Remaining Roadmap
1. ~~**F2:** Match Explorer & Clickable Stat-to-Video Bridge.~~ (Complete)
2. ~~**Option C:** `/v2/field/` Offline-First Oval & Match-Day PWA (C1 + C2 + Live PlayCricket Adapter).~~ (Complete)
3. ~~**Option G:** Hardened Server-Side Per-Role Access Control (Supabase Auth / signed share tokens + RLS).~~ (Complete & active in Supabase)
