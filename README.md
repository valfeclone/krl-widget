# KRL Jabodetabek — home screen widget

Next Commuter Line departures **split by direction**, for iPhone and Android.

The whole point: at a station like Tanah Abang or Bekasi, two trains on the
same line leave from different platforms going opposite ways. The widget names
the next few stations in each direction and the platform, so there is no
guessing which side to stand on.

```
Tanah Abang                                12:00
▎BNI City · Manggarai · Cikarang        Jalur 2
  Bekasi                       12:07         7m
  Cikarang                     12:17        17m
▎Duri · Angke · Kampung Bandan          Jalur 1
  Angke                        12:07         7m
  Kampung Bandan               12:19        19m
Padat · tiap ~4 mnt · Rp6.000     Terakhir 23:54
```

Scope: **Jabodetabek only** (the 95 CGK-region KCI stations). KAI Commuter also
runs a Yogyakarta–Solo line under the same operator code; it is filtered out.

---

## What the data actually supports

I tested all four sources you sent.

| Source | Verdict |
|---|---|
| **`data.commute.shiorilabs.id`** | **Used for everything.** Documented, open (ODbL), no key, no rate limit hit. Base URL `https://api.commute.shiorilabs.id`, 15 endpoints. |
| `kci.id/api/krl/schedules` | Unusable from outside a browser — Cloudflare returns 403. It is KCI's own site API, not a public one. The Shiorilabs platform serves the same GAPEKA data properly. |
| `railradarindo.com` | **Paywalled.** Free tier is deliberately delayed 15 minutes; real-time positions and the crowd-sourced "mode railfan (GPS)" are Premium-only behind a login. |
| `168railway.com` | Its `/api/web/simulation/trains` is not live tracking — it is a GAPEKA *simulation* (schedule-driven animation), tier-gated, defaulting to an archive year. |

### About live GPS tracking (your point 2)

There is no open feed of live KRL train positions, and the two sites that have
one sell it. RailRadar's positions come from passengers running its app and
sharing GPS — that is their product, and scraping it past the paywall is not
something I'll build into your girlfriend's phone.

So the widget does not claim to be live. What it does instead is honest and,
for the actual question *"do I need to run?"*, nearly as good:

- **exact scheduled departure + a minute countdown** from the official GAPEKA,
- **headway** — "tiap ~4 mnt" tells her instantly whether missing one matters,
- **crowding by hour** from the API's density model,
- **last train of the day**, per direction.

If you later want true live positions, the two legitimate routes are a
RailRadar Premium subscription (ask them about API access) or building a
two-person location share between your phones — that one needs a backend and is
a separate project. See *Ideas not built yet* below.

---

## Features

- **Direction-aware departures.** Directions are matched by looking up the real
  route between your station and your destination, taking the *next stop* on
  that route, and finding the direction whose onward-station list contains it.
  Verified live: from Tanah Abang, `>BOO` picks the Manggarai platform and
  `>TPK` picks the Duri platform. Where two directions serve the same place —
  Kampung Bandan labels two of them "Jakarta Kota" — the one with a train
  actually due wins, so a once-a-day working cannot hide the service that runs.
- **Commute mode.** One setting covers the whole day: home→work before 15:00,
  work→home after.
- **Nearest station** from GPS, with the last known station remembered for when
  location is off.
- **Platform numbers**, line colours, crowding, headway, fare, last train.
- **Noise control.** Only directions with a train due in the next 2 hours are
  shown, soonest first — a once-a-day working does not push the useful ones off.
- **Works offline.** A whole day's timetable for one station is ~2–6 KB, fetched
  once per day. Every minute-by-minute refresh after that is local arithmetic:
  no network, no battery. In a tunnel it keeps counting down correctly.
- **Jakarta time, always.** WIB is a fixed UTC+7, computed independently of the
  phone's timezone.
