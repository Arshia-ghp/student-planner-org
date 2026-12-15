// NavaNote: همگام‌سازی خصوصی با Google Sheets + یادآوری مهلت وظایف
// این فایل را در پروژه Google Apps Script خودت قرار بده.
// PIN را فقط در Apps Script نگه دار و هرگز در GitHub منتشر نکن.
const SYNC_PIN = 'CHANGE_THIS_WITH_A_LONG_RANDOM_PIN';
const SHEET_NAME = 'PlannerData';
const REMINDER_LOG_SHEET = 'PlannerReminderLog';
const REMINDER_HOURS = [24, 12, 6, 2];
const REMINDER_TRIGGER_HANDLER = 'checkPlannerReminders';
const REMINDER_TIME_ZONE = 'Asia/Tehran';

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
    throw new Error('ساختار اطلاعات NavaNote معتبر نیست.');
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

function getReminderLogSheet_() {
  const ss = getSheet_().getParent();
  let sheet = ss.getSheetByName(REMINDER_LOG_SHEET);
  if (!sheet) sheet = ss.insertSheet(REMINDER_LOG_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, 6).setValues([['eventKey', 'taskId', 'taskTitle', 'hoursBefore', 'dueAt', 'sentAt']]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/** Run this function exactly once manually from the Apps Script editor. */
function setupPlannerReminders() {
  checkPinSetup_();
  const ownerEmail = Session.getEffectiveUser().getEmail();
  if (!ownerEmail) {
    throw new Error('ایمیل حساب مالک اسکریپت قابل تشخیص نیست. با همان حساب Google که پروژه را ساخته‌ای وارد Apps Script شو و دوباره اجرا کن.');
  }

  // Ensure the private spreadsheet and reminder log exist before enabling the trigger.
  getSheet_();
  getReminderLogSheet_();

  // Avoid installing duplicate five-minute triggers.
  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if (trigger.getHandlerFunction() === REMINDER_TRIGGER_HANDLER) {
      ScriptApp.deleteTrigger(trigger);
    }
  });

  const props = PropertiesService.getScriptProperties();
  props.setProperty('REMINDER_EMAIL', ownerEmail);
  props.setProperty('REMINDER_LAST_CHECK_MS', String(Date.now()));

  ScriptApp.newTrigger(REMINDER_TRIGGER_HANDLER)
    .timeBased()
    .everyMinutes(5)
    .create();

  // A one-time test email confirms the destination and grants MailApp permission.
  MailApp.sendEmail({
    to: ownerEmail,
    subject: 'NavaNote: اعلان‌های مهلت فعال شدند',
    body: 'اعلان‌های مهلت NavaNote با موفقیت فعال شدند. از این پس برای وظایفی که تاریخ پایان دارند، ۲۴، ۱۲، ۶ و ۲ ساعت پیش از موعد ایمیل یادآوری ارسال می‌شود.\n\nاگر اعلان Gmail روی گوشی روشن باشد، این ایمیل‌ها به‌صورت اعلان گوشی نمایش داده می‌شوند.'
  });

  Logger.log('Planner reminders enabled for: ' + ownerEmail);
  return 'یادآوری‌ها فعال شدند. ایمیل آزمایشی به ' + ownerEmail + ' ارسال شد.';
}

function checkPinSetup_() {
  if (SYNC_PIN.indexOf('CHANGE_THIS') === 0) {
    throw new Error('ابتدا مقدار SYNC_PIN را در بالای Code.gs با PIN محرمانه خودت جایگزین کن.');
  }
}

