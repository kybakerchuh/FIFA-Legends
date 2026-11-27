# OST Legends — Mini-Football Algebra 1 Review

Fast-paced 5v5 arcade mini-football inspired by **EA Sports FC** and **Mini Football Legends**, built with **Algebra 1 OST Playbook** review, Google Sign-In saves, Top Players Leaderboard, and Live 2-Device Head-to-Head matches.

## Deploy on GitHub Pages (Free Static Hosting)

1. Push this repository to GitHub on the `main` branch.
2. In your GitHub repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. The included workflow (`.github/workflows/deploy.yml`) will automatically build (`npm run build`) and publish `dist/` to `https://<your-username>.github.io/<repo-name>/`.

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

## Controls (Solo / Co-op / Controller / Touch)
- **Move**: `WASD` / Arrow Keys / Left Stick / Touch Stick
- **Pass / Switch Defender**: `J` or `Space` (`A` / Cross on gamepad)
- **Through Pass**: `L` or `Q` (`Y` / Triangle on gamepad)
- **Shoot (Timed Finishing Green Zone) / Tackle**: Hold & Release `K` or `Enter` (`X` / `B` on gamepad)
- **Skill Move (Step-Over Burst)**: `C` (`RB` / `R1` on gamepad)
- **Sprint**: `Shift` (`RT` / `R2` on gamepad)
- **OST Power Play**: `E` when charge hits 100%