- **Readable pink.** Text is checked against the darker end of the background
  gradient rather than eyeballed: 10.2:1, 4.6:1 and 5.0:1, all clearing WCAG AA
  for small text. The official line colours are darkened just enough to clear
  3:1 while keeping their hue, since the pale blue and green otherwise vanish
  on a light background.

### Configuration

Same syntax on both platforms (Android also has a picker UI):

| Value | Meaning |
|---|---|
| `THB` | every direction at Tanah Abang |
| `THB>BOO` | only the direction heading toward Bogor |
| `THB<>BOO` | commute mode, auto-flips at 15:00 |
| `auto` | nearest station by GPS |
| `auto<>BOO` | nearest station, commute mode |
| `SUD,KPB,THB` | **watch several stations at once**, one line each |
| `SUD>BOO,KPB>BOO` | several stations, each showing only trains toward Bogor |

Station codes or names both work (`THB`, `Tanah Abang`, `Manggar`…).

With one station you get the detailed view: every direction, platform numbers,
crowding, last train. Name two or more (up to five) and it switches to a list,
one line per station with its next train — which is what you want when you are
deciding which station to walk to after work. On Android the configuration
screen builds the same string: tick several stations, and optionally set one
destination that applies to all of them.

---

## Getting it onto the phones

### Can the phones build it themselves?

- **iPhone: there is nothing to build.** Scriptable interprets the JavaScript on
  the device. No Xcode, no Apple Developer account, no expiry.
- **Android: not realistically.** You *can* run a JDK and the SDK under Termux
  and produce an APK on the phone, but AGP 8.7 + Kotlin 2.0 in that environment
  is hours of yak-shaving for no gain. The real answer to "repo only" is to let
  CI do the compiling — route B below.

---

### Her iPhone 17

**Route A — paste it once.** Five minutes, needs nothing else.

1. App Store → install **Scriptable** (free).
2. Scriptable → **+** → paste all of `ios-scriptable/KRL.js` → rename it **KRL**.
3. Tap ▶ once to approve network (and location, only if you use `auto`).
4. Home screen → long-press → **+** → **Scriptable** → **medium** → Add Widget.
5. Long-press the widget → **Edit Widget** → Script `KRL`, Parameter
   `THB<>BOO`, When Interacting `Run Script`.

Getting the text to her: AirDrop the file if she is nearby, or send it on
WhatsApp/iMessage and let her copy-paste — 18 KB pastes fine.

**Route B — self-updating.** Use this if she is not sitting next to you, because
it means you never have to touch her phone again.

Paste `ios-scriptable/KRL-loader.js` (2.3 KB) instead of `KRL.js`, It is already
pointed at this repo, so there is nothing to edit. Everything else is the
same. From then on, every fix you push reaches her widget within six hours.

The loader caches the script, keeps working offline, and refuses to overwrite a
working copy with a truncated download or a Wi-Fi captive-portal page. One
thing to be aware of: it executes whatever code that URL serves. That is fine
for your own repo — just never point it somewhere you do not control.

---

### Your S24 Ultra

**Route A — build on the Mac.**

```bash
brew install --cask android-studio
```

Open `~/krl-widget/android`, let it sync, then enable Developer options on the
phone (**Settings → About phone → Software information** → tap **Build number**
seven times, then **Developer options → USB debugging**), plug it in and press
**Run**.

Or from the terminal once the SDK exists:

```bash
cd ~/krl-widget/android && ./gradlew assembleDebug
```

```bash
adb install -r ~/krl-widget/android/app/build/outputs/apk/debug/app-debug.apk
```

No cable handy? Serve the APK over your own Wi-Fi and fetch it in the phone's
browser:

```bash
cd ~/krl-widget/android/app/build/outputs/apk/debug && python3 -m http.server 8000
```

**Route B — never install Android Studio at all.** This is the "repo only"
answer. `.github/workflows/android.yml` runs the unit tests and builds the APK
on every push.

