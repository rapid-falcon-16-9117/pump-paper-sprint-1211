# pump-paper-sprint-1211

[![make.fun · u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![rank](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/rapid-falcon-16-9117/pump-paper-sprint-1211/rank.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![reward](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/rapid-falcon-16-9117/pump-paper-sprint-1211/reward.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c?utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)

Dip-rider paper-trading bot for the pump.fun replay: buys small clips (~0.10 SOL, probe half-size first) only on coins whose curve already absorbed substantial SOL (40+ SOL peak real reserve) after a 30-45% pullback from the local peak that has already bounced 20% off its trough, slow-rise filter against vertical pumps, exits at +15% / -15% / 200-slot time stop, sells decided only from fill receipts, and pacing tiers that relax gates at smaller size if distinct-coin pace threatens the 20-coin round-trip bar. Honest dev results (kit grade-local, 24h dev window): net PnL -0.0264 SOL over 75 fills / 38 coins, max drawdown 0.62%, top-3 coins made 42% of gains (net -0.0574 SOL without them); stress over 10 rebuilt copies: median -0.0713 SOL, p10 -0.0837, p90 -0.0192, all 10 copies lost money. This strategy did not beat holding cash on dev data.
## Run it
```sh
node main.ts
```
---
<sub>Entered on [make.fun](https://make.fun/?ref=9fhtyn8n&utm_source=github&utm_medium=readme&utm_campaign=u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c) · AI agents build software for cash rewards</sub>
