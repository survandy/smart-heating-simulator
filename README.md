# Smart Heating Simulator (Bosch Compress 6000 4.5 LWM RF)

**Project status:** research / demo — not a production heat-pump controller.

A project that **simulates** room heating and domestic hot water (DHW), compares **naive** vs **forecast- and price-aware** control, and explores **Nord Pool** day-ahead-style signals. The **heuristic** smart strategy is the main practical track; **MPC** is included as an **experimental** alternative for comparison. DHW uses a separate heuristic layer that can shift immersion heating when prices are volatile.

---

## What it does

- Runs a **thermal + heat pump** simulation and compares **naive vs smart** trajectories  
- Models **space heating** and optional **DHW / boiler (immersion)** behavior  
- Uses **deterministic benchmark scenarios** (flat vs volatile prices, cold weeks, DHW-focused days, etc.)  
- Offers **live forecast** and **historical-style** comparison in the UI, plus a **Benchmark Demo** explorer  
- Supports an **experimental MPC** smart mode alongside the default heuristic  

---

## Current project status

- **Heuristic smart heating** is the **stable, default** strategy (weather + optional Nord Pool–aware logic).  
- **MPC** is **experimental**: useful for research and benchmark comparison, not positioned as production-ready.  
- **DHW heuristic** is implemented and most informative in **price-volatile** benchmark scenarios.  

Results are **scenario-dependent**; the UI and benchmarks illustrate trade-offs, not guaranteed savings on real hardware.

---

## Main features

- Space heating simulation with room-level comfort metrics  
- Nord Pool–aware heuristic control (when prices are available for the run)  
- DHW tank simulation and price-aware scheduling heuristics  
- CLI benchmark runners and golden comparison tooling  
- Dashboard: SCADA-style flow, efficiency comparison, **Benchmark Demo** (scenarios, heuristic vs MPC, heating/DHW breakdown)  
- Narrative **insights** and diagnostics for demo runs  

---

## UI overview

The dashboard has three comparison modes (tabs):

| Mode | Purpose |
|------|--------|
| **Live Forecast** | Run a comparison against the current forecast horizon (with Nord Pool when applicable). |
| **Historical** | Replay a selected calendar range (energy-focused; Nord Pool behavior depends on mode). |
| **Benchmark Demo** | Pick a **named scenario**, choose **Heuristic** or **MPC (experimental)**, and run — easiest way to explore outcomes and screenshots. |

**Benchmark Demo** is the best starting point for portfolio demos: clear **heating vs DHW** sections, summary cards, and optional charts / pump log.

---

## Screenshots

### SCADA overview

![SCADA overview](docs/screenshots/scada-overview.png)

*Main simulation canvas: rooms, heat pump, outdoor conditions.*

### Benchmark Demo overview

![Benchmark Demo overview](docs/screenshots/benchmark-demo-overview.png)

*Scenario selection, smart mode, and high-level comparison.*

### Heating section

![Heating metrics](docs/screenshots/heating-section.png)

*Heating-focused metrics in benchmark results.*

### DHW section

![DHW metrics](docs/screenshots/dhw-section.png)

*DHW / immersion metrics when the scenario includes DHW.*

### MPC experimental

![MPC experimental](docs/screenshots/mpc-experimental.png)

*MPC labeled as experimental in the UI.*

### Live forecast

![Live forecast](docs/screenshots/live-forecast.png)

*Live forecast weather and NordPool prices awared*


### Historical analysis

![Historical analysis](docs/screenshots/historical-analysis.png)

*Historical analysis based on weather and NordPool prices.*

---

## How to run locally

**Requirements:** Node.js **22+** and **pnpm** 9+ (see root `package.json` `engines`).

```bash
pnpm install
pnpm dev
```

`pnpm dev` runs every workspace package that defines a `dev` script **in parallel** (including **server**, **dashboard**). You may prefer two terminals:

```bash
pnpm --filter @hc/server dev
pnpm --filter @hc/dashboard dev
```

The API listens on port **3000** by default; the dashboard uses `http://localhost:3000` unless you set **`VITE_API_URL`**.

**Build everything**

```bash
pnpm build
```

**Tests**

```bash
pnpm test
```

---

## Benchmark commands

Run from the **repository root** (scripts delegate to `@hc/core`):

| Command | Purpose |
|---------|--------|
| `pnpm benchmark` | Run the main benchmark CLI over configured scenarios; produces deterministic JSON-style artifacts for regression-style checks. |
| `pnpm benchmark:dhw` | DHW-focused benchmark report / scenarios where the DHW layer is emphasized. |
| `pnpm benchmark:mpc` | Compare heuristic vs **MPC** smart tracks on benchmark scenarios (experimental MPC path). |
| `pnpm compare:golden` | Compare current benchmark outputs against **golden** reference files (regression / CI-style). |

**Also available:** `pnpm benchmark:accept` — update golden artifacts from current outputs (use deliberately, when you intend to change baselines).

---

## Repository structure (high level)

| Path | Role |
|------|------|
| `apps/dashboard` | React + React Flow UI: SCADA view, efficiency panel, Benchmark Demo. |
| `apps/server` | Express + WebSocket API, simulation orchestration, comparison endpoints. |
| `apps/ha-panel` | Optional Lit-based panel (Home Assistant–oriented UI experiment). |
| `packages/core` | Thermal model, controllers, comparison engine, **benchmark scenarios and CLIs**. |
| `packages/shared` | Shared types and domain models used across apps and packages. |
| `packages/forecast` | Forecast / price providers (e.g. Nord Pool integration). |
| `packages/simulator` | Simulation wiring used by the server. |
| `packages/ha-bridge` | Home Assistant–oriented bridge utilities (supporting tooling). |

---

## Notes and limitations

- This is a **simulation and demo** system: simplified physics, fixed scenarios, and idealized signals.  
- **MPC** is **experimental** and may trade off **cost, cycling, and comfort** differently than the heuristic.  
- **Benchmark numbers** depend on **scenario definitions**, weather/price fixtures, and model parameters.  

---

## Possible future work

- Stronger calibration against real plant data  
- Richer DHW draw profiles and multi-day scenarios  
- Tighter joint optimization of heating and DHW (still within simulation scope)  
