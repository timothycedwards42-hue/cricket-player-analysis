# Cricket Player Analysis — v2 Cloud Handoff

Use this document to pick up development seamlessly in a fresh conversation (local or remote cloud sandbox) on `timothycedwards42-hue/cricket-player-analysis`.

## 1. Repo & Build Setup
- **Legacy v1:** Root `index.html` (~46,900 lines). **Leave untouched** when working on v2.
- **Parallel Studio v2:** Source lives in `v2-src/`, Vite builds output directly into `v2/` for GitHub Pages.
- **Build & Regression Check (run after every v2 change):**
  ```bash
  npm --prefix v2-src run build && node v2-src/scripts/verify_audit.cjs
  ```
- **Git hygiene:** Stage/commit only `v2-src` and `v2`. Never modify root `index.html` or commit local untracked helper files (e.g. `start_yt_bridge.command`).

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
- `localCache.js` — IndexedDB cache (v3, includes `recordings` store).
- `aiAnalysis.js` — Gemini single-clip analysis, session summary, Batch Jobs API (`submit`/`check`/`import`), `generateAiTeamSessionDraft` (injects philosophy, `teamScratchpad`, `teamStatsContext`, `previousReview`, and session `memo`).
- `audience.js` — `getAudienceCapabilities(mode)` (`owner` | `coach` | `player`, includes `canManageModels` and `canManageAccess`), drill/recording visibility helpers, `buildShareUrl` (opaque `#token=` + legacy `#share=` fallback).
- `coachingData.js` — Coach workspace sync (`coach_team`, `custom_drills`, `coach_philosophy`), PlayCricket catalog via `cpa_coach_readonly_query` RPC (falls back to `run_readonly_query` only if missing), `clearCoachTeamDetailCache`, favorites sync (`cpa_coach_favorite_teams_v1`), `fetchCoachTeamDetail` (cached per `season|team`), canonical initial-name resolution, `(player, match_key)` deduplication, match scorecards, dismissal/wicket-mode breakdowns, `classifyMatchResult`.
- `teamDrillLibrary.js` — 32 curated CA/ECB/Academy drills, `TTP_PHASE_GUIDES`, `COACHING_PHILOSOPHY_PRESETS`, `PHILOSOPHY_FIELDS`, `buildPhilosophyPromptSummary`.
- `idealCatalog.js` — Ideal Library catalog & finding-to-model matcher.
- `liveSession.js` — Supabase Realtime live sharing (frame/draw/laser/split sync).
- `playerMessage.js` — Session context gathering & draft/AI player message builder.
- `videoCapture.js` — Browser capture, trimming, and frame extraction helpers.

### UI Layer (`v2-src/src/ui/`)
- `authGate.js` — Full-page Sign-In / Share Link Unavailable / Unauthorized User gate plus native `<dialog>` Sign-In & Password Recovery modals (Email + Password, Magic Link, Forgot Password).
- `topBar.js` — Two-level **`Player Portal` | `Coach Portal`** switcher, player/discipline/date selectors, compact Player sub-tabs, right-side `Capture & Cut`, auth controls (`Sign In` / account pill + `Sign Out`), and RLS mode tooltip.
- `coachBrief.js` — Collapsible `Player Snapshot` brief, KPI cards, bundled Batting/Bowling Active Drills, Match Stats, Session Summary (Strength/Weakness/Risk pills), Session Recordings panel, `Generate Player Message`, direct `Generate Summary`/`Update Summary`.
- `videoWorkbench.js` — Main video stage, arrow frame controls, expandable drawing tools, Frame Strip (AI ±1 frame & manual flags), Clip Comments, Clip Recordings panel, Run AI / Edit Discipline / Delete Clip.
- `canvasDraw.js` — Shared drawing tools (`Free / Line / Arrow / Circle / Plumb / Angle`, 6 colours, widths) and MediaRecorder MIME picker.
- `splitView.js` — Side-by-side / Stacked / Overlay split comparison, dual play, per-surface drawings, live sync, `1280×720` composite recording saved to Clip/Session Recordings.
- `clipExplorer.js` — Cross-session Flag & Clip Explorer (Coach Flags + AI Themes tag cloud, filters, SVG rating trend sparkline, jump-to-frame).
- `trainingPlanPanel.js` — Editable training plan grouped by Batting / Bowling / Fielding / Fitness (`↑`/`↓`, master, delete, atomic `Practiced Today` RPC hook, `Player` ↔ `Coach Only`).
- `recordingsList.js` — Inline `<video>` playback, Download, visibility toggle, Jump to Clip, Delete.
- `coachingHub.js` — Coach Portal (`Teams & Plans`, `Drill Library`, `Philosophy & AI`), `reset()` cache purge on sign-out, pinned `My Teams` bar, searchable `Browse Teams` modal with `★` starring, Team Hero card with pitch SVG watermark & Last-5 Form Strip, season selector, clickable roster, inline Player Season Stats & Match Log panel, Recent Results with clickable scorecards, Team Season Stats (`Batting` | `Bowling` tabs, KPI tiles, stacked dismissal/wicket-mode bar, proportional data bars), collapsible `Next Session Prep Notes` inbox (auto-fed to AI Draft, archives to dated session `prepNotes` & clears inbox on create), collapsible `Team Training Sessions` with `AI Draft Session`, segmented multi-colour session timeline, editable dated `Session Prep Notes` & `Post-Session Review`.
- `captureView.js` — Capture & Cut workflow with Auto-Find, zoom-to-clip, movable start/end markers, empty default player name.
- `idealLibrary.js` — Ideal Reference Library (read-only shot/angle pills and no Remove button when `!audience.canManageModels`; Model Vault removed).
- `shareDialog.js` — **Share & Access Control** modal (`Share Links` with revocable opaque `#token=` generation & list, `Team Access` role CRUD, `Security SQL` two-step SQL installer with Owner email injection & live status).
- `commentThread.js` — Reusable comment thread with `readOnly` prop.
- `liveBar.js`, `aiStatusBar.js`, `batchJobsDialog.js`, `aiSettingsDialog.js`, `commandPalette.js` — Supporting controls and dialogs.

