---
name: v2testing
description: Track and manage Tim's Cricket Studio v2 manual testing checklist in V2_TESTING.md. Trigger whenever Tim types /v2testing <test item> to add a test, /v2testing (with nothing after it) to list open tests, /v2testing pass <item> (or done <item>) to mark a test passed, or /v2testing remove <item> to remove one.
---
# Cricket Studio v2 Testing Checklist (`/v2testing`)

Run this local workspace workflow whenever Tim invokes `/v2testing` to record, list, or complete manual tests for Cricket Studio v2 in `V2_TESTING.md` at the repository root.

## Reference

- **Checklist File:** `V2_TESTING.md` (at the root of `cricket-player-analysis`)
- **Timezone:** `Australia/Sydney` (always format dates as `YYYY-MM-DD` in Sydney local time)

## Step 1: Determine Mode

- **List mode** — Tim typed `/v2testing` with nothing after it (or asked to view his v2 tests):
  1. Read `V2_TESTING.md`.
  2. Show a clean, numbered list of all items under **`## Open Tests`** (and mention how many items are under **`## Passed / Completed`**).
  3. If no open tests exist yet, say the list is empty and remind Tim he can add one with `/v2testing <test>`.

- **Add mode** — Tim typed `/v2testing <test item>` (anything not starting with `pass `, `done `, `remove `, or `delete `):
  1. Resolve today's date in `Australia/Sydney` (`YYYY-MM-DD`).
  2. Cleanly capitalize the test description while preserving Tim's wording and specifics (e.g. device, view, or edge case).
  3. Read `V2_TESTING.md` and check for duplicates.
  4. Add the new item at the **top** of **`## Open Tests`** (removing the empty placeholder line if present):
     ```markdown
     - [ ] **<Test description>** — *Added YYYY-MM-DD*
     ```
  5. Commit and push `V2_TESTING.md` automatically (`git add V2_TESTING.md && git commit -m "v2testing: add <short summary>" && git push origin main`).
  6. Reply in 1–2 lines confirming what was added, with a clickable link to `V2_TESTING.md`.

- **Pass / Complete mode** — Tim typed `/v2testing pass <item>` or `/v2testing done <item>`:
  1. Read `V2_TESTING.md` and find the matching item under **`## Open Tests`** (match by keywords or number).
  2. Remove it from **`## Open Tests`** (restore the empty placeholder if none remain) and add it to the **top** of **`## Passed / Completed`** (removing the empty placeholder if present):
     ```markdown
     - [x] **<Test description>** — *Passed YYYY-MM-DD*
     ```
  3. Commit and push `V2_TESTING.md` automatically (`git add V2_TESTING.md && git commit -m "v2testing: pass <short summary>" && git push origin main`).
  4. Reply in 1–2 lines confirming the item was marked passed.

- **Remove mode** — Tim typed `/v2testing remove <item>` or `/v2testing delete <item>`:
  1. Read `V2_TESTING.md`, remove the matching item, and restore the section placeholder if empty.
  2. Commit and push `V2_TESTING.md` automatically.
  3. Reply in 1–2 lines confirming removal.
