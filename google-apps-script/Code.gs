// Student Planner cloud sync endpoint.
// 1) Create a Google Apps Script project.
// 2) Paste this entire file.
// 3) Replace CHANGE_THIS_WITH_A_LONG_RANDOM_PIN with your own private PIN.
// 4) Deploy > New deployment > Web app > Execute as: Me > Who has access: Anyone.
const SYNC_PIN = 'CHANGE_THIS_WITH_A_LONG_RANDOM_PIN';
const SHEET_NAME = 'PlannerData';

function doGet(e) {
  try {
    checkPin_(e.parameter.pin || '');
    const sheet = getSheet_();
    const raw = sheet.getRange('A1').getValue();
    const data = raw ? JSON.parse(raw) : { tasks: [], classes: [], deadlines: [], revision: 0 };
    const payload = { ok: true, data: data };
    return output_(payload, e.parameter.callback || '');
  } catch (err) {
    return output_({ ok: false, error: String(err.message || err) }, e.parameter.callback || '');
  }
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents || '{}');
    checkPin_(body.pin || '');
    const data = body.data;
    if (!data || !Array.isArray(data.tasks) || !Array.isArray(data.classes) || !Array.isArray(data.deadlines)) {
      throw new Error('Invalid planner data');
    }
    getSheet_().getRange('A1').setValue(JSON.stringify(data));
    return output_({ ok: true, savedAt: new Date().toISOString() }, '');
  } catch (err) {
    return output_({ ok: false, error: String(err.message || err) }, '');
  }
}

function checkPin_(pin) {
  if (SYNC_PIN.indexOf('CHANGE_THIS') === 0 || pin !== SYNC_PIN) throw new Error('Invalid sync PIN or setup is incomplete');
}
function getSheet_() {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('SPREADSHEET_ID');
  let ss;
  if (id) {
    ss = SpreadsheetApp.openById(id);
  } else {
    ss = SpreadsheetApp.create('Student Planner Cloud Data');
    props.setProperty('SPREADSHEET_ID', ss.getId());
  }
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) sheet.getRange('A1').setValue('');
  return sheet;
}
function output_(obj, callback) {
  const json = JSON.stringify(obj);
  if (callback && /^[A-Za-z_$][0-9A-Za-z_$]*$/.test(callback)) {
    return ContentService.createTextOutput(callback + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}