# Local Mock Studio

A private, browser-only mock data generator for tabular data and GeoJSON. It runs WebLLM locally in the browser, generates new records, and validates the result against the original sample before showing it.

> Generated fully by **DeepSeek V4.1 Flash**.

## What it supports

| Input | Profile | Output |
|---|---|---|
| KoboToolbox CSV/TSV | Kobo table | CSV, JSON, optional Point GeoJSON |
| KoboToolbox XLSX/XLS | Kobo table | CSV, JSON, optional Point GeoJSON |
| Partner GeoJSON | Partner collection | GeoJSON, JSON properties, CSV attributes |
| CoMapeo observations | CoMapeo | GeoJSON |
| CoMapeo tracks | CoMapeo | GeoJSON LineStrings |
| Generic JSON/CSV tables | Table | CSV, JSON |

The tool detects the input type automatically. KoboToolbox files are treated as submissions tables, not as GeoJSON. If a Kobo export has `point_latitude` / `point_longitude` columns, the mock rows can also be exported as Point features.

## Run it

```bash
npm install
npm run serve
```

Open <http://127.0.0.1:8765>.

The app is static front-end JavaScript. There is no backend and sample data never leaves the browser. WebLLM and SheetJS are loaded from a CDN; model weights are cached locally by the browser.

### Workbench

The page is designed for desktop screens and follows four steps:

1. **Source** — drop a file, load the built-in Kobo sample, and preview it as a table, schema, map, or raw text.
2. **Options** — choose the model, record count, and output format. The page shows an estimated time.
3. **Generate** — watch the pipeline phases, per-phase elapsed times, progress bar, total time, ETA, and activity log.
4. **Review** — compare original and generated data side by side, or switch between independently fitted maps. Download, copy, or regenerate.

The map preview uses Leaflet and loads no external tiles by default, so coordinates stay private. The optional OSM basemap is off unless you enable it. A dark mode toggle is available in the top bar.

Generated Geospatial clusters are **relocated**: the whole generated cluster is translated to a new random centroid, while every feature keeps its relative position, distance, bearing, and shape. The source and generated maps fit their own bounds independently. Kobo latitude/longitude points are relocated the same way, and raw `point` strings stay consistent with the split coordinate columns.

### Model cache

The first WebLLM load downloads the model (about 1.6 GB for the default Qwen 2.5 1.5B). After that it is served from the persistent browser cache.

To warm the test cache ahead of time:

```bash
npm run warm:model
```

The browser integration tests use a persistent Chrome profile at `.cache/webllm-profile`, so warming once makes later test runs much faster.

## Hosting on GitHub Pages

This app is a static site: no build step, no backend, and all local imports are relative. It can be served from a project path such as `https://<user>.github.io/<repo>/` without changing any paths.

The repository includes `.github/workflows/pages.yml`, which publishes only:

```
index.html
src/
.nojekyll
```

This keeps tests and tooling out of the deployed site.

### Recommended deployment

1. Push the repository to GitHub.
2. Open **Settings → Pages → Build and deployment**.
3. Set **Source** to **GitHub Actions**.
4. Push to `main` (or `master`), or run the **Deploy static app to GitHub Pages** workflow manually.
5. Open `https://<user>.github.io/<repo>/` in Chrome, Edge, or Brave.

If your default branch has another name, update the `branches` list in `.github/workflows/pages.yml`.

### Simple branch deployment

If you prefer not to use Actions:

1. Add the included `.nojekyll` file to the repository root.
2. Open **Settings → Pages**.
3. Choose **Deploy from a branch**, select `main`, and use `/ (root)`.

This serves the whole repository, including tests. The Actions workflow is preferred if you want a clean production site.

### GitHub Pages notes

- GitHub Pages serves over HTTPS, which WebGPU requires.
- The model is not hosted on GitHub Pages; it downloads from Hugging Face and is cached by the browser for that exact origin. Changing the origin, for example by adding a custom domain, resets the model cache.
- The default model is about 1.6 GB on first load.
- The app needs a WebGPU-capable browser for model generation. Without it, it falls back to local schema generation.
- Sample data stays in the browser. GitHub still sees page requests, and model/CDN assets come from third parties.
- Node tests can run in GitHub Actions. Real WebLLM browser tests require WebGPU and are better run locally or on a GPU runner.
- For a custom domain, add a `CNAME` file and configure the domain in **Settings → Pages**. HTTPS is handled by GitHub.

## Reuse and caching

The app avoids repeated work within a session:

- The loaded WebLLM model stays in memory.
- The parsed sample and inferred schema are reused when the source has not changed.
- The last successful generation is cached by source fingerprint, profile, and model.
- Repeating the same parameters returns the cached result instantly. Use **Regenerate** for fresh values.
- Increasing the record count reuses the existing generated records and generates only the difference, then validates the merged result. The reused spatial translation is kept so new features join the same cluster.
- Decreasing the record count reuses the first N valid records when possible.
- Changing the output format reuses the records and only re-exports them.
- Changing the source, worksheet, or model invalidates the cache.

The cache is in memory for the current session; generated data is not persisted across page reloads. Model weights and ETA calibration are cached by the browser/local storage separately.

## Generate and validate

1. Load the sample data or upload a file.
2. Choose a record count and output format.
3. Click **Generate mock data**.

The progress panel reports each pipeline phase:

```
parse -> schema -> load model -> generate -> validate -> export
```

