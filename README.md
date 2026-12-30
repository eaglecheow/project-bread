# Bread

Bread turns mixed English and Mandarin speech into live text. Listeners can choose English, Simplified Chinese, Traditional Chinese or Bahasa Melayu. Bread keeps speech already in the chosen language and translates the rest. It never plays a translation aloud.

![Bread meeting code entry](docs/join.jpg)

## At a meeting

1. The host opens **Admin login**, enters the admin password, and selects **Generate code**. Share the six-character code privately. The expiry time appears below the code in the host’s local time.
2. Each listener enters the code on their own device and chooses a [caption language](docs/captions.png). The globe switches the interface between English and Simplified Chinese.
3. Get everyone’s consent before choosing **Start microphone**. Grant the browser permission. Each listener’s microphone picks up the room independently. The host does not broadcast a shared audio feed.
4. Bread sends short audio clips to OpenAI through the Worker. Captions arrive after pauses or every few seconds during continuous speech, plus processing time. Use **A−** and **A+** to adjust text size. Switching languages affects subsequent clips.
5. **Stop microphone** turns off the mic immediately and finishes pending captions. **Leave meeting** cancels pending work and clears the text. The browser also clears it when the session expires or the page closes.

Anyone with a code can join during the three hours after the host generates it. Joining late, creating another code or signing out of the admin account leaves the original deadline unchanged.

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

### 1. Set up the Worker

- Choose a Cloudflare account with Workers and SQLite-backed Durable Objects. From a machine with Node.js 24.5 or later, run `npm ci` and `npx wrangler login`.
- Check `APP_ORIGIN` in [wrangler.jsonc](wrangler.jsonc). The default is `https://eaglecheow.github.io` for the project URL `https://eaglecheow.github.io/project-bread/`. For a custom domain, use the exact HTTPS origin with no path or trailing slash.
- Use an OpenAI project key with access to `gpt-4o-mini-transcribe` and `gpt-4.1-mini`. Set a separate strong admin password. Codex vault secrets do not transfer to Cloudflare automatically.
- For the first deployment, create a private JSON file **outside the checkout**, readable only by you. Include exactly two string properties, `ADMIN_PASSWORD` and `OPENAI_API_KEY`. Never place secrets in `site/`, `dist/`, the Pages workflow or Git.

Check the bundle before publishing. Replace the example path with your private file path.

```bash
npx wrangler deploy --dry-run --secrets-file /private/bread-secrets.json
npx wrangler deploy --secrets-file /private/bread-secrets.json
```

Protect or remove that local file once both secrets are in Cloudflare. Later deployments reuse the stored secrets with `npx wrangler deploy`. Use `npx wrangler secret put ADMIN_PASSWORD` or `npx wrangler secret put OPENAI_API_KEY` to rotate one.

Copy the Worker’s HTTPS origin. Visit its `/health` endpoint and check for `{"keyConfigured":true}`. Only the public Worker origin goes into the Pages build.

### 2. Publish the client

1. Confirm that the repository’s GitHub plan supports Pages for private repositories. A Pages site can be public even when its repository is private. Review the visibility before publishing.
2. Once the workflow is on the default branch, go to **Settings → Pages → Build and deployment** and select **GitHub Actions**.
3. Open **Actions → Publish Bread to GitHub Pages → Run workflow**. Select the reviewed branch and enter the Worker origin, for example `https://project-bread-api.example.workers.dev`. Omit `/health` and any other path. The workflow tests the app and uploads only `dist/`. Pushing a commit does not deploy either service.
4. At the published Pages URL, sign in, generate a code and join from another browser. Check the text with a short, consented sample before the meeting.

To inspect the static output locally, run `BREAD_API_ORIGIN=https://project-bread-api.example.workers.dev npm run build` with the real Worker origin. Without this variable, the build uses the page’s own origin.

## Privacy, cost and limits

- Bread holds session tokens and the latest 120 captions in tab memory. It keeps no audio or caption history on its own server. The Worker stores hashes of access codes, tokens and client addresses for authentication and rate limits, plus expiry times and counters. It discards expired records on subsequent access.
- Each active listener uses the project’s API quota. OpenAI receives audio for transcription and the transcript for translation. Review [OpenAI’s data controls](https://platform.openai.com/docs/guides/your-data) before using Bread with sensitive conversations. Automated captions can contain errors.
- The microphone splits continuous speech at six seconds. The Worker accepts mono, 16 kHz, 16-bit PCM WAV clips up to eight seconds. It checks access after reading the bounded request. The Worker rejects malformed clips and skips digital silence before any OpenAI call.
- `DAILY_CAPTION_LIMIT` in [wrangler.jsonc](wrangler.jsonc) defaults to 18,000 authorized clip attempts across all listeners in a 24-hour window starting with the first clip. Rejoining or generating a new code cannot reset it. Actual charges depend on audio duration and model usage. Review your account usage and the setting before a large meeting.

| Operation | Per client | Across the site |
| --- | --- | --- |
| Admin sign-in | 6 per IP per minute | 30 per minute |
| Join a meeting | 60 per IP per minute | 120 per minute |
| Generate codes | Admin only | 12 per hour |
| Caption clips | 30 per session per minute | 360 per minute, plus the daily limit |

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

For an **optional paid check**, set `OPENAI_API_KEY_TEST` in your shell and run `npm run check:live`. The script sends one synthetic English and Mandarin clip for each target language. It checks both parts of “Good morning, everyone. 今天我们一起学习。” The fixture was synthesized with eSpeak NG. It contains no meeting audio and stays outside the Pages build.

Bread bundles [DM Sans](site/assets/dm-sans-license.txt) and [Fraunces](site/assets/fraunces-license.txt) under the SIL Open Font License.
