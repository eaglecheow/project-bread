# Bread

Bread turns mixed English and Mandarin speech into live text. Each listener chooses a caption mode and language. Bread never plays a translation aloud.

![Bread meeting code entry](docs/join.jpg)

## At a meeting

1. The host opens **Admin login**, enters the admin password and can [add meeting terms](#use-the-meeting-glossary) before selecting **Generate code**. Share the six-character code privately. The expiry time appears below the code in the host’s local time.
2. Enter the code on your own device. Choose a [caption mode and language](docs/captions.png). For mixed local speech, try [Malaysian Mandarin](#use-malaysian-mandarin). The globe switches the interface between English and Simplified Chinese.
3. Get everyone’s consent before choosing **Start microphone**. Grant the browser permission. Each listener’s microphone picks up the room independently. The host does not broadcast a shared audio feed.
4. Use **A−** and **A+** to adjust text size. In Standard mode, you can change language for the next clip.
5. **Stop microphone** turns off the mic immediately and finishes pending captions. **Leave meeting** cancels pending work and clears the text. The browser also clears it when the session expires or the page closes.

Anyone with a code can join during the three hours after the host generates it. Joining late, creating another code or signing out of the admin account leaves the original deadline unchanged.

### Choose a caption mode

Each listener starts in **Standard**. To change modes or switch languages while streaming, stop the microphone, wait for the last captions, then choose again. Your selection stays in this tab until you leave the meeting. Bread never switches modes automatically.

| Mode | How captions arrive | Languages |
| --- | --- | --- |
| Standard | Bread transcribes and translates short clips after a pause or when the buffer reaches six seconds. | English, Simplified Chinese, Traditional Chinese, Bahasa Melayu |
| Live + translate | OpenAI transcribes a continuous stream. Bread translates each phrase with matching HWMR terms and applies saved preset corrections. Mandarin speech can go straight to Chinese captions. | Same as Standard |
| Realtime Translate | OpenAI translates the stream directly. The text appears as it arrives. | English, Chinese without a script choice, Bahasa Melayu |

Both streaming modes send audio during pauses. Stop the microphone during breaks to avoid paying for silence. Realtime Translate also produces translated audio. The Worker discards that audio and sends only text to the browser.

**Live + translate** reconnects automatically after a brief outage. The microphone stays on while you see **Reconnecting to live captions**. Your settings, earlier lines and edits stay in the tab. Check any words spoken around the break with the speaker. If the microphone stops, follow the message on screen before you restart it.

For English captions, Standard and Live + translate use examples of Malaysian Mandarin mixed with English and Malay. By default they also use up to two recent captions to interpret the next phrase. For example, after a discussion about a church meeting, 交通 can mean “fellowship”. On a drive to Johor Bahru it can mean “traffic”.

With Malaysian Mandarin enabled, Standard can send the first clip after 2.5 seconds if the speaker pauses for 120 ms. From the five-second mark it can send any clip after 60 ms of quiet. The default setting waits for 120 ms of quiet in that last second.

Live + translate waits briefly for endings such as 可以吗 before it translates a request. If the final transcript changes a statement to a question or corrects a time, Live updates the caption in place. Realtime Translate uses a separate model.

### Use the meeting transcript

For **English** in **Standard** or **Live + translate**, get everyone’s consent and check **Use meeting transcript** before starting the microphone. Choose **View transcript** once speech arrives to read a snapshot of the recognized words. Reopen it for newer lines. The transcript can contain errors and gaps.

Bread keeps the original speech as text in this tab, including lines older than the 120 visible captions. It uses excerpts to interpret later phrases without feeding earlier English translations or your edits back into the model. Live recognition can still correct its own drafts.

**Earlier captions can change.** If a speaker clarifies a word, Bread can fix one short phrase in a previous English caption. For example, a later explanation about a church group can change “How was the traffic?” to “How was the fellowship?” Choose **Updated · Undo** beside the line to restore the old wording. Bread respects that choice for the line. It also skips captions you’re reviewing or have edited.

The model can suggest a correction in the same request as the new translation. This can increase token use. Bread checks the suggestion against the actual caption in your tab. It needs a unique source line among the transcript entries, a single matching phrase, and a caption still in the display history. It skips an already updated line. If Live retracts or replaces the speech behind a correction, Bread withdraws that correction. Updates can miss a mistake or introduce one. Check important details with the speaker.

Stopping the microphone keeps the transcript. Switching to another language or Realtime Translate pauses collection and use. Returning to English in a supported mode resumes both. To erase the transcript, stop the microphone and uncheck **Use meeting transcript**. Leaving, expiry or closing the page also clears it. Unchecking leaves the usual caption history and any Malaysian Mandarin review text in the tab until you leave.

### Use Malaysian Mandarin

In **Standard** or **Live + translate**, turn on **Malaysian Mandarin** before you start the microphone. This optional setting describes how people speak. You can choose any caption language. Stop the microphone to change the setting or its topic words. Both reset when you leave the meeting.

The setting adds guidance for conversations that mix Mandarin, English, Malay, Cantonese and Hokkien. Live recognition also listens for Malay alongside English and Mandarin. Bread asks the models to preserve who did what, questions, refusals, corrections, units and names.

Bread selects language hints from each phrase. For example, 酱 can mean “so” in 做么酱贵 or “sauce” in 辣椒酱. In a price, 块 can mean ringgit. In 三块豆腐 it counts pieces. Live can wait for the rest of a phrase such as 不要给他 or tak payah before it asks for a translation. A word the recognizer missed can still change the meaning.

Leave **Topic words** empty at first. If Bread misses a name, open **Topic words**, enter one spelling per line and choose **Save**. Try `KTM Komuter` or `DuitNow`. Use up to eight entries with at most 32 characters each. This list belongs to the listener. It is separate from the host’s meeting glossary. Bread sends these spellings to OpenAI when you use the setting. Leave out private notes.

Choose **Review** beside a translated caption to see what the recognizer heard. Highlights point to amounts, dates and negations. **Check unit** warns that the recognizer may have confused a percentage with a price in sen. Confirm important details with the speaker. The transcript can also be wrong.

Edit the caption and choose **Save** to change the line in this tab. Bread keeps your edits local and excludes them from the context for later translations.

### Look up HWMR terms

Open **Terminology Library** on the join screen. You can bookmark the page at `#terminology` and search without signing in.

- In **Term finder**, search in English or Simplified Chinese. Choose a topic or year. Select a page number to see the first match in each volume.
- In **Source PDFs**, look up a filename and its ZIP archive. Open your own PDF to read the passage. Count the cover as page 1.
- In **Meeting glossary**, keep the preset or choose **Clear** and select individual entries. You can also choose from 20 optional caption corrections. Copy each group into its matching glossary field.

### Use the meeting glossary

1. Sign in as a host and open [**Meeting glossary**](docs/glossary.png) before generating a code.
2. Choose **Add HWMR terms**. An empty glossary gets all [203 English and Simplified Chinese terms](docs/hwmr-terms.md) and 49 caption corrections. That leaves room for 48 more entries. To choose a subset instead, open **Terminology Library**, select **Meeting glossary**, and choose **Clear**. Select the entries you want and choose **Add selected to draft**.
3. Review the three fields below. Use one pair per line. You can paste two tab-separated columns. Each phrase can have up to 64 characters. The three fields share a limit of 300 pairs.
4. Choose **Generate code**. With the full preset, check for **252 glossary pairs saved** before you share the code. Each new code starts with an empty editor.

Anyone with the code can read the pairs. Leave out private notes.

**Live + translate** uses only the entries you save that exactly match the HWMR preset.

- **Speech recognition** uses the English and Chinese phrases in your saved bilingual pairs as keywords.
- **Translation** uses the church meeting context and the pairs that match the current phrase. For example, “church life” supplies `church life = 召会生活`. The model can choose between alternatives by context. These hints work with all four caption languages.
- **Caption corrections** apply in Bread after translation and when Mandarin speech goes straight to Chinese captions. For example, `life giving spirit` becomes `life-giving Spirit`. Chinese captions show `召会生活` or `召會生活` in the selected script. Corrections leave Bahasa Melayu unchanged.

To skip a correction, remove it before you generate the code. Custom entries, edited pairs and optional corrections outside the preset apply only to Realtime Translate.

**Realtime Translate** applies the glossary in the browser to English and Chinese captions. It leaves the audio and Bahasa Melayu captions unchanged. **Standard** ignores the glossary.

| Field | Example | What a Realtime Translate listener sees |
| --- | --- | --- |
| Bilingual terms | `Triune God = 三一神` | When a term comes through in the other language, English captions show “Triune God” and Chinese captions show “三一神”. |
| English captions | `life giving spirit = life-giving Spirit` | Bread corrects the spelling and capitalization in English captions. |
| Chinese captions | `教会生活 = 召会生活` | Bread uses 召会生活 and leaves the verb in 教会我们 intact. |

In Realtime Translate, each listener’s browser applies the longest matching phrase once. English matches whole words regardless of case. Chinese matches the script you enter. If a bilingual term has several translations, Bread leaves it unchanged. For example, 新约 can mean “New Testament” or “new covenant”. To choose one for the meeting, enter `新约 = New Testament` under **English captions**. An explicit correction takes priority for the same phrase.

## Run locally

Use Node.js 24.5 or later, npm and a current browser with microphone and AudioWorklet support. From the repository root, run `npm ci`.

In Codex Cloud with `OPENAI_API_KEY_TEST` available from the Personal Vault, start the local server in Bash. Choose a long, unique local admin password at the prompt.

```bash
read -rsp 'Local admin password: ' ADMIN_PASSWORD
echo
export ADMIN_PASSWORD
npm run dev
```

Outside Codex, create an ignored `.dev.vars` in the repository root with `ADMIN_PASSWORD` and `OPENAI_API_KEY` in `NAME=value` format. Run `npm run dev`. If both key names are set, local development uses `OPENAI_API_KEY` first. The launcher respects your network proxy settings.

Open [http://127.0.0.1:8787](http://127.0.0.1:8787). Use that exact address so it matches the allowed browser origin. The [health check](http://127.0.0.1:8787/health) reports key presence without calling OpenAI. Starting the mic with real speech can incur OpenAI charges.

## Deploy

GitHub Pages serves the static files. The Cloudflare Worker validates the password, enforces deadlines and usage limits, and calls OpenAI. Its SQLite-backed Durable Object keeps access state across Worker restarts. A static site alone cannot protect the API key.

Deploy the Worker before you publish the Pages client. The Worker needs to accept Standard clips with recent captions, allow the `X-Bread-Speech` header for Standard and accept the optional `speech` field in the Live opening message. For the optional meeting transcript, the Worker also needs to accept the `earlierSpeech` field in Standard multipart requests and Live opening messages. It still accepts older clients that send audio alone. Reload older tabs before you join so Live can replace a corrected line in place.

For the 300-pair glossary, update the Worker before you publish the client. Older Workers reject bilingual entries and lists over 50 pairs. Listeners who joined before the Worker update must rejoin to use HWMR hints in Live + translate.

### 1. Set up the Worker

- Choose a Cloudflare account with Workers and SQLite-backed Durable Objects. From a machine with Node.js 24.5 or later, run `npm ci` and `npx wrangler login`.
- Check `APP_ORIGIN` in [wrangler.jsonc](wrangler.jsonc). The default is `https://eaglecheow.github.io` for the project URL `https://eaglecheow.github.io/project-bread/`. For a fork or custom domain, set `APP_ORIGIN` to your Pages site's HTTPS origin with no path or trailing slash.
- Standard uses `gpt-4o-mini-transcribe` and `gpt-4.1-mini`. Live + translate uses `gpt-live-transcribe` and `gpt-6-luna`. Realtime Translate uses `gpt-realtime-translate`. Check that your OpenAI project key can access the modes you plan to use. Set a separate strong admin password. Codex vault secrets do not transfer to Cloudflare automatically.
- For the first deployment, create a private JSON file **outside the checkout**, readable only by you. Include exactly two string properties, `ADMIN_PASSWORD` and `OPENAI_API_KEY`. Never place secrets in `site/`, `dist/`, the Pages workflow or Git.

Check the bundle before publishing. Replace the example path with your private file path.

```bash
npx wrangler deploy --dry-run --secrets-file /private/bread-secrets.json
npx wrangler deploy --secrets-file /private/bread-secrets.json
```

Protect or remove that local file once both secrets are in Cloudflare. Later deployments reuse the stored secrets with `npx wrangler deploy`. Use `npx wrangler secret put ADMIN_PASSWORD` or `npx wrangler secret put OPENAI_API_KEY` to rotate one.

Visit the Worker’s `/health` endpoint and check for `{"keyConfigured":true}`.

### 2. Publish the client

Deploy the Worker first. The new Live client sends `handoff: true` when it opens a connection. An older Worker rejects this field. The new Worker accepts older clients and only requests handoffs from clients that support them.

1. Confirm that the repository’s GitHub plan supports Pages for private repositories. A Pages site can be public even when its repository is private. Review the visibility before publishing.
2. Once the workflow is on the default branch, go to **Settings → Pages → Build and deployment** and select **GitHub Actions**.
3. The workflow uses the production Worker automatically in `eaglecheow/project-bread`. For a fork, go to **Settings → Secrets and variables → Actions → Variables** and add a repository variable named `BREAD_API_ORIGIN`. Use your Worker's public HTTPS origin with no path, such as `https://project-bread-api.example.workers.dev`.
4. Open **Actions → Publish Bread to GitHub Pages → Run workflow**. Select a reviewed branch allowed by the `github-pages` environment. For `eaglecheow/project-bread`, select `main`. The workflow tests the app and uploads only `dist/`.
5. At the published Pages URL, sign in, generate a code and join from another browser. Check the text with a short, consented sample before the meeting.

In `eaglecheow/project-bread`, you can also release the client when you squash merge a reviewed pull request into `main`. Start the squash commit title with `release(pages): `, for example `release(pages): publish the caption update`. The workflow tests and builds that commit, then deploys it through the `github-pages` environment.

To inspect the static output locally, run `BREAD_API_ORIGIN=https://project-bread-api.example.workers.dev npm run build` with the real Worker origin. Without this variable, the build uses the page’s own origin.

## Privacy, cost and limits

- Bread holds session tokens, the meeting glossary, topic words and the latest 120 captions in tab memory. Captions available for review include recognized speech and local edits. It does not save audio or captions to a database. The Worker stores each code’s optional glossary as plain text alongside the hashed code. It also stores hashes of tokens and client addresses, expiry times and counters for authentication and rate limits. It discards expired records on subsequent access.
- By default for English, Bread can send OpenAI the last two captions from the same microphone run, up to 30 seconds old. Standard sends up to 320 characters of each English caption with the next clip. Live + translate also sends up to 240 characters of the corresponding transcript per caption. This adds input tokens. Changing the target language or restarting the microphone clears the context, even if earlier captions remain on screen.
- With **Use meeting transcript**, Bread sends up to six original speech excerpts of up to 160 characters each for English translation. This can add input tokens. The tab selects from the transcript before each Standard clip upload or Live connection, including reconnects. It looks for an opening topic, an older line sharing words with the latest two turns, and recent speech. Within a Live connection, the Worker also matches the current phrase against the opening excerpts and speech received on that connection. Lines still pending when a new connection opens can miss that selection. The Worker does not save the transcript to a database.
- Each active listener uses the project’s API quota. The Worker sends audio to OpenAI. Standard and Live + translate also send transcripts for translation. Only Live + translate sends matching built-in HWMR terms to OpenAI. Custom glossary pairs, edited pairs, and glossary corrections stay in Bread. Optional listener topic words go to OpenAI with Malaysian Mandarin enabled. Glossary hints add input tokens to translation requests. Review [OpenAI’s data controls](https://platform.openai.com/docs/guides/your-data) before using Bread with sensitive conversations. Automated captions can contain errors.
- Standard accepts mono, 16 kHz, 16-bit PCM WAV clips up to eight seconds. The Worker rejects malformed clips and skips digital silence. For continuous speech, the browser sends each clip at six seconds. Earlier cuts can increase the number of uploads.
- Live can wait up to 500 ms longer for a split quantity or negative phrase. Stop releases any remaining text. A translation already in progress or the interval between requests can add delay.
- Standard and Live retry a malformed translation once within the original timeout. If the retry still contains a detected label, explanation or Chinese characters in English or Malay, Bread marks the caption as unavailable. Longer prompts and retries can increase OpenAI costs.
- Streaming modes send continuous 24 kHz mono PCM16 audio, including silence, in 200 ms frames through the Worker’s `/api/stream` WebSocket. Silence can incur charges. The Worker closes an idle connection after eight seconds without frames. Stop allows the Worker up to 12 seconds for final captions. Leaving cancels the stream.
- For Live clients that send `handoff: true`, the Worker requests a fresh connection on the 40th external request and allows at most 49 per connection. It counts the provider connection and every translation attempt. The browser sends each frame to one connection while the previous one finishes its captions. Each new connection requires authorization, uses a quota unit and starts with fresh translation context unless the listener enabled the meeting transcript. The 55-minute microphone limit and meeting expiry still apply across connections.
- During a Live outage the tab holds up to 3.6 seconds of unsent audio in memory. It discards older frames and never resends audio it already sent. Live retries up to four times. After 30 seconds of steady audio it can retry four times again. Access errors, quota limits and a rejected provider key stop the stream. Stop during a disconnection discards unsent audio.
- If the speech provider disconnects while the Worker is translating a Live caption, the Worker gives that translation up to 1.8 seconds to finish while the browser reconnects. A lost Worker connection can still leave a gap in the captions.
- `DAILY_CAPTION_LIMIT` in [wrangler.jsonc](wrangler.jsonc) defaults to 18,000 units across all listeners in a 24-hour window starting with the first use. One authorized clip attempt or stream start costs one unit. A stream uses another unit every three seconds. Rejoining or generating a new code cannot reset the limit. Actual charges depend on audio duration and model usage.

| Operation | Per client | Across the site |
| --- | --- | --- |
| Admin sign-in | 6 per IP per minute | 30 per minute |
| Join a meeting | 60 per IP per minute | 120 per minute |
| Generate codes | Admin only | 12 per hour |
| Caption units across all modes | 30 per session per minute | 360 per minute, plus the daily limit |

Admin sessions last three hours. A member’s session ends with the code. A shared Wi-Fi network can use one public IP. Stagger arrivals if the network hits the join limit. If the browser reports microphone access was denied, allow access for the Pages origin in site settings and try again. If sign-in fails for everyone, check both Worker secrets and the exact `APP_ORIGIN`.

## Verify changes

```bash
npm ci
npm test
npx playwright install --only-shell chromium
npm run test:browser
npm run build
npx wrangler deploy --dry-run
```

The tests use simulated audio, a local Workers runtime and intercepted provider calls. They need no real credentials. The browser test runs the client under `/project-bread/` against a separate loopback HTTPS Worker. Set `CHROMIUM_PATH` to use an existing Chromium executable. On Linux the test also detects `/usr/bin/chromium`.

Run `node scripts/check-malaysian.mjs` to list [24 written Malaysian Mandarin cases](test/fixtures/malaysian-mandarin.tsv) and two meanings to check per case. This runs offline. The examples cover conversation, travel, food, work, family, prices and time.

For an **optional paid translation comparison**, set `OPENAI_API_KEY_TEST` and run `node --use-env-proxy scripts/check-malaysian.mjs 07 --paid`. Replace `07` with another two-digit case number or `all`. Each case sends the same written line for four English captions, with Malaysian Mandarin off and on in each mode. A format retry can raise this to eight requests per case, or 192 for all cases. This check excludes speech recognition, microphone timing and meeting audio. Compare the captions with both meanings in each row.

For an **optional paid context comparison**, set `OPENAI_API_KEY_TEST` and run `node --use-env-proxy scripts/check-transcript.mjs --recent`, then repeat with `--meeting`. Each run sends three synthetic written cases to both English translation models, at most 12 requests with retries. The first two cases use deliberately misleading earlier captions. The third checks a switch to road traffic. Add `--live-only` to check just Live. Inspect the printed translations as well as the keyword matches. This checks a few meanings, not overall accuracy or speech recognition.

To test automatic corrections with synthetic text, set `OPENAI_API_KEY_TEST` and run `node --use-env-proxy scripts/check-revisions.mjs --paid`. This paid check runs two clarifications and one topic change in each English mode. It stops after six provider requests, so a retry can leave cases untested. Check both the revised line and the new caption. The keyword check can miss wording errors.

For an **optional paid check of Standard**, set `OPENAI_API_KEY_TEST` in your shell and run `npm run check:live`. The script sends one synthetic English and Mandarin clip for each target language. It checks both parts of “Good morning, everyone. 今天我们一起学习。” The fixture was synthesized with eSpeak NG. It contains no meeting audio and stays outside the Pages build.

For an **optional paid Malaysian Mandarin check**, set the same test key and run `npm run check:malaysia`. Standard transcribes and translates [a synthetic recording](test/fixtures/malaysian-mandarin.wav) of “等下去嘛嘛档打包两包 nasi lemak，可以吗？” The recording uses an AI-generated voice and contains no meeting audio. The script sends six standalone transcripts and three short exchanges to each English translation model. It checks local terms, numbers, and questions. It asks “刚才的交通怎么样？” after a church discussion and after a drive, with a brief “Okay” in between. It also checks that an explicit traffic report takes priority over the earlier church discussion. It does not open a Live audio stream.

To compare all three modes locally, join a test meeting and select **Bahasa Melayu**. Start the microphone, wait for **Listening**, then play the [English and Mandarin greeting](test/fixtures/english-mandarin.wav) near the microphone. Stop and wait for the last words. Repeat with the next mode. Check for a greeting and the meaning “Today we learn together.” A short sample cannot predict performance in a noisy meeting. Each trial uses your OpenAI account.

Bread bundles [DM Sans](site/assets/dm-sans-license.txt) and [Fraunces](site/assets/fraunces-license.txt) under the SIL Open Font License.