/** Runs automatically every five minutes after setupPlannerReminders(). */
function checkPlannerReminders() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;

  try {
    checkPinSetup_();
    const props = PropertiesService.getScriptProperties();
    const recipient = props.getProperty('REMINDER_EMAIL') || Session.getEffectiveUser().getEmail();
    if (!recipient) throw new Error('ایمیل مقصد یادآوری مشخص نیست. setupPlannerReminders را دوباره اجرا کن.');

    const now = Date.now();
    const dataSheet = getSheet_();
    const raw = dataSheet.getRange('A1').getValue();
    if (!raw) return;

    const data = JSON.parse(String(raw));
    validateData_(data);
    const logSheet = getReminderLogSheet_();
    const logLastRow = logSheet.getLastRow();
    const loggedKeys = new Set();
    if (logLastRow > 1) {
      logSheet.getRange(2, 1, logLastRow - 1, 1).getValues().forEach(function(row) {
        if (row[0]) loggedKeys.add(String(row[0]));
      });
    }

    const dueReminders = [];
    (data.tasks || []).forEach(function(task) {
      if (!task || task.done || task.deleted) return;
      const dueAt = getTaskDueAt_(task);
      if (!dueAt || dueAt <= now) return;

      REMINDER_HOURS.forEach(function(hours) {
        const reminderAt = dueAt - hours * 60 * 60 * 1000;
        const eventKey = String(task.id) + '|' + String(dueAt) + '|' + String(hours);
        // Use the task's own last-edit timestamp rather than a global last-check
        // window. This recovers reminders missed while the trigger was delayed or
        // when setupPlannerReminders() was run after the reminder threshold.
        const taskUpdatedAt = Number(task.updatedAt) || 0;
        if (reminderAt <= now && reminderAt >= taskUpdatedAt && !loggedKeys.has(eventKey)) {
          dueReminders.push({
            eventKey: eventKey,
            taskId: String(task.id),
            title: String(task.title || 'وظیفه بدون عنوان'),
            hoursBefore: hours,
            dueAt: dueAt,
            dueDisplay: formatReminderDueDisplay_(task, dueAt)
          });
        }
      });
    });

    if (dueReminders.length > 0) {
      if (MailApp.getRemainingDailyQuota() < 1) {
        throw new Error('سهمیه روزانه ارسال ایمیل تمام شده است؛ یادآوری‌ها در اجرای بعدی دوباره بررسی می‌شوند.');
      }

      const lines = dueReminders.map(function(item, index) {
        return toPersianDigits_(index + 1) + ') ' + item.title + '\nمهلت: ' + item.dueDisplay + '\nزمان یادآوری: ' + toPersianDigits_(item.hoursBefore) + ' ساعت مانده به پایان مهلت';
      });
      const subject = 'NavaNote: ' + toPersianDigits_(dueReminders.length) + ' یادآوری مهلت وظیفه';
      const body = 'این یادآوری خودکار NavaNote است.\n\n' + lines.join('\n\n') + '\n\nبرای جلوگیری از تکرار، هر یادآوری فقط یک‌بار ارسال می‌شود.';

      MailApp.sendEmail({ to: recipient, subject: subject, body: body, name: 'NavaNote' });

      const sentAt = new Date().toISOString();
      const rows = dueReminders.map(function(item) {
        return [item.eventKey, item.taskId, item.title, item.hoursBefore, item.dueAt, sentAt];
      });
      logSheet.getRange(logSheet.getLastRow() + 1, 1, rows.length, 6).setValues(rows);
    }

    // Unsent reminder thresholds remain eligible until they are logged.
    // A failed email is retried on the next trigger run.
  } finally {
    lock.releaseLock();
  }
}

function getTaskDueAt_(task) {
  const stored = Number(task.dueAt);
  if (Number.isFinite(stored) && stored > 0) return stored;
  if (typeof task.due !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(task.due)) return 0;
  const time = typeof task.dueTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(task.dueTime)
    ? task.dueTime
    : '23:59';
  // Fallback for older records that have a date but no stored dueAt timestamp.
  return Utilities.parseDate(task.due + ' ' + time, Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm').getTime();
}

function formatReminderDueDisplay_(task, dueAt) {
  const saved = String(task.dueDisplay || '').trim();
  // Older builds may have stored a machine-format Gregorian date in dueDisplay.
  // Rebuild that value from the timestamp so reminder emails always show Solar Hijri.
  if (saved && !/^\d{4}-\d{2}-\d{2}/.test(saved)) return toPersianDigits_(saved);
  return formatDueFallback_(dueAt);
}

function formatDueFallback_(dueAt) {
  const date = new Date(dueAt);
  const parts = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: REMINDER_TIME_ZONE
  }).formatToParts(date).reduce(function(result, part) {
    result[part.type] = part.value;
    return result;
  }, {});
  const dateLabel = parts.day + ' ' + parts.month + ' ' + parts.year;
  const timeLabel = toPersianDigits_(Utilities.formatDate(date, REMINDER_TIME_ZONE, 'HH:mm'));
  return dateLabel + ' · ' + timeLabel;
}

function toPersianDigits_(value) {
  return String(value).replace(/[0-9]/g, function(digit) {
    return '۰۱۲۳۴۵۶۷۸۹'[Number(digit)];
  });
}

function output_(obj, callback) {
  const json = JSON.stringify(obj);
  if (callback && /^[A-Za-z_$][0-9A-Za-z_$]*$/.test(callback)) {
    return ContentService.createTextOutput(callback + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}