### SQL Migrations (`v2-src/sql/`)
- `01_option_g_install.sql` — Step 1 safe install (`app_user_roles`, `share_tokens`, `SECURITY DEFINER` helpers with `search_path = public, extensions`, JSONB player redaction RPCs, `cpa_coach_readonly_query`, coach update guard trigger, Owner bootstrap seed). Keeps legacy v1 (`index.html`) working.
- `02_option_g_lockdown.sql` — Step 2 full `anon` lockdown (pre-flight linked-Owner guard, RLS on `cricket_analyses` and PlayCricket tables, `security_invoker = true` on `player_season_stats` view, revoke direct `run_readonly_query`, private `coach-recordings` bucket).

## 4. Supabase Data Conventions
- `cricket_analyses` holds player clip sessions AND special non-player records:
  - `discipline: 'coach_team'` (`team_pc_<slug>` or custom id) — stores `teamMeta` (`players`, `trainingSessions`, `scratchpad`).
  - `discipline: 'custom_drills'` (`custom_drill_library`) — custom coach drill library.
  - `discipline: 'coach_philosophy'` (`coach_philosophy_global`) — coaching philosophy & AI directives.
  - `discipline: 'live_training'` — companion recording storage rows (`<= 8 MB`, skipped by v1 & v2 player directories).
- **Access control tables:**
  - `app_user_roles` — maps confirmed Supabase Auth emails/UIDs to `owner` | `coach` | `player` (+ `allowed_players`).
  - `share_tokens` — SHA-256 hashed opaque share tokens (`player` | `coach`, optional `expires_at`, `revoked_at`, usage counters). Never readable directly by `anon`.
- **RLS & redaction rules:**
  - `cpa_is_owner()` strictly checks Supabase Auth (never trusts a share token).
  - Player RPCs evaluate an explicitly passed `p_token` BEFORE `auth.uid()` so Owners testing a `#token=` link in the same browser see true server-redacted data.
  - `cpa_redact_report_for_player` strips Coach Only drills, `comments`, `plan`, `outcomes`, `prepNotes`, `reviewNotes`, and Coach Only `coachVoiceovers`.
- **PlayCricket tables:** `matches`, `player_season_stats`, `player_match_stats`, and `cpa_coach_readonly_query` wrapper over `run_readonly_query` (`GROUP BY season, team`, limit 500 to avoid PostgREST row caps).
- **Deduplication rule:** PlayCricket sometimes mixes `"R Edwards"` and `"Roman Edwards"` for the same `match_key`. Resolve unambiguous initial-style names to full names and deduplicate by `(canonicalPlayerLower, match_key)` before aggregating season totals.
- **Metadata preservation:** `upsertTeamLocal` in `coachingHub.js` preserves PlayCricket catalog fields (`seasons`, `latestSeason`, `matchCount`, `playerCount`, `rosterLoaded`, `isFavorite`) across saves.

## 5. Completed State
- **Player Portal:** Studio workbench, Frame Strip & flags, Comments, Recordings persistence & inline preview, Split View composite recording & drawings, Ideal Library, Capture & Cut, AI single-clip / Batch Jobs / Session Summary, Flag & Clip Explorer, Editable Training Plan (bundled Batting/Bowling), Role-Scoped Sharing, Player Snapshot opens collapsed.
- **Coach Portal:** Two-level Portal switcher, Pinned `My Teams` + `Browse Teams` modal, Team Hero with pitch watermark & Last-5 Form Strip, Season selector, Clickable squad & Player Season Stats/Match Log inspector, Recent Results with clickable scorecards, Team Season Stats (`Batting` | `Bowling` tabs, KPI tiles, stacked breakdown bar, proportional bar fills), `Next Session Prep Notes` inbox that feeds `AI Draft Session` and archives onto dated sessions (clears inbox on create), `AI Draft Session` fed by prep notes + PlayCricket stats + last review + philosophy, segmented multi-colour session timeline, 32-drill library + custom drills, Philosophy & AI Directives, all sections open collapsed.
- **Option G (Access Control & RLS):** Hybrid Supabase Auth (Email + Password, Magic Link, Recovery) for Owner & Coaches + revocable opaque `#token=` share links with server-side JSONB redaction for Players/Parents & optional Coach links + two-step SQL rollout (`01_option_g_install.sql` -> `02_option_g_lockdown.sql`) + `Share & Access Control` modal (`Share Links`, `Team Access`, `Security SQL`) + `v2-src/scripts/verify_option_g.cjs`.

## 6. Remaining Roadmap
1. **F2:** Match Explorer & Clickable Stat-to-Video Bridge.
2. **Option C:** `/v2/field/` Offline-First Oval & Match-Day PWA (Live Training Timer, Drill Run-Sheet, Offline Voice Memo, GameDay Command Center, Touch Field Planner, SCA Scorebook).
3. ~~**Option G:** Hardened Server-Side Per-Role Access Control (Supabase Auth / signed share tokens + RLS).~~ (Implemented — run Step 1 SQL, sign into v2, then run Step 2 Lockdown SQL in Supabase.)