- A plain push puts the APK in the run's **Artifacts** — but that is a zip and
  needs a GitHub login, which is awkward on a phone.
- Pushing a tag publishes a **Release** with a direct APK link you can simply
  tap in Chrome on the phone. Use this one:

```bash
git tag v1 && git push origin v1
```

Android will warn about installing from an unknown source the first time; allow
it for Chrome. A debug-signed APK is normal for sideloading.

**Do this once before the first build**, so that later updates install over the
top instead of failing with a signature mismatch:

```bash
./tools/make-debug-keystore.sh
```

Then commit `keystore/debug.keystore`. A CI runner invents a new debug key on
every run, so without a shared one, each build is signed differently and the
phone refuses the upgrade. Those are the standard public debug credentials:
fine for sideloading, never for Play Store.

---

### Updating later

| | How |
|---|---|
| Her iPhone, route A | Paste the new `KRL.js` over the old script body |
| Her iPhone, route B | Automatic within six hours of your push |
| Your S24 | Push a tag, tap the new APK — settings are kept |

## Ideas not built yet

All of these are supported by the API as it stands:

- **Last-train-home notification.** The widget already knows the final
  departure per direction; a 30-minutes-before nudge is the single highest-value
  addition for someone who works late.
- **Transfer guidance.** `/fares/{from}/{to}` returns every leg with its stop
  list and platform — "change at Manggarai, Jalur 3" could be shown inline.
- **Crowding forecast strip.** `/density` returns all 24 hours; a tiny bar chart
  would answer "should I leave 20 minutes later and get a seat?".
- **Service-gap flag.** Compare the real gap to the next train against the
  published headway; a gap several times larger is a decent proxy for a
  disruption, without needing a live feed.
- **Intermodal.** The same API covers MRT Jakarta, both LRTs and TransJakarta,
  and `/hubs` describes interchanges. The widget is KCI-only purely by choice.
- **Two-person location share.** Your actual point 2, done legitimately: both
  phones post their own location to a small backend you own. No scraping, and
  it answers the real question ("where is she now?") better than train
  positions would.

Station facilities (`/exits`, amenities) are ignored on purpose, as you asked.

---

## Project layout

```
ios-scriptable/
  src/krl-core.js      pure logic, unit-tested
  src/krl-widget.js    Scriptable layer: fetch, cache, draw
  build.sh             concatenates the two
  KRL.js               ← paste this into Scriptable (generated, do not edit)
  KRL-loader.js        ← or paste this instead: self-updating, 2.3 KB
android/
  app/src/main/java/id/krl/widget/
    Core.kt            Kotlin mirror of krl-core.js
    Api.kt             HttpURLConnection + disk cache (no third-party deps)
    KrlWidgetProvider.kt, ConfigActivity.kt, Prefs.kt
  app/src/test/        JUnit tests mirroring the JS suite
test/                  jsc test suites, shared iOS stubs, live fixtures
tools/test.sh          runs everything runnable without a JDK
tools/check-android.py static checks for the Android resources
tools/make-debug-keystore.sh  run once so APK updates install over the top
.github/workflows/android.yml CI: tests + APK, no Android Studio needed
```

`KRL.js` is generated — edit `src/` and run `ios-scriptable/build.sh`.

## Tests

```bash
./tools/test.sh
```

177 assertions run on a stock Mac with no toolchain installed, using
JavaScriptCore (the same engine Scriptable uses) against real captured API
responses: 122 on the core logic, 43 driving the whole widget with the iOS APIs
stubbed, and 12 on the self-updating loader. The Kotlin suite mirrors the core
and runs in CI, or locally with `./gradlew test`.

## Attribution

Schedule, fare, density and station data from the
[Commute Data Platform](https://data.commute.shiorilabs.id), licensed
**ODbL-1.0**. If you redistribute this or anything derived from the data, keep
the attribution and share alike.
