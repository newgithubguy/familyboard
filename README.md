# FamilyBoard v1.2.0 — your own Skylight-style family calendar

FamilyBoard is a family wall calendar you run yourself in one small container:
month/week/day calendar with color-coded family members, chores with stars,
shared lists, a meal planner, a photo-frame screensaver, and optional weather.
It is *Skylight-style* — it is not made by or affiliated with Skylight, and
there is no subscription and no cloud account. Your data lives in a Docker
volume on your own machine.

**First boot:** the board seeds clearly-labeled **demo data** (Mom, Dad, Mia,
Leo, with weather set to Frederick, MD as part of the demo) so you can see how
everything works. When you're ready, go to **Settings → "Clear demo data &
start with my family"**, then add your real members. The board is behind a
**login**: the first time you open it, you create the **admin account**
(simple username + password). Do that yourself before sharing the link.
After that, other people **register** on the login screen and wait — they
cannot log in until you approve them in **Settings → People & approvals**
(a red badge on Settings shows how many are waiting).

## What's new

- **v1.2.0** — **login screen with registration + admin approval**, so the
  board can be shared for a demo: first account created is the admin;
  everyone else registers with a simple username + password and cannot log
  in until the admin approves them (Settings → People & approvals, red
  waiting badge on Settings). Passwords are scrypt-hashed; accounts live in
  `users.json` in the data volume, never in board backups/exports. The old
  optional `APP_PASSWORD` is retired. Includes v1.1.3's **Sunny Sky** scheme
  and everything before it (multi-photo add fix, Sunny Day default,
  sunrise/sunset, Full screen button).

## Run it on prox-dock with Dockhand (recommended)

Host port **8090** is used because 8082 (fi-cal), 8085 (BurgerMiester),
8888 (DJ Search) and 2283 (Immich) are already taken on prox-dock.

1. Copy the extracted `familyboard` folder to prox-dock (for example into your
   home folder), then build the image. **You must `cd` into the extracted
   folder that contains the `Dockerfile` first** — building from your home
   folder fails, and the run step then tries to pull an image that was never
   built:

   ```bash
   cd ~/familyboard          # <-- the folder containing Dockerfile
   docker build -t familyboard:1.2.0 .
   ```

2. In Dockhand, create a new stack named `familyboard` and paste in the
   contents of `docker-compose.yml` from the extracted folder. It already has:
   - port mapping `"8090:3000"` (host 8090 → container 3000)
   - named volume `familyboard_data` mounted at `/data` (all data + photos)
   - `restart: unless-stopped`
   - a healthcheck against `/healthz`
   - `TZ: America/New_York`

3. Deploy the stack, then open **http://192.168.1.154:8090** (or
   `http://prox-dock:8090`) from your tablet/phone/computer.

**Pass check:** the login screen asks you to create the admin account;
after that you see "The Demo Family" with a big clock, today's demo
events on the calendar, and the container shows **healthy** in Dockhand.
Tap **Chores**, check off "Feed the dog", and confirm Leo's star count goes
up. If that works, you're live — clear the demo in Settings and make it yours.

Tip for the wall tablet: open the address in the tablet browser and use
"Add to Home Screen" — FamilyBoard installs like an app (PWA) and fills the
screen. Or tap the **Full screen** button at the top right of the board
(v1.1.2; it hides itself in browsers without full-screen support, like
iPhone Safari, where Add to Home Screen is the way). Leave it open; it
refreshes itself every minute and turns into a photo/clock screensaver when
idle (minutes are set in Settings).

## Run it with plain Docker (no Dockhand)

```bash
cd ~/familyboard            # <-- folder containing Dockerfile
docker build -t familyboard:1.2.0 .
docker run -d --name familyboard --restart unless-stopped \
  -p 8090:3000 -e TZ=America/New_York \
  -v familyboard_data:/data familyboard:1.2.0
```

Then open http://localhost:8090 (or the host's LAN address + `:8090`).
Or, from the same folder: `docker compose up -d`.

## Accounts, registration & approval

The board always requires a login (30-day signed cookie per device, so the
wall tablet stays logged in).

1. **First visit:** create the admin account (username + password, 8+
   characters). The first account is the admin — create it yourself before
   sharing the link with anyone.
2. **Everyone else** taps **Register** on the login screen and picks a
   username + password. They **cannot log in yet**.
