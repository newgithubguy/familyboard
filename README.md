# FamilyBoard v1.4.1 — your own Skylight-style family calendar

FamilyBoard is a family wall calendar you run yourself in one small container:
month/week/day calendar with color-coded family members, chores with stars,
shared lists, a meal planner, a photo-frame screensaver, and optional weather.
It is *Skylight-style* — it is not made by or affiliated with Skylight. Your data lives in a Docker
volume on your own machine.

▶ **Watch the demo video:** https://youtu.be/_eegzHyrQkY

**First boot:** open the board and **create your board** (username, password,
board name). You are its **owner**. It seeds clearly-labeled **demo data**
(Mom, Dad, Mia, Leo, weather set to Frederick, MD as part of the demo) so
you can see how everything works; clear it in **Settings → "Clear demo data
& start with my family"** when ready.

**Multi-account:** anyone can register and create their **own board** (their
own calendar, chores, lists, meals and photos — accounts never see each
other's data). Each board holds up to **10 users**. To add people to your
board, share the link plus your **invite code** (Settings → People &
approvals); they register under **Join a board**, and they cannot log in
until you approve them. As owner you approve, reject and remove people, and
can generate a new invite code anytime (the old one stops working).

## What's new

- **v1.4.1** — **email passcode login**: add and confirm your email in
  **Settings → My login**, then log in from the login screen's **Email code**
  tab — we email you a 6-digit code that works for 10 minutes, once. Needs
  the mail settings below (`RESEND_API_KEY` + `EMAIL_FROM`); until those are
  set, the app says email login is not set up and password/passcode login
  work as before. The 4–6 digit passcode login from v1.4.0 stays as an extra
  option. Also fixes the photo preview (lightbox) controls showing as
  blank white boxes in light themes — controls are now dark-on-light in
  every scheme, with the title and actions on their own bars.

- **v1.4.0** — four additions from Derrick's Jan 2 task list:
  **Google Calendar import** (board owner pastes Google's secret iCal
  address in Settings, imports and re-syncs; manual events and member
  assignments survive), **photo folders** with rearrange (drag or ◀ ▶)
  and a full-screen preview, **color scheme per user login** (your scheme
  follows you; the owner still sets the board default), and **passcode
  login** (optional 4–6 digit code per user, set in Settings).

- **v1.3.3** — wording cleanup on the pre-login page and docs.

- **v1.3.2** — the pre-login page now links to the **demo video**
  (https://youtu.be/_eegzHyrQkY) with a "Watch the demo video" button
  above the board screenshot.

- **v1.3.1** — **photo limits to save disk space**: each board holds at most
  **20 photos**, and each uploaded photo may be at most **5 MB** (big phone
  photos are still shrunk in the browser first, so this rarely bites).
  Boards that already have more than 20 photos keep them all — nothing is
  deleted — but new uploads are blocked until enough photos are removed to
  get under the limit. The pre-login main page also now shows what
  FamilyBoard does before anyone signs in: a screenshot of the demo board
  above a feature showcase (calendar, chores, lists, meals, photo frame,
  weather, multi-account boards, .ics import/export, self-hosted), beside
  the log in / create / join card.

- **v1.3.0** — **multi-account**: every account gets its own isolated board
  with up to **10 users**; the account creator is the owner and controls
  access via an invite code + approval (Settings → People & approvals).
  Registering offers **Create my board** or **Join a board** (invite code,
  then owner approval). Existing v1.2.0 boards migrate automatically into
  the first account, owned by the old admin, data and photos untouched.
  Includes v1.2.0 login/approval, Sunny Sky, multi-photo fix, Sunny Day
  default, sunrise/sunset and the Full screen button.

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
   docker build -t familyboard:1.4.1 .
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

**Pass check:** the login screen asks you to create your board;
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
docker build -t familyboard:1.4.1 .
docker run -d --name familyboard --restart unless-stopped \
  -p 8090:3000 -e TZ=America/New_York \
  -v familyboard_data:/data familyboard:1.4.1
```

Then open http://localhost:8090 (or the host's LAN address + `:8090`).
Or, from the same folder: `docker compose up -d`.

## Accounts, registration & approval

The board always requires a login (30-day signed cookie per device, so the
wall tablet stays logged in). Usernames are unique across the whole app.

- **Create my board** (Register tab): pick a username, password (8+
  characters) and board name. You are the owner; your board starts with
  labeled demo data you can clear in Settings.
- **Join a board**: enter the owner's invite code. You are registered as
  *pending* and **cannot log in** until the owner approves you in
  **Settings → People & approvals** (red badge on Settings counts who's
  waiting).
- **Owner controls:** approve/reject waiting people, remove approved people
  (login revoked immediately), regenerate the invite code (old code stops
  working). Each board is capped at **10 users** total, owner included;
  joining a full board is refused with a clear message.
- Accounts are fully isolated: separate members, events, chores, lists,
  meals, settings and photos per board.
- Passwords are stored only as scrypt hashes in `users.json` inside the
  data volume; each board's data is `accounts/<id>.json` with photos in
  `uploads/<id>/`. Board JSON backups/exports never contain password hashes.
  Repeated failed logins from one address pause for a few minutes.
- **Passcode login (optional):** each user can set a 4–6 digit passcode in
  **Settings → My login** (confirmed with their password) and then log in
  with username + passcode on the login screen's **Passcode** tab. Passcodes
  are stored only as scrypt hashes, can be changed/removed by the user, and
  the board owner can remove a member's passcode (never see it). Passcode
  guessing is throttled harder than passwords: 5 failures pause passcode
  login for 15 minutes.
- **Email passcode login (optional):** each user can add an email address in
  **Settings → My login** (confirmed with their password, then with a code
  emailed to that address — the email only works for login after confirming).
  On the login screen's **Email code** tab, enter the email, tap **Email me
  a code**, and log in with the 6-digit code (valid 10 minutes, single-use,
  stored only as a hash; requesting a new code kills the old one, 5 wrong
  tries kill the code, code requests are throttled). Emails are unique
  across the app. Only approved users with a confirmed email receive a
  usable code, and the response never reveals whether an email is
  registered. Changing/removing the email needs the password again.

### Turn on email sending (owner, one time)

Email is sent through [Resend](https://resend.com). In your Dockhand stack,
add these two environment variables to the `familyboard` service (the
compose file has them as commented placeholders), then redeploy:

```yaml
    environment:
      TZ: America/New_York
      RESEND_API_KEY: re_your_resend_api_key_here
      EMAIL_FROM: FamilyBoard <board@your-verified-domain.example>
```

- `RESEND_API_KEY` — your Resend API key (starts with `re_`). Keep it in the
  stack only; never commit it to GitHub.
- `EMAIL_FROM` — the sending address. Its domain must be verified in Resend
  (the same verified domain you use for other apps works); the part before
  `<...>` is the display name.
- Until both are set, Settings and the login screen say email login is not
  set up yet; users can still save an email address, and confirm it later
  with **Resend code** once mail is on.
- **Color scheme per user:** **Settings → My login → My color scheme** is
  yours alone and follows your login on any device (including the Weather
  scheme). "Use board default" falls back to the board default scheme,
  which only the owner sets (**Settings → Board**).
- Upgrading from v1.2.0: your existing board and users become the first
  account automatically, owned by the old admin. Back up the volume first
  anyway (below).

## Backup and restore

Everything — members, events, chores, lists, meals, settings **and uploaded
photos** — lives in the `familyboard_data` volume. Back up the whole volume
(this is the complete backup; the in-app JSON download covers the data but
not photo files):

```bash
docker run --rm -v familyboard_data:/data:ro -v "$HOME":/backup alpine \
  tar czf /backup/familyboard-backup-$(date +%F).tar.gz -C /data .
tar tzf ~/familyboard-backup-*.tar.gz | head   # verify: users.json + accounts/ + uploads/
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
- **Photos** — upload family photos, as many at once as you like, up to
  **20 photos per board** and **5 MB per photo** (limits that keep disk use
  in check). Big phone photos are shrunk in the browser before uploading
  (max 1920px JPEG, which also strips location metadata), so the 5 MB cap
  rarely bites. A board already over 20 photos keeps them; new uploads wait
  until some are deleted.
  HEIC works where the browser can read it (Safari). The result message
  counts what was added and names anything that could not be. Organize
  them into **folders** (create/rename/delete; deleting a folder moves its
  photos to Unfiled, never deletes them), **rearrange** them by dragging or
  with the ◀ ▶ buttons (the order you set is the slideshow order), and tap
  any photo for a **full-screen preview** with prev/next, move-to-folder
  and delete. Uploads land in the folder you are viewing. They play as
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
- **Google Calendar import (owner only)** — in **Settings → Google
  Calendar**, paste your calendar's **secret address in iCal format**
  (Google Calendar → Settings → Integrate calendar → "Secret address in
  iCal format"). FamilyBoard imports those events onto the board;
  **Sync now** replaces the Google events with a fresh copy — events you
  created on the board are never touched, and family-member assignments on
  Google events are kept across syncs. Disconnect can keep or remove the
  imported events. Treat the secret address like a password: it is stored
  only on your server (`users.json`), is never shown again after you paste
  it, and is never included in board backups or exports. The server only
  ever fetches it from `calendar.google.com`. This is a one-way pull
  (Google → board); full Google sign-in (OAuth) sync is a possible later
  option.
- **Import/export** — `.ics` calendar import (including all-day and simple
  repeating events) and export; JSON full backup/restore.

Deferred for later versions (named honestly): Google sign-in (OAuth)
two-way sync and Outlook sync (the secret-iCal import and .ics
import/export cover one-way pulls today), email/push notifications, and
editing one occurrence of a repeating event.

## For developers

Zero dependencies — Node 18+ built-ins only, vanilla JS frontend.
`node server.js` runs it (env: `PORT`, `DATA_DIR`, `TZ`,
`SESSION_SECRET`). Data is one JSON file in `DATA_DIR` written atomically,
plus `uploads/` for photos. `npm test` runs the test suite
(recurrence, ICS round-trip, CRUD, chore day-scoping, password on/off,
persistence across restart, demo clear).
