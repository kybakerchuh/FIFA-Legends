# FIFA LEGENDS — Mini-Football Algebra 1 Review

Fast-paced 5v5 arcade mini-football inspired by **EA Sports FC** and **Mini Football Legends**, built with **Algebra 1 OST Playbook** review, Google Sign-In saves, Top Players Leaderboard, and Live 2-Device Head-to-Head matches.

## Deploy on GitHub Pages (Free Static Hosting)

1. Push this repository to GitHub on the `main` branch.
2. The included workflow (`.github/workflows/deploy.yml`) automatically configures GitHub Pages, builds (`npm run build`), and publishes `dist/` to `https://<your-username>.github.io/<repo-name>/`.
3. If your repository Settings restrict Actions from enabling Pages automatically, open **Settings → Pages** and set **Source** to **GitHub Actions**.

### Enable Google Sign-In on Your GitHub Pages URL
Firebase Authentication only allows sign-in popups from authorized domains:
1. Open the [Firebase Console](https://console.firebase.google.com/) for your project (`firebase-applet-config.json`).
2. Go to **Authentication → Settings → Authorized domains**.
3. Click **Add domain** and add `<your-username>.github.io` (without `https://` or any path).

## Local Development

```bash
npm install
npm run dev
```

## Controls (Chromebook / Keyboard / Controller / Transparent Pad)
- **Move**: `WASD` (WASD mode) or `Arrow Keys` (Arrows mode) / Left Stick / Transparent Virtual Stick
- **Turbo**: `Shift` (`RT` / `LT` on gamepad)
- **Pass / Switch Defender**: `E` (`A` / Cross on gamepad)
- **Shoot (Timed Finishing Green Zone) / Tackle**: Hold & Release `Spacebar` (`X` / `B` on gamepad)
- **Skill Move (Step-Over Burst)**: `S` in Arrow Keys mode, `C` in WASD mode (`RB` / `R1` on gamepad)
- **Thru (Through Pass)**: `Q` (`Y` / Triangle on gamepad)
- **Switch Player**: `Tab` (`LB` / `L1` on gamepad)
- **OST Power Play**: `T` when charge hits 100% (`Esc` to Pause)