3. **You approve them** in **Settings → People & approvals** (the red badge
   on Settings counts who's waiting). Reject removes a waiting account;
   Remove revokes an approved person's login immediately.

Sharing it for a demo beyond your LAN (e.g. a Cloudflare tunnel) is exactly
what this is for: share the link, your friend registers, you approve, they
log in. Passwords are stored only as scrypt hashes in `users.json` inside
the data volume — board JSON backups/exports never contain them. Repeated
failed logins from one address pause for a few minutes. Forgot the admin
password? Stop the container, delete `users.json` from the volume, restart,
and create a fresh admin account (board data is untouched; everyone else
re-registers).

## Backup and restore

Everything — members, events, chores, lists, meals, settings **and uploaded
photos** — lives in the `familyboard_data` volume. Back up the whole volume
(this is the complete backup; the in-app JSON download covers the data but
not photo files):

```bash
docker run --rm -v familyboard_data:/data:ro -v "$HOME":/backup alpine \
  tar czf /backup/familyboard-backup-$(date +%F).tar.gz -C /data .
tar tzf ~/familyboard-backup-*.tar.gz | head   # verify: familyboard.json + uploads/
```

Note: if Dockhand prefixes the volume with the stack name, check the exact
name first with `docker volume ls | grep familyboard` and use that exact name
in both commands.

Restore into a fresh volume (stop the stack first):

```bash
docker volume create familyboard_data
docker run --rm -v familyboard_data:/data -v "$HOME":/backup alpine \
  tar xzf /backup/familyboard-backup-YYYY-MM-DD.tar.gz -C /data
```

Then deploy/start the stack again. In-app alternatives: **Settings → Download
full backup (JSON)** and **Restore backup (JSON)** for the data, and
**Export/Import calendar (.ics)** to move events to or from Google/Apple/
Outlook calendars.

## Updating

1. Back up the volume (above).
2. Replace the folder with the new version, then:
   `cd ~/familyboard && docker build -t familyboard:<new-version> .`
3. Update the `image:` tag in the Dockhand stack and redeploy. The volume —
   and all your data — carries over. Hard-refresh the tablet once, and check
   the version label in the footer/Settings matches the new release.

## What's inside

- **Calendar** — month/week/day views, big clock + date header, today button,
  per-member color filters, events with members, times or all-day, location,
  notes, and daily/weekly/monthly/yearly repeats with an optional end date.
  Editing or deleting a repeating event changes the whole series (editing a
  single occurrence is deferred).
- **Chores** — daily/weekly/one-time, assigned per member, big tap-to-check
  circles, stars per chore and a running star tally per person. Checking a
  daily chore today does not check it tomorrow.
- **Lists** — as many as you like (Groceries, To-do…), add/check/remove.
- **Meals** — breakfast/lunch/dinner for each day of the week.
- **Photos** — upload family photos, as many at once as you like; big phone
  photos are shrunk in the browser before uploading (max 1920px JPEG, which
  also strips location metadata), so the server's 8 MB cap rarely bites.
  HEIC works where the browser can read it (Safari). The result message
  counts what was added and names anything that could not be. They play as
  the idle screensaver with clock, weather and next event overlaid. No
  photos? You get an elegant clock screensaver instead. Tap to wake.
- **Weather** — optional, free, no API key (Open-Meteo). Set your city/ZIP in
  Settings; the header shows current conditions, today's high/low, and
  sunrise/sunset times. If the internet is down the board simply skips weather.
- **Settings** — family name, members + colors, Sunday/Monday week start,
  color scheme, screensaver minutes, weather place, import/export,
  clear demo, start fresh.
- **Color schemes** — **Sunny Day is the bright, cheery default** (v1.1.2;
  boards still on the old Auto default switch to it once on update, and
  picking Auto again afterward sticks). Also **Sunny Sky** (new in
  v1.2.0: powder-blue sky + buttery pastel yellows), Sky Blue, Light, Weather,
  Auto (follow device), and Dark. The Weather scheme matches today's
  conditions: clear → Sunny Day, partly cloudy → Sky Blue, cloudy/foggy →
  soft gray, rain → Rainy, snow → Snowy, thunderstorm → Storm, and Dark at
  night so a wall tablet does not blaze. It needs a weather place set in
  Settings; without one it stays Sunny Day. Weather refreshes every
  30 minutes, and the scheme follows along. Sunrise/sunset in the header
  use a sun-over-the-horizon icon with an up arrow (sunrise) or down arrow
  (sunset), labeled in words.
- **Import/export** — `.ics` calendar import (including all-day and simple
  repeating events) and export; JSON full backup/restore.

Deferred for later versions (named honestly): Google/Outlook account sync
(use .ics import/export today), email/push notifications, editing one
occurrence of a repeating event, and multiple households/accounts.

## For developers

Zero dependencies — Node 18+ built-ins only, vanilla JS frontend.
`node server.js` runs it (env: `PORT`, `DATA_DIR`, `TZ`,
`SESSION_SECRET`). Data is one JSON file in `DATA_DIR` written atomically,
plus `uploads/` for photos. `npm test` runs the test suite
(recurrence, ICS round-trip, CRUD, chore day-scoping, password on/off,
persistence across restart, demo clear).
