# Using Odin from a phone or tablet

Odin is a web app, so an iPhone or iPad uses it in Safari and can install it to the home screen as an app. Core stays
bound to `127.0.0.1` on the machine that runs your agents. [Tailscale Serve](https://tailscale.com/kb/1312/serve)
publishes it to your tailnet over HTTPS, and only devices signed in to your tailnet can reach it. There is no native
iOS app, and core is never opened to the LAN.

```
iPhone / iPad ──tailnet, HTTPS──▶ Tailscale Serve ──▶ core on 127.0.0.1:8790 ──▶ claude / codex / …
                (your-mac.your-tailnet.ts.net)        (sets Tailscale-User-Login)
```

## 1. Run core headless

The desktop app starts core for you, but only while you are logged in and the app is running. For a Mac that stays on
(a Mac mini, say), run core on its own under `launchd`.

```sh
git clone https://github.com/nurciuoli/odin && cd odin     # Node 24+, Yarn 4 (see development.md)
yarn install && yarn build:web
```

Copy [examples/dev.odin.core.plist](examples/dev.odin.core.plist) to `~/Library/LaunchAgents/dev.odin.core.plist`,
fill in the placeholders at the top (paths, tailnet name, your Tailscale login), then:

```sh
mkdir -p ~/.odin
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.odin.core.plist
launchctl print gui/$(id -u)/dev.odin.core | head      # state = running
curl http://127.0.0.1:8790/api/health
```

- A launch agent runs while you are logged in to the Mac. Turn on automatic login if the Mac restarts unattended.
- Agent CLIs must be logged in as that user, and their folders on `PATH` in the plist (launchd's own `PATH` is
  minimal). Odin never reads model credentials; the CLIs use their own.
- After `git pull`, rebuild with `yarn build:web` and restart: `launchctl kickstart -k gui/$(id -u)/dev.odin.core`.
- Stop it with `launchctl bootout gui/$(id -u)/dev.odin.core`. Logs are in `~/.odin/core.log`.
- Don't run the desktop app and this agent on the same port. The desktop app attaches to a core that already answers
  on the port instead of starting its own.

## 2. Publish it with Tailscale Serve

Install Tailscale on the Mac and on the phone, sign both in to the same tailnet, and enable HTTPS certificates
(Tailscale admin console, DNS). Then:

```sh
tailscale serve --bg 8790          # https://<mac>.<tailnet>.ts.net  →  http://127.0.0.1:8790
tailscale serve status
```

Use `serve`, never `funnel`: Funnel puts the app on the public internet.

Core refuses requests whose `Host` is not local, so tell it the tailnet name (the plist already sets these):

| Variable | Value |
|---|---|
| `ODIN_EXTRA_HOSTS` | the Mac's tailnet name, for example `your-mac.your-tailnet.ts.net` (comma-separate several) |
| `ODIN_ALLOWED_LOGIN` | your Tailscale login, for example `you@example.com` |

With `ODIN_ALLOWED_LOGIN` set, every request except the agent ingest post and the health check must carry that login
in `Tailscale-User-Login`. Serve sets that header and strips a client's own, so other people and devices on a shared
tailnet are kept out. Leave it empty on a single-user tailnet if you prefer. Details are in
[contracts.md](contracts.md#security-model-single-user-local).

Without `ODIN_EXTRA_HOSTS` the phone gets `421 unexpected host`. Without `ODIN_ALLOWED_LOGIN` set but Serve in front,
anything on your tailnet that can reach the Mac can use Odin, so set it.

## 3. Install it on the phone

1. Open `https://<mac>.<tailnet>.ts.net/` in Safari (the Tailscale app must be connected).
2. Share, then **Add to Home Screen**. Odin opens full screen, with its own icon.

Odin has no service worker: it is a live view of running sessions, so there is nothing useful to show offline, and a
cache would only risk showing a stale build after an update. When the phone loses the tailnet the app shows its usual
connection error and recovers when the connection returns.

Below 600 px wide the sidebar becomes a drawer: tap the menu button at the left of the page header.

## Troubleshooting

| Symptom | Cause |
|---|---|
| `421 unexpected host` | The tailnet name is not in `ODIN_EXTRA_HOSTS` (lowercase, no scheme or port). |
| `401 unauthorized` | `ODIN_ALLOWED_LOGIN` is set and does not match the signed-in Tailscale login, or you reached core without going through Serve. |
| `403 cross-origin request` | An `Origin` that is not local and not in `ODIN_EXTRA_HOSTS`. |
| Certificate error | HTTPS is not enabled for the tailnet, or `tailscale serve` is not running. |
| Sessions can't find `claude` or `git` | `PATH` in the plist. |
