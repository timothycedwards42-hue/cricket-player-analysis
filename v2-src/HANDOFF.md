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
- `supabaseClient.js` — Directory/workspace loading, clip frames, match stats, comments, frame flags, training plan, 3-tier recording media storage (`IndexedDB` + Supabase Storage `coach-recordings` + companion `cricket_analyses` row `<= 8 MB`), clip metadata/delete, batch fetch.
- `localCache.js` — IndexedDB cache (v3, includes `recordings` store).
- `aiAnalysis.js` — Gemini single-clip analysis, session summary, Batch Jobs API (`submit`/`check`/`import`), `generateAiTeamSessionDraft` (injects philosophy, `teamScratchpad`, `teamStatsContext`, `previousReview`, and session `memo`).
- `audience.js` — `getAudienceCapabilities(mode)` (`owner` | `coach` | `player`), drill/recording visibility helpers, `buildShareUrl`.
- `coachingData.js` — Coach workspace sync (`coach_team`, `custom_drills`, `coach_philosophy`), PlayCricket catalog via `run_readonly_query` RPC, favorites sync (`cpa_coach_favorite_teams_v1`), `fetchCoachTeamDetail` (cached per `season|team`), canonical initial-name resolution, `(player, match_key)` deduplication, match scorecards, dismissal/wicket-mode breakdowns, `classifyMatchResult`.
- `teamDrillLibrary.js` — 32 curated CA/ECB/Academy drills, `TTP_PHASE_GUIDES`, `COACHING_PHILOSOPHY_PRESETS`, `PHILOSOPHY_FIELDS`, `buildPhilosophyPromptSummary`.
- `idealCatalog.js` — Ideal Library catalog & finding-to-model matcher.
- `liveSession.js` — Supabase Realtime live sharing (frame/draw/laser/split sync).
- `playerMessage.js` — Session context gathering & draft/AI player message builder.
- `videoCapture.js` — Browser capture, trimming, and frame extraction helpers.

### UI Layer (`v2-src/src/ui/`)
- `topBar.js` — Two-level **`Player Portal` | `Coach Portal`** switcher, player/discipline/date selectors, compact Player sub-tabs, right-side `Capture & Cut` button.
- `coachBrief.js` — Collapsible `Player Snapshot` brief, KPI cards, bundled Batting/Bowling Active Drills, Match Stats, Session Summary (Strength/Weakness/Risk pills), Session Recordings panel, `Generate Player Message`, direct `Generate Summary`/`Update Summary`.
- `videoWorkbench.js` — Main video stage, arrow frame controls, expandable drawing tools, Frame Strip (AI ±1 frame & manual flags), Clip Comments, Clip Recordings panel, Run AI / Edit Discipline / Delete Clip.
- `canvasDraw.js` — Shared drawing tools (`Free / Line / Arrow / Circle / Plumb / Angle`, 6 colours, widths) and MediaRecorder MIME picker.
- `splitView.js` — Side-by-side / Stacked / Overlay split comparison, dual play, per-surface drawings, live sync, `1280×720` composite recording saved to Clip/Session Recordings.
- `clipExplorer.js` — Cross-session Flag & Clip Explorer (Coach Flags + AI Themes tag cloud, filters, SVG rating trend sparkline, jump-to-frame).
- `trainingPlanPanel.js` — Editable training plan grouped by Batting / Bowling / Fielding / Fitness (`↑`/`↓`, master, delete, `Practiced Today`, `Player` ↔ `Coach Only`).
- `recordingsList.js` — Inline `<video>` playback, Download, visibility toggle, Jump to Clip, Delete.
- `coachingHub.js` — Coach Portal (`Teams & Plans`, `Drill Library`, `Philosophy & AI`), pinned `My Teams` bar, searchable `Browse Teams` modal with `★` starring, Team Hero card with pitch SVG watermark & Last-5 Form Strip, season selector, clickable roster, inline Player Season Stats & Match Log panel, Recent Results with clickable scorecards, Team Season Stats (`Batting` | `Bowling` tabs, KPI tiles, stacked dismissal/wicket-mode bar, proportional data bars), collapsible `Next Session Prep Notes` inbox (auto-fed to AI Draft, archives to dated session `prepNotes` & clears inbox on create), collapsible `Team Training Sessions` with `AI Draft Session`, segmented multi-colour session timeline, editable dated `Session Prep Notes` & `Post-Session Review`.
- `captureView.js` — Capture & Cut workflow with Auto-Find, zoom-to-clip, movable start/end markers, empty default player name.
- `idealLibrary.js` — Ideal Reference Library (Model Vault removed).
- `shareDialog.js` — Share & Audience Views dialog (`Copy Player Link`, `Preview as Player`, `Copy Coach Link`, `Copy Coaching Hub Link`, `Preview as Coach`).
- `commentThread.js` — Reusable comment thread with `readOnly` prop.
- `liveBar.js`, `aiStatusBar.js`, `batchJobsDialog.js`, `aiSettingsDialog.js`, `commandPalette.js` — Supporting controls and dialogs.

