# Sunflower star and *Vibrio pectenicida* tracker

This is the public site where I track environmental DNA (eDNA) results for sunflower stars (*Pycnopodia helianthoides*) and *Vibrio pectenicida* along the California coast, alongside sea surface temperature. It's the sister site to my [Pycno Tracker](https://madeleinegp.github.io/pycno-tracker/).

Partner labs enter their results in a shared Google Sheet. A GitHub Action checks that Sheet every hour, validates the new rows, and republishes the site, so new sites and results show up on their own without anyone touching this repo.

## How it fits together

```
Google Sheet (private)  ->  Apps Script web app  ->  GitHub Action (hourly)  ->  data/*.json  ->  GitHub Pages
                                                         |
                                     NOAA CoastWatch ERDDAP (MUR SST, daily)
```

- **`apps-script/Code.gs`** lives inside the Sheet. It serves the Sites and Samples tabs as JSON, but only to requests that carry my key, so the Sheet itself never has to be public.
- **`scripts/update_data.py`** pulls that JSON, checks every row, rounds coordinates to 0.01° (about 1 km), and writes `data/`. Rows with problems are skipped and listed in the Action's run summary. If the Sheet can't be reached, nothing changes and the site keeps the last good data.
- **`data/temperature.json`** holds weekly mean sea surface temperature at the nearest ocean grid cell to each site, from NASA JPL's MUR SST analysis via NOAA CoastWatch ERDDAP. It's refreshed once a day and only fetches weeks it doesn't have yet. The temperature layer on the maps comes straight from NASA GIBS tiles in the browser.
- **`index.html`, `css/`, `js/`** are the site itself: plain HTML, CSS and JavaScript, with Leaflet for the maps. There's no build step.

## Exact coordinates stay private

Sunflower stars are critically endangered, so exact sampling locations never go into this repo. Only the Sheet has them. Everything in `data/` is rounded to about 1 km before it's committed, and site names are fine to show.

## Entering data

The Sheet has a "How to enter data" tab. The short version:

- Add a site on the **Sites** tab before entering any samples from it. On the **Samples** tab, pick the site by its full name.
- Every water sample gets its own row on the **Samples** tab, one row per target. Repeat visits are new rows; nothing gets overwritten.
- Only rows with **Ready to publish** ticked appear on the site.

When a site has several samples in one week, the site shows "detected in X of Y samples" and the highest concentration that week. Each individual sample is still plotted on the site's chart.

## One-time setup

1. **Sheet to Apps Script.** In the Sheet, open Extensions > Apps Script, paste in `apps-script/Code.gs`, and save. Run `setUpKey` once and copy the key it logs. Then Deploy > New deployment > Web app, with "Execute as: Me" and "Who has access: Anyone", and copy the web app URL.
2. **Secrets.** In this repo, go to Settings > Secrets and variables > Actions and add `SHEET_URL` (the web app URL) and `SHEET_KEY` (the key).
3. **Pages.** Settings > Pages > Source: **GitHub Actions**.
4. **First run.** Actions tab > "Update data and publish site" > Run workflow (leave "Also refresh sea surface temperature" ticked).

## Changing things by hand

- **Header photo, contact email, partner logos:** `js/config.js`. Logos go in `images/partners/`.
- **Page text:** the `homeView`, `speciesView`, `methodsView` and similar functions in `js/app.js`.
- **Testing the data script locally:** `python scripts/update_data.py --from-file export.json`, where `export.json` is a saved copy of what the web app returns.

## Data sources

- eDNA results: partner labs (see the Partners page).
- Sea surface temperature: JPL MUR MEaSUREs Project. 2015. GHRSST Level 4 MUR Global Foundation Sea Surface Temperature Analysis (v4.1). PO.DAAC, CA, USA. Site values accessed through NOAA CoastWatch ERDDAP (`jplMURSST41`); map layer through NASA GIBS (`GHRSST_L4_MUR_Sea_Surface_Temperature`).
- Basemap: Esri World Ocean.
