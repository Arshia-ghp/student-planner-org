// پلنر: همگام‌سازی خصوصی با Google Sheets از طریق Google Apps Script
// این فایل را در یک پروژه Apps Script خصوصی Paste کن.
// فقط در همان پروژه Apps Script مقدار SYNC_PIN را تغییر بده؛ PIN را در GitHub منتشر نکن.
const SYNC_PIN = 'CHANGE_THIS_WITH_A_LONG_RANDOM_PIN';
const SHEET_NAME = 'PlannerData';

function doGet(e) {
  const callback = e && e.parameter ? (e.parameter.callback || '') : '';
  try {
    checkPin_(e && e.parameter ? (e.parameter.pin || '') : '');
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    let data;
    try {
      const sheet = getSheet_();
      const raw = sheet.getRange('A1').getValue();
      data = raw ? JSON.parse(String(raw)) : emptyData_();
    } finally {
      lock.releaseLock();
    }
    return output_({ ok: true, data: data }, callback);
  } catch (err) {
    return output_({ ok: false, error: String(err && err.message ? err.message : err) }, callback);
  }
}

function doPost(e) {
  try {
    const body = JSON.parse(e && e.postData ? (e.postData.contents || '{}') : '{}');
    checkPin_(body.pin || '');
    const data = body.data;
    validateData_(data);

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    let savedAt;
    try {
      const sheet = getSheet_();
      sheet.getRange('A1').setValue(JSON.stringify(data));
      savedAt = new Date().toISOString();
    } finally {
      lock.releaseLock();
    }
    return output_({ ok: true, savedAt: savedAt }, '');
  } catch (err) {
    return output_({ ok: false, error: String(err && err.message ? err.message : err) }, '');
  }
}

function checkPin_(pin) {
  if (SYNC_PIN.indexOf('CHANGE_THIS') === 0 || pin !== SYNC_PIN) {
    throw new Error('کد همگام‌سازی نادرست است یا راه‌اندازی کامل نشده است.');
  }
}

function validateData_(data) {
  if (!data || !Array.isArray(data.tasks) || !Array.isArray(data.classes) || !Array.isArray(data.deadlines)) {
    throw new Error('ساختار اطلاعات پلنر معتبر نیست.');
  }
}

function emptyData_() {
  return { tasks: [], classes: [], deadlines: [], revision: 0 };
}

function getSheet_() {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('SPREADSHEET_ID');
  let ss;
  if (id) {
    ss = SpreadsheetApp.openById(id);
  } else {
    ss = SpreadsheetApp.create('Planner Cloud Data');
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