## 4. Supabase Data Conventions
- `cricket_analyses` holds player clip sessions AND special non-player records:
  - `discipline: 'coach_team'` (`team_pc_<slug>` or custom id) — stores `teamMeta` (`players`, `trainingSessions`, `scratchpad`).
  - `discipline: 'custom_drills'` (`custom_drill_library`) — custom coach drill library.
  - `discipline: 'coach_philosophy'` (`coach_philosophy_global`) — coaching philosophy & AI directives.
  - `discipline: 'live_training'` — companion recording storage rows (`<= 8 MB`, skipped by v1 & v2 player directories).
- **PlayCricket tables:** `matches`, `player_season_stats`, `player_match_stats`, and `run_readonly_query` RPC (`GROUP BY season, team`, limit 500 to avoid PostgREST row caps).
- **Deduplication rule:** PlayCricket sometimes mixes `"R Edwards"` and `"Roman Edwards"` for the same `match_key`. Resolve unambiguous initial-style names to full names and deduplicate by `(canonicalPlayerLower, match_key)` before aggregating season totals.
- **Metadata preservation:** `upsertTeamLocal` in `coachingHub.js` preserves PlayCricket catalog fields (`seasons`, `latestSeason`, `matchCount`, `playerCount`, `rosterLoaded`, `isFavorite`) across saves.

## 5. Completed State (HEAD `03900f0`)
- **Player Portal:** Studio workbench, Frame Strip & flags, Comments, Recordings persistence & inline preview, Split View composite recording & drawings, Ideal Library, Capture & Cut, AI single-clip / Batch Jobs / Session Summary, Flag & Clip Explorer, Editable Training Plan (bundled Batting/Bowling), Role-Scoped Sharing, Player Snapshot opens collapsed.
- **Coach Portal:** Two-level Portal switcher, Pinned `My Teams` + `Browse Teams` modal, Team Hero with pitch watermark & Last-5 Form Strip, Season selector, Clickable squad & Player Season Stats/Match Log inspector, Recent Results with clickable scorecards, Team Season Stats (`Batting` | `Bowling` tabs, KPI tiles, stacked breakdown bar, proportional bar fills), `Next Session Prep Notes` inbox that feeds `AI Draft Session` and archives onto dated sessions (clears inbox on create), `AI Draft Session` fed by prep notes + PlayCricket stats + last review + philosophy, segmented multi-colour session timeline, 32-drill library + custom drills, Philosophy & AI Directives, all sections open collapsed.
- Latest built bundle at `03900f0`: `v2/index.html` `0.45 kB`, `index-B5zZG-Fw.css` `63.15 kB`, `index-ByosPzFu.js` `797.25 kB`.

## 6. Remaining Roadmap
1. **F2:** Match Explorer & Clickable Stat-to-Video Bridge.
2. **Option C:** `/v2/field/` Offline-First Oval & Match-Day PWA (Live Training Timer, Drill Run-Sheet, Offline Voice Memo, GameDay Command Center, Touch Field Planner, SCA Scorebook).
3. **Option G:** Hardened Server-Side Per-Role Access Control (Supabase Auth / signed share tokens + RLS).
