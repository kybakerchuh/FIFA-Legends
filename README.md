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
- **Move**: `WASD` or `Arrow Keys` / Left Stick / Transparent Virtual Stick
- **Pass / Switch Defender**: `Space`, `J`, or `Z` (`A` / Cross on gamepad)
- **Through Pass**: `L`, `Q`, `I`, or `V` (`Y` / Triangle on gamepad)
- **Shoot (Timed Finishing Green Zone) / Tackle**: Hold & Release `K`, `X`, or `Enter` (`X` / `B` on gamepad)
- **Skill Move (Step-Over Burst)**: `C`, `M`, or `B` (`RB` / `R1` on gamepad)
- **Switch Player**: `U`, `R`, `O`, or `Tab` (`LB` / `L1` on gamepad)
- **Sprint**: `Shift` (`RT` / `LT` on gamepad)
- **OST Power Play**: `E` when charge hits 100% (`P` or `Esc` to Pause)
