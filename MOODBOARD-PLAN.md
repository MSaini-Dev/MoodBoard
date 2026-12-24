# Personal Moodboard

## Can it run for free?

**Yes for light personal use, within the free quotas.** Start with the existing two Node.js services and Supabase. The Jaipur map is small. The main constraints are original photos and videos, repeated downloads, and how long the servers stay awake. This is a design plan. The new modes below are not deployed features.

| Component | Recommended starting point | What to watch |
| --- | --- | --- |
| Frontend | Run the existing frontend on your own host if already available, or as a second Railway service. Keep the same-origin `/api` proxy. | A self-hosted machine must be online for remote access. A static-only host would need a replacement for the Node proxy. |
| Backend | Railway Free, with the existing password-only login and Supabase connection. | [Railway Free](https://docs.railway.com/pricing/free-plan) lists $5 of monthly resource usage shared across the project, up to three services, and 0.5 GB RAM per service. Idle services sleep, so the first request may be slow. |
| Records | Supabase Postgres for spaces, nodes, expenses, places, links and events. | [Supabase Free](https://supabase.com/pricing) lists 500 MB of database space. Projects can pause after a week of inactivity. |
| Media | Private Supabase Storage for original photos, receipts and attachments. Store references in Postgres. | Free includes 1 GB storage, 5 GB egress and a separate 5 GB cached egress allowance. The [Free upload ceiling](https://supabase.com/docs/guides/storage/uploads/file-limits) is 50 MB per file. |
| Map | Serve the Jaipur archive once and offer **Make available offline** on each device. | 5.22 MiB for the local archive. Download only a new version when it changes. Keep personal overlays separate. |

**First hosting fix.** In `backend/server.mjs`, the cleanup timer calls `cleanFiles()` every 30 seconds. Even with no pending deletions, it queries Supabase. Railway checks for outbound traffic before sleeping. This polling could keep the backend awake. Keep startup and deletion cleanup, retry failed jobs with backoff while active, and stop polling an empty queue. Verify actual sleep and spend in Railway before assuming a zero bill.

**Example storage budget.** 200 photos averaging 4 MB use about 800 MB before receipts, videos and persistent previews. The current thumbnail system reduces canvas traffic but does not shrink originals. Show storage usage, warn at 80%, and offer optional compression before upload. Never silently replace an original. Check usage after the first week and again after a month. Free hosting is not an unlimited archive or an uptime guarantee.

## One workspace, four modes

Keep the existing minimal canvas, Zinc shadcn controls and collapsible sidebar. Put **Board**, **Expenses**, **Map** and **Timeline** in the sidebar. Open Board by default. Each mode starts with the selected space and can switch to **All spaces**. The same record can be viewed in several modes without copying it.

| Mode | What I want to do |
| --- | --- |
| Board | Arrange a trip plan, inspiration photos, project notes, colors and tasks. Drag, resize, align, search and connect them. |
| Expenses | Enter a payment, attach its receipt, see totals and compare spending across dates, categories or places. |
| Map | Add my own labels and tags, open a place, and see visits, spending, photos and other activity there. |
| Timeline | Browse a day, month or date range. Jump from an event to its original item, map position or expense. |

Selecting **Show on map**, **Open in timeline** or **Open on board** preserves the current date and tag filters. Back returns to the previous view. Records with no location still appear in their original mode.

## What belongs on the board

| Item | Contents and interactions | Scope |
| --- | --- | --- |
| Text and headings | A heading, caption or reminder. Set size, weight, alignment and color. Snap to nearby edges or centers, or hold Alt to place freely. | Existing |
| Notes | A quick thought, shopping idea, journal entry or meeting note. Optional title, body, tags, time and place. | Add a plain Note shortcut. Markdown already works. |
| Markdown | Longer notes, checklists, tables, links, fenced code and formatted previews. | Existing |
| Custom node | Pick a title and icon for a person, project, idea or subject. Connect related records. | Existing. Add optional detail text in the editor. |
| Photos | One image per node, thumbnail on the canvas and original on demand. Add captions, capture time and place in details. | Existing image nodes. Add metadata. |
| Photo collections | Save a view such as “Jaipur weekend” by tag, date or place, or manually select photos for an album. Reuse the same files. | Add a gallery view. Keep individual nodes independent. |
| Colors and palettes | One color per node. Click to change it. Save ordered sets and copy hex codes from a palette view. | Existing color nodes. Add saved sets without grouping the canvas. |
| To-dos | Several tasks in one node, subcategories, completion and individual links. “Personal” can point to another To-do, “Work” to an App. | Existing. Add due dates and completion history. |
| Lists | Shopping, books, packing and wish lists. Use individual items or a multi-task To-do. | Existing |
| Key-value pairs | Non-secret facts such as a project ID, model number, website or preference. | Existing. Keep login secrets out of these fields. |
| Platform logins | **Platform**, **User ID** and **Password**. Support multiple accounts per platform. Link the account to an App without exposing credentials. | Proposed protected vault, described below |
| Apps | Project name, platform, URL and manual status for Vercel, Railway, Netlify and others. | Existing. Add a history of status changes. |
| Code | Small JavaScript or Python snippets, source and output, plus optional notebook files. Start execution only on request. | Existing |
| Files | PDF, video, receipt, document or other attachment. One original, with links to related records. | Existing |
| Expense | Amount, merchant, category, date, receipt and place. A board card opens the matching ledger entry. | Proposed |
| Place and event | A named pin or dated activity with links to photos, tasks, expenses and notes. | Proposed |

Useful later additions include bookmarks, voice notes with optional transcripts, recurring bills, subscriptions, warranties, trip itineraries and a daily journal. Prioritize records that benefit from time, location or connections.

### Private logins

The existing Moodboard password controls access to the website. Ordinary node content is readable by the app and searchable. **Do not store real platform passwords in the current key-value or Markdown nodes.**

- Start with a platform name, a masked account hint and a reference to an entry in a password manager. Leave the password in the manager.
- If an integrated vault is required, make it a separate protected feature with three user-facing fields. Use an audited encryption library, separate key management, an explicit unlock step, automatic locking, masked display and deliberate reveal/copy actions. Define recovery and test encrypted backups before storing real credentials.
- Keep secrets out of board responses, search indexes, URLs, logs, analytics, activity history, map overlays, general exports and offline caches. Do not send them to code runners. Use only an opaque reference when connecting an account.
- Review [OWASP cryptographic storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html) before implementation.

## Reference project examined

Use the local Jaipur archive and its visual palette. Build Moodboard's own controls, data model and APIs. Do not copy Arya's architecture, database, agents or routing services.

| Inspected source under `E:\Arya` | Finding and intended use |
| --- | --- |
| `backend\db\maps\jaipur.pmtiles` | 5,476,901 bytes, PMTiles v3, zoom levels 0–14, 16 vector layers. Use as the Jaipur basemap. The archive alone does not provide worldwide offline coverage. |
| `frontend\features\src\modules\maps\jaipurStyle.ts` | Dark land, parks, water, roads and label colors. The online world raster is separate. Exclude it from offline mode. |
| `frontend\features\src\modules\maps\MapsPage.tsx` and `backend\api\routes\maps.py` | Confirmed MapLibre, PMTiles and a range-capable archive endpoint. Use these findings to define the asset requirements only. |
| `backend\api\routes\map_tags.py` | Named markers have a description and coordinates. Moodboard gets independent places and many user-defined tags per place. |
| `backend\db\maps\Timeline.json` | 14,228,730 bytes, about 13.57 MiB. Structural inspection found 754 semantic segments and 22,003 raw signals. These are not visit counts. No personal coordinates or history are reproduced here. |
| `frontend\features\src\modules\maps\timelineData.ts` and `MapTimeline.tsx` | Distinguish visits, activity, timestamped paths and raw location readings. Import only what the owner chooses. |
| `backend\api\routes\expenses.py` | Existing CSV fields provide a useful optional import format. Use the Moodboard ledger as the new record source. |

### Jaipur colors

| Layer | Reference color |
| --- | --- |
| Background and label halo | `#0d0e11` |
| Land cover, land use, parks | `#181d1b`, `#212127`, `#1a2420` |
| Water and waterways | `#16232d`, `#2c4453` |
| Buildings and outlines | `#212227`, `#2a2c31` |
| Major, primary, tertiary and local roads | `#b3b0af`, `#77787e`, `#53555d`, `#34363d` |
| Place labels | `#cac8c8` |
| Selected path and glow | `#ffab5c`, `#ff741f` |

Retain visible OpenStreetMap contributors and BBBike attribution from the reference style. Verify distribution terms before publishing the archive. Package any required map fonts locally, including Hindi coverage. Provide independent switches for built-in place names, street names, **My labels** and **My tags**.

## Map mode

1. Click or long-press a location. Give it a name, custom text, optional description, icon, color and tags such as `work`, `family` or `food`. Keep the original latitude and longitude. Allow editing the display name without breaking linked records.
2. Choose a date range and filters for space, tag, activity type or expense category. Offer pins, a density view and an optional time-ordered path. Break paths across large time gaps. A line between samples is not proof of a route taken.
3. Open a pin to see visits, time spent where known, first/last activity, task completions, photos, notes, paid amount and receipts. Click a count to inspect contributing records.
4. Compare two periods at the same place or compare places within one period. Show absolute changes. Use “new activity” when there is no prior baseline instead of dividing by zero.
5. Keep **Unassigned** and **Outside Jaipur** filters. A missing basemap must never discard an event.

**Offline boundary.** Bundle the map viewer and style, then cache the versioned Jaipur archive on the chosen device. Read local bytes or support HTTP byte ranges. Offer a clear download state and remove-download action. Test pan, zoom, labels and reopening in airplane mode. A locally stored basemap alone does not make login, personal history, search providers, directions or edits available offline. Plan encrypted local records and conflict-aware sync separately if needed.

## Expenses mode

Use a ledger, compact summary cards, category breakdown, time chart and a map link. Default to INR and store amounts as integer paise. Keep transaction time distinct from entry creation time.

| Fields | Details |
| --- | --- |
| Required | Date, merchant or person, amount and status |
| Optional | Time, time zone, Online/Offline mode, category, subcategory, note, payment reference, receipt, space, tags, place and linked node |
| Status | Paid, Received or Failed. Track refunds and transfers explicitly to avoid treating them as new income or ordinary spending. |
| Import and export | CSV preview, field mapping, duplicate review, row errors and export of the filtered period. Omit sensitive payment identifiers by default. |

Show total paid, received, net cash flow, number of successful transactions, largest category, daily average and change from the preceding equal-length period. Failed transactions remain visible but contribute zero. Show daily average over all calendar days selected, including zero-spend days. For mixed currencies, group by currency unless an explicit conversion rate is recorded.

**Example.** Two payments of ₹250 and ₹150, a receipt of ₹100 and a failed ₹500 payment give ₹400 paid, ₹100 received and −₹300 net cash flow. Linking the ₹250 transaction to a photo and two notes must not increase spending.

## Personal timeline

Record when something happened, where it happened and how that information was obtained. Preserve the original timestamp and offset, normalize known times to UTC, and display in the selected zone, initially Asia/Kolkata. Keep date-only events as date-only. Do not invent midnight, GPS or duration for missing data.

| Source | Time and place rules |
| --- | --- |
| Photo | Prefer confirmed capture time and optional original EXIF GPS. Read metadata before generating previews. Show upload time separately. Ask before retaining GPS. |
| Expense | Use transaction date/time and an explicit place if available. A merchant name alone does not establish a location. |
| Task or project | Record creation, completion, reopening and status changes separately. A drag, resize or search does not create personal activity. |
| Note or file | Allow a user-entered event date and place. Label creation/upload time when it is the only time available. |
| Imported location history | Parse visits, activity segments and paths from a user-selected file. Raw readings are optional supporting evidence. Skip Wi-Fi scans and unrelated signals by default. |

### Matching and counting

1. Prefer a manual place assignment, then a confirmed GPS match. If an event has only a timestamp, suggest the place of a matching visit interval. Show the reason and allow confirmation, rejection or correction. Keep ambiguous matches unassigned.
2. Make the proximity radius configurable per place. Use accuracy estimates when available. Preserve raw coordinates separately from adjusted pins. Do not silently move historical events when a pin changes.
3. Count distinct visit intervals, distinct activities and distinct payments separately. Merge overlapping intervals at the same place for duration. Clip time spent to the selected period. Count each transaction ID once, regardless of links or tags.
4. Import in batches with a preview, date range, skipped-row count, duplicate detection and an undo option per import. Never place the original `Timeline.json` in public assets, a Git repository or an ordinary board response.
5. Provide day, week, month, year and custom ranges. A linked map updates as the timeline window changes. Support manual entries without continuous background tracking.

**How did my activity at a café change this month?** If the previous month had two visits and ₹600 paid, and this month has three visits, six photos and ₹900 paid, show **one more visit** and **₹300 more spent**. The photos belong to the visits and do not count as six extra visits.

## Implementation order and checks

1. **Hosting and privacy.** Stop idle polling, monitor resource use, keep private files authenticated and verify backups. Test cold start and login after sleep.
2. **Shared records.** Add optional event time, source, place and tags. Support a plain note and saved photo/color views. Reuse existing node and file IDs.
3. **Expenses.** Add the ledger, CSV preview and basic summaries. Verify the example totals above and repeat-import behavior.
4. **Map.** Integrate only the Jaipur archive and colors. Add custom labels, pins, tag filters and offline basemap download. Verify the map with the network disabled.
5. **Timeline.** Add opt-in imports, confirmed matches and comparisons. Test one visit with several photos and payments, overlapping visits, missing times and a month boundary.
6. **Credentials.** Start with password-manager references. Treat an integrated vault as a separate project with its own security review.

Keep the modes lightweight. Load map and charts on demand. Fetch events by time range and visible map area. Index event time, place and space. Keep original files out of board JSON. Give every imported record a source ID so edits, deduplication and deletion can be traced.