Model-load progress comes from WebLLM. Generation streams tokens and estimates progress/ETA from characters per second. Estimates are calibrated from previous runs in `localStorage`.

The pipeline is:

```
sample -> inferred schema -> compact prompt -> WebLLM
       -> tolerant JSON extraction -> local normalization
       -> validation against the sample -> repair round if needed -> export
```

WebLLM generates the creative attribute values. Local code enforces structural correctness: IDs, dates, date formats, category values, numeric ranges, nullability, uniqueness, and GeoJSON geometry. Invalid or missing values are repaired locally, and the full output is validated before display.

Validation covers:

- record count, property names, and top-level dataset type
- per-field types, nullability, enums, date formats, numeric ranges, and uniqueness
- novelty: IDs and high-cardinality text must not copy the sample
- GeoJSON geometry types, coordinate ranges, translated cluster bounding box, and polygon ring closure
- random cluster relocation, with relative feature relationships preserved
- Kobo latitude/longitude ranges and raw `point` / split-column consistency

If WebGPU or the model is unavailable, generation falls back to the local schema engine and the status reports that.

## Tests

```bash
npm test          # unit + fake-engine integration tests
npm run test:browser
npm run test:all
```

`npm test` uses Node's built-in test runner and needs no browser. The suite currently covers 57 unit/integration checks.

`npm run test:browser` launches Chrome through Playwright, runs the real WebLLM model, and covers 14 end-to-end checks:

- Kobo CSV generation
- Kobo XLSX upload and generation
- partner GeoJSON with mixed geometry
- CoMapeo observations and tracks
- source table, schema, raw and map previews
- bundled Kobo sample button
- per-phase elapsed timing
- progress phases and review previews
- repeated generation on the same sample, including 2 → 5 record reuse
- cached-result reuse and forced regeneration
- dark-mode toggle
- model cache reuse after a page reload
- the WebLLM regression tests

Requirements for the browser suite: Chrome, WebGPU, and network access for the first model download. The suite serves the app on `http://127.0.0.1:8766` so it does not collide with `npm run serve`. Set `HEADED=1` to watch the browser while it runs.

## Model choices

The app was benchmarked on the table, Kobo CSV, and partner GeoJSON fixtures. All tested models passed validation with zero repairs; the differences are speed and how many values were accepted from the model rather than filled by the local schema engine.

| Model | Avg generation | Model values (table / Kobo / partner) | Verdict |
|---|---:|---|---|
| Qwen 2.5 1.5B | 6.7s | 9 / 8 / 19 | **Default.** Fastest in real-world use and strongest on partner GeoJSON. |
| **LFM 2.5 1.2B** | **4.7s** | 13 / 10 / 16 | Lighter alternative; best speed/quality balance in the local benchmark. |
| Qwen 2.5 Coder 1.5B | 11.4s | 17 / 9 / 20 | Best structured output, but noticeably slower on GeoJSON. |
| Qwen 2.5 Coder 0.5B | 2.5s | 6 / 4 / 10 | Fastest tested; relies more on local fill. |
| Qwen 2.5 0.5B | 2.9s | 6 / 4 / 15 | Fastest general SLM; better partner GeoJSON than the Coder 0.5B. |
| MiniCPM5 2B | 31.0s | 15 / 0 / 21 | Excluded: very slow, and Kobo generation fell back entirely to local values. |

The model picker now exposes:

- **Recommended:** Qwen 2.5 1.5B
- **Alternatives:** LFM 2.5 1.2B, Qwen 2.5 Coder 1.5B
- **Fastest:** Qwen 2.5 Coder 0.5B, Qwen 2.5 0.5B

Qwen 2.5 1.5B is the default because it is fastest in real use and strongest on partner GeoJSON. Qwen 2.5 0.5B is the fastest general option at ~2.9s average; the Coder 0.5B is the fastest tested for structured JSON-style output at ~2.5s average.

To rerun the comparison against the fixtures:

```bash
npm run benchmark:models
```

Results are written to `test-results/model-benchmark.json`. The benchmark is manual because it downloads and runs each model. First-load times include the model download; subsequent loads use the browser cache.

## WebLLM JSON mode and repeated-generation fix

The original app sent:

```js
response_format = { type: "json_object" };
```

WebLLM treats this as grammar-constrained generation and tries to compile `response_format.schema`, which is `undefined`. That caused:

```
GrammarMatcherInitError: Failed to initialize the grammar matcher ...
Cannot pass non-string to std::string
```

Passing a real schema string fixed that crash, but exposure during testing found a second WebLLM 0.2.89 issue: a second grammar-constrained request for the same dataset can hang indefinitely. The same sequential requests without `response_format` complete normally.

The app therefore generates without JSON grammar constraints and relies on:

1. a strict prompt,
2. tolerant JSON extraction,
3. local normalization and repair,
4. validation against the original sample.

The adapter still supports a schema string and a grammar fallback for optional use. The retry path is recorded as `grammarFallback`.

## Project layout

```
index.html
.nojekyll
.github/workflows/pages.yml
src/
  core/        parsing, schema, generation, validation, exporters, spatial relocation
  llm/         WebLLM and fake engine adapters
  ui/          app wiring, styles, previews, progress/ETA, maps
tests/
  unit/        pure module tests
  integration/ end-to-end pipeline tests with a fake engine
  browser/     real Chrome + WebLLM tests and model cache warm-up
  fixtures/    Kobo, CoMapeo, partner GeoJSON and table samples
```
