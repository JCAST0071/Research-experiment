# Logic Puzzle Study

Participants open a GitHub Pages link. The site sends their ID, answers, timing, and chat messages to a Cloudflare Worker. The Worker checks IDs and scores answers, sends practice chat to Gemini when enabled, and writes research records through a Google Apps Script web app.

| Folder | What it contains |
| --- | --- |
| [docs](docs) | The public site. It uses plain HTML, CSS, and JavaScript, with no analytics or cookies. |
| [worker](worker) | The Worker and its Cloudflare deployment settings. |
| [apps-script](apps-script) | The code to paste into your Google Sheet's Apps Script editor. |

## 1. Create a Gemini API key

1. Sign in to [Google AI Studio](https://aistudio.google.com/apikey).
2. Choose **Create API key** and select or create a project. Copy the key for step 4.
3. Use `gemini-3.8-flash` for this study. The Worker defaults to that model, and you can change it in Cloudflare. Check key and billing setup in your AI Studio account before the pilot. [Google's API key guide](https://ai.google.dev/gemini-api/docs/api-key) · [Gemini 3.8 Flash documentation](https://ai.google.dev/gemini-api/docs/models/gemini-3.8-flash)

## 2. Create the Google Sheet and Apps Script web app

1. Create a blank Google Sheet and keep its sharing restricted to authorized researchers. Copy its spreadsheet ID, the part of the address between `/d/` and `/edit`.
2. In the Sheet, open **Extensions → Apps Script**. Replace the starter code with the contents of [Code.gs](apps-script/Code.gs) and save.
3. In Apps Script, open **Project Settings → Script properties → Add script property**. Each row has a **Property** field for the name and a **Value** field for what it stores. Add these two rows and click **Save script properties**.

   | Property | Value |
   | --- | --- |
   | `SPREADSHEET_ID` | Paste the spreadsheet ID you copied in step 1. |
   | `SHEET_TOKEN` | Paste a random password of at least 32 characters generated separately, for example with your password manager. Use that exact same value for the Cloudflare `SHEET_TOKEN` secret in section 4. |

   On macOS, you can also open Terminal and run `openssl rand -hex 32`. Copy the single line it prints into the **Value** field for `SHEET_TOKEN`.
4. Choose **Deploy → New deployment → Web app**. Set **Execute as** to **Me** and **Who has access** to **Anyone**, then choose **Deploy** and authorize access. The web app needs anonymous access so the Worker can call it. The script checks the private token before opening the Sheet. If your organization's account blocks this access setting, ask the account administrator about anonymous Apps Script deployments. [Google's web app setup guide](https://developers.google.com/apps-script/guides/web)
5. Copy the web app URL ending in `/exec` for step 4. Each tab and its header row are created when the first record of that type arrives.

Opening the `/exec` link in a browser can show **Script function not found: doGet**. That is expected. A browser link sends a GET request, and this script handles the Worker's POST requests through `doPost`. Use the `/exec` URL as the Cloudflare `SHEET_URL` secret. After connecting the Worker and site, submit a pilot session and check that a row appears in the `results` tab.

If you change the Apps Script code later, save it, then open **Deploy → Manage deployments**, edit the deployment, select **New version**, and deploy. Keep the existing deployment so its URL stays the same. [Google's deployment guide](https://developers.google.com/apps-script/concepts/deployments)

## 3. Deploy the Cloudflare Worker

1. Create a Cloudflare account and install [Node.js LTS](https://nodejs.org/en/download) on your computer. Wrangler is the Cloudflare tool you will use to deploy the Worker with its persistent chat counter.
2. Open Terminal on macOS or PowerShell on Windows. Type `cd ` (with a space after it), drag the `worker` folder into the window or type its full path in quotes, and press Enter.
3. Run the first command and complete sign-in in your browser. Then run the second command. If asked, allow `npx` to install Wrangler. If Cloudflare asks you to create a `workers.dev` subdomain, follow its setup and run the deploy command again.

   ```sh
   npx wrangler login
   npx wrangler deploy
   ```

4. Copy the `https://…workers.dev` URL printed by the deploy command. Keep this terminal folder handy for deployments after code edits. [Cloudflare Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)

If your terminal is in the top-level project folder next to this README, deploy updates with `npx wrangler deploy --config worker/wrangler.jsonc`. The explicit config selects the existing `logic-puzzle-experiment` Worker. If Wrangler offers to set up a new project and detects the `docs` folder, cancel the prompt and use the explicit config command.

## 4. Add the private values in Cloudflare

In the Cloudflare dashboard, open **Workers & Pages → logic-puzzle-experiment → Settings → Variables and Secrets**. Add each row below as a **Secret**, using the exact name shown. Save and deploy changes in the dashboard. Paste the puzzle bank, participant assignments, and prompts directly into their secret fields. Keep these values out of repository files and GitHub, including private repositories. [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

| Name | Value to enter |
| --- | --- |
| `GEMINI_API_KEY` | Replace `YOUR_KEY_HERE` with the key from Google AI Studio. |
| `GEMINI_MODEL` | `gemini-3.8-flash`. If changing it, choose a model that supports Generate Content, JSON structured output, and the `LOW` thinking level. |
| `SHEET_URL` | Replace `YOUR_APPS_SCRIPT_EXEC_URL` with the web app URL from step 2. |
| `SHEET_TOKEN` | The same private token you added in Apps Script. |
| `ALLOWED_ORIGIN` | The Pages site's origin, for example `https://YOUR_GITHUB_USERNAME.github.io`. Enter only the scheme and hostname, without the repository path or a trailing slash. Use the exact custom domain if you publish on one. |
| `GROUPS_JSON` | The participant assignments. Use the format below. |
| `PUZZLES_JSON` | The full puzzle bank. Use the format below. |
| `AI_INSTRUCTIONS_JSON` | The two instruction templates from your study brief. Use the format below. |

**Participant assignments.** Replace the example IDs with the codes you issue. Use long, randomly generated codes for real participants. IDs are case-sensitive and may use letters, numbers, hyphens, and underscores. The ID acts as the participant's access code. CORS restricts browser origins, and the same origin is shared by all Pages sites under one GitHub username.

```json
{"YOUR_NO_HELP_ID":"none","YOUR_ANSWER_ID":"answer","YOUR_HINT_ID":"hint"}
```

**Puzzle bank.** The example shows one entry's format. In Cloudflare, enter a single JSON list with six entries from the study brief. Use the IDs `practice-1`, `practice-2`, `a-1`, `a-2`, `b-1`, and `b-2`. Set the first pair's phase to `practice`, the next pair's phase to `test-a`, and the last pair's phase to `test-b`. Enter each puzzle's four statements in order, its answer as a single uppercase letter, and its worked solution for each practice puzzle. For test puzzles, use an empty string for the solution if your brief supplies only the answer. Separate entries with commas and use straight double quotes around text. Puzzle order within a phase follows list order. To adjust the number of puzzles, add or remove entries while keeping at least one in each phase and preserving unique IDs. Make changes between study runs so participants see a consistent puzzle bank.

```json
[
  {
    "id": "YOUR_PUZZLE_ID",
    "phase": "practice",
    "statements": ["STATEMENT_1", "STATEMENT_2", "STATEMENT_3", "STATEMENT_4"],
    "answer": "YOUR_ANSWER_LETTER",
    "solution": "YOUR_WORKED_SOLUTION"
  }
]
```

**AI instructions.** Paste the full answer and hint instructions from your study brief in place of the two placeholders below. Keep `[puzzle text]` literal in both templates and keep `[X]` and `[solution]` literal in the hint template. The Worker fills them for the current practice puzzle. Use a single line per value, or write line breaks as `\n` inside the quotes. The hint group receives short, reviewed responses selected with Gemini, with direct correctness feedback for simple guesses such as “Box B” after the first message. The answer group receives free-form help. Gemini receives chat text and the current practice prompt, including the private answer and solution for the hint condition. Review the pilot responses before collecting research data.

```json
{"answer":"YOUR_ANSWER_GROUP_INSTRUCTIONS","hint":"YOUR_HINT_GROUP_INSTRUCTIONS"}
```

## 5. Publish the participant site on GitHub Pages

1. Open [docs/config.js](docs/config.js) in a text editor. Replace the placeholder URL with your public Worker URL from step 3, leaving the quote marks in place.
2. On GitHub, create a repository, then upload the project with its folders preserved. The public site files go inside `docs`. If using the GitHub web uploader, drag the project folders into the upload area, and confirm that `docs/index.html` appears in the repository after committing. The site needs the Worker URL only. The repository can also hold the Worker and Apps Script source with its placeholders.
3. Open the repository's **Settings → Pages**. Under **Build and deployment**, select **Deploy from a branch**, choose your default branch, usually `main`, and choose **/docs**. Click **Save**. [GitHub Pages publishing instructions](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
4. Wait for the Pages address to appear in **Settings → Pages**. Open that address and verify that its origin matches `ALLOWED_ORIGIN`. Give participants the Pages address, their own ID, and the session number they should select.

## Launch the study

1. In Cloudflare, set `GROUPS_JSON` to your real participant assignments. Give each person a unique random ID, assign the conditions according to your study plan, and use the same ID for both sessions. Remove pilot IDs from the active list when you no longer need them. Save and deploy the secret.
2. Keep the pilot rows separate from the study analysis by filtering on their participant IDs. Open the connected Google Sheet and confirm that you can identify pilot rows in both `results` and `chat`.
3. Give each participant the GitHub Pages link, their own ID, and their assigned session number. Session 1 contains practice and Test A. Session 2 starts with Test B. Both tests prohibit the tip sheet and AI. Send Session 2 instructions when participants are due to take it.
4. Keep the puzzle bank, model, and prompts fixed during collection. The built-in practice helper records exchanges in your Sheet. Chats on a separate AI service need their own logging before they can be included in the same dataset.

## What the Sheet records

The `results` tab stores one row per participant, session, and completed phase. Practice saves results before Test A starts and leaves the estimate cell blank. The Worker stores answers, per-puzzle correctness and the total correct in the Sheet. Participants see a thank-you page after the test saves. A repeated submission for the same participant, session, and phase keeps the first saved row.

The `chat` tab stores two rows per successful exchange, one for the student and one for the assistant. Cloudflare also stores the conversation and message count so Gemini gets the actual prior turns and the limit of 20 messages per participant and practice puzzle survives reloads. A request accepted for processing uses one slot even if Gemini or the Sheet later fails. Use fresh pilot IDs before collecting live data.

Both tabs use the same columns in this order.

```text
participantId, session, phase, puzzleId, role, text, answers, correct, score,
estimatedScore, secondsSpent, tabSwitchCount, timestamp
```

`answers`, `correct`, and `secondsSpent` are JSON text. Each timing measures elapsed seconds from when a step appears until the participant advances, including time with the page hidden. Session 1 records the initial tip-sheet step in practice. Tests record the estimate step. Each phase counts transitions to hidden through `visibilitychange`, such as switching tabs or minimizing the window. Timestamps use UTC. Progress on an unfinished phase is held in the open page. Refreshing or closing it resets the on-screen flow. Already saved rows remain.

## Pilot checklist

If the site accepts your ID but the Practice screen shows **The service could not finish this request**, check the `PUZZLES_JSON` secret on the deployed Worker. Paste the complete list from its opening `[` to its closing `]`, including the practice entries. Paste only the JSON, without Markdown backticks or an extra pair of quotes around the list. Save and deploy the secret, then click **Try again** on the Practice screen.

If a **Saving your responses** screen shows an error, check that Cloudflare's `SHEET_URL` is the Apps Script deployment URL ending in `/exec`. In Apps Script, check that the deployment runs as **Me** with access set to **Anyone**, that `SPREADSHEET_ID` is the Sheet ID from section 2, and that the `SHEET_TOKEN` values match exactly in Apps Script and Cloudflare. After fixing the connection, click **Try again** on the existing screen to resend the responses.

To check whether Apps Script can open your Sheet, select `checkSheetSetup` in the Apps Script editor's function dropdown and click **Run**. Approve the spreadsheet permission if prompted. The **Execution log** should show **Sheet connection OK**. After clicking **Try again** on the participant site, open **Executions** in Apps Script and look for a new `doPost` entry. Its log identifies a token mismatch or write failure. If no new entry appears, check the deployment URL and access settings.

- [ ] **Invalid ID.** Try an ID absent from the secret. Confirm the page reports it as unrecognized and stays on consent.
- [ ] **No helper, Session 1.** Confirm the flow is consent, tip sheet, two practice puzzles, two Test A puzzles, estimate, and thank-you. Confirm that the tip sheet sits beside the practice puzzle on desktop and stacks on mobile. In practice, check an answer and confirm that only **Correct** or **Not correct** appears before **Next**, and that the answer is locked. Confirm Test A advances without feedback and displays the test restriction.
- [ ] **Answer helper, Session 1.** Confirm the AI Helper and tip sheet are both visible during practice and **Go to tip sheet** scrolls to the tip sheet. Ask for help and confirm a thinking indicator appears while waiting. Verify each completed exchange creates a student and assistant row. Confirm Test A hides both resources.
- [ ] **Hint helper, Session 1.** Ask for the answer or the prompt. Confirm the first reply asks what you have tried. Send a simple guess after the first message and check the feedback privately against the puzzle bank. Try requests for the full solution and verify replies stay within the reviewed choices.
- [ ] **Session 2.** Run Test B with pilot IDs, including one that enabled chat in Session 1. Confirm it begins directly with Test B, has two puzzles with the restriction sidebar, accepts estimates from 0 to 2, and finishes on the thank-you screen.
- [ ] **Data.** Make a known mix of correct and incorrect choices. Check the Sheet's correctness map, total score, and estimate against your private bank. Switch tabs during a puzzle, return, and verify the hidden count increases. Check timing includes the tip-sheet or estimate step as appropriate. Confirm neither score nor answer key appears in the browser's submit response.
- [ ] **Limits and privacy.** With a disposable helper ID, try a message over 500 characters, and verify a 21st message on the same puzzle is refused even after reload. Confirm another puzzle has its own limit. In the browser's Network panel, confirm config sends only validity and helper availability, and puzzle responses contain only IDs and statements.
- [ ] **Failure and mobile.** On a phone, confirm panels stack. Simulate an offline submission after choosing an estimate, reconnect, and use **Try again**. Check one results row is present and the thank-you screen appears after saving.
