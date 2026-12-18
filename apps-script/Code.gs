/**
 * I paste this into the data Sheet (Extensions > Apps Script) and deploy it as a web app.
 * It hands the Sites and Samples tabs to my GitHub Action as JSON, so the Sheet itself
 * can stay private. Requests without the right key get nothing back.
 *
 * One-time setup:
 *   1. Run setUpKey() once from the editor and copy the key it logs.
 *   2. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 *   3. Put the web app URL and the key into the repo as the secrets SHEET_URL and SHEET_KEY.
 */

const TABS = ['Sites', 'Samples'];
const TZ = 'America/Los_Angeles';

function doGet(e) {
  const key = PropertiesService.getScriptProperties().getProperty('API_KEY');
  if (!key || !e || !e.parameter || e.parameter.key !== key) {
    return json_({ error: 'unauthorized' });
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const out = { fetched: new Date().toISOString() };
  TABS.forEach(name => {
    const sheet = ss.getSheetByName(name);
    out[name.toLowerCase()] = sheet ? rows_(sheet) : [];
  });
  return json_(out);
}

// Each row becomes an object keyed by the header text. _row is the Sheet row number,
// so the Action's error report can point me at the exact row to fix.
function rows_(sheet) {
  const values = sheet.getDataRange().getValues();
  const header = values.shift().map(h => String(h).trim());
  const out = [];
  values.forEach((r, i) => {
    if (!r.some(c => c !== '' && c !== null)) return;
    const o = { _row: i + 2 };
    header.forEach((h, j) => {
      if (!h) return;
      let c = r[j];
      if (c instanceof Date) c = Utilities.formatDate(c, TZ, 'yyyy-MM-dd');
      o[h] = c;
    });
    out.push(o);
  });
  return out;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// Run once by hand. Running it again makes a new key, and the old one stops working.
function setUpKey() {
  const key = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperty('API_KEY', key);
  Logger.log('Your key: ' + key);
}
