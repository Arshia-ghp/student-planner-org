// پلنر: همگام‌سازی خصوصی با Google Sheets و یادآورهای Google Calendar
// این فایل را در پروژه Google Apps Script خصوصی خودت قرار بده.
// SYNC_PIN را فقط در پروژه خصوصی Apps Script تغییر بده و هرگز داخل GitHub منتشر نکن.
const SYNC_PIN = 'CHANGE_THIS_WITH_A_LONG_RANDOM_PIN';
const SHEET_NAME = 'PlannerData';
const TASK_EVENT_MAP_KEY = 'PLANNER_TASK_CALENDAR_EVENT_MAP';
const LAST_REMINDER_STATUS_KEY = 'PLANNER_LAST_REMINDER_STATUS';
const TASK_REMINDER_MINUTES = [1440, 720, 360, 120]; // 24h, 12h, 6h, 2h

function doGet(e) {
  const callback = e && e.parameter ? (e.parameter.callback || '') : '';
  try {
    checkPin_(e && e.parameter ? (e.parameter.pin || '') : '');
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    let data;
    try {
      const sheet = getSheet_();
      const raw = sheet.getRange('A1').getValue();
      data = raw ? JSON.parse(String(raw)) : emptyData_();
    } finally {
      lock.releaseLock();
    }
    return output_({ ok: true, data: data, reminders: getReminderStatus_() }, callback);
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
    lock.waitLock(30000);
    let savedAt;
    let reminderStatus;
    try {
      const sheet = getSheet_();
      sheet.getRange('A1').setValue(JSON.stringify(data));
      savedAt = new Date().toISOString();

      // Calendar reminders are handled separately so a Calendar permission problem
      // does not prevent the user's Planner data from being safely saved to Sheets.
      try {
        reminderStatus = syncTaskCalendarReminders_(data.tasks || []);
      } catch (calendarError) {
        reminderStatus = {
          ok: false,
          taskCount: 0,
          reminderCount: 0,
          error: String(calendarError && calendarError.message ? calendarError.message : calendarError)
        };
      }
      reminderStatus.checkedAt = savedAt;
      PropertiesService.getScriptProperties().setProperty(LAST_REMINDER_STATUS_KEY, JSON.stringify(reminderStatus));
    } finally {
      lock.releaseLock();
    }
    return output_({ ok: true, savedAt: savedAt, reminders: reminderStatus }, '');
  } catch (err) {
    return output_({ ok: false, error: String(err && err.message ? err.message : err) }, '');
  }
}

function authorizePlannerCalendar() {
  // Run this function manually once from the Apps Script editor to grant Calendar access.
  // It only reads the default calendar ID and does not create an event.
  return CalendarApp.getDefaultCalendar().getId();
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

function getReminderStatus_() {
  const raw = PropertiesService.getScriptProperties().getProperty(LAST_REMINDER_STATUS_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (_) { return null; }
}

function syncTaskCalendarReminders_(tasks) {
  const calendar = CalendarApp.getDefaultCalendar();
  const props = PropertiesService.getScriptProperties();
  let eventMap = {};
  try { eventMap = JSON.parse(props.getProperty(TASK_EVENT_MAP_KEY) || '{}'); } catch (_) { eventMap = {}; }

  const nowMs = Date.now();
  const taskIds = {};
  let taskCount = 0;
  let reminderCount = 0;
  let created = 0;
  let updated = 0;
  let removed = 0;
  let skipped = 0;

  (tasks || []).forEach(function(task) {
    if (!task || !task.id) return;
    const taskId = String(task.id);
    taskIds[taskId] = true;

    const isActive = !task.done && !task.deleted && task.due && (task.dueAt || task.dueTime);
    const oldEntry = eventMap[taskId];
    const oldEventId = typeof oldEntry === 'string' ? oldEntry : (oldEntry && oldEntry.eventId ? oldEntry.eventId : '');
    if (!isActive) {
      if (oldEventId) {
        const oldEvent = calendar.getEventById(oldEventId);
        if (oldEvent) { oldEvent.deleteEvent(); removed += 1; }
        delete eventMap[taskId];
      }
      return;
    }

    const dueAt = taskDueDate_(task);
    if (!dueAt || isNaN(dueAt.getTime())) {
      skipped += 1;
      return;
    }

    const futureReminders = TASK_REMINDER_MINUTES.filter(function(minutes) {
      return dueAt.getTime() - minutes * 60000 > nowMs + 60000;
    });

    // If every requested reminder time has already passed, do not create an event
    // that can no longer produce any of the requested notifications.
    if (dueAt.getTime() <= nowMs || futureReminders.length === 0) {
      if (oldEventId) {
        const expiredEvent = calendar.getEventById(oldEventId);
        if (expiredEvent) { expiredEvent.deleteEvent(); removed += 1; }
        delete eventMap[taskId];
      }
      skipped += 1;
      return;
    }

    const signature = JSON.stringify({
      title: String(task.title || 'وظیفه بدون عنوان'),
      dueAt: dueAt.toISOString(),
      notes: String(task.notes || ''),
      done: Boolean(task.done),
      deleted: Boolean(task.deleted)
    });

    if (oldEventId && oldEntry && typeof oldEntry === 'object' && oldEntry.signature === signature) {
      taskCount += 1;
      reminderCount += futureReminders.length;
      return; // Avoid Calendar API calls and never reset timers on routine sync.
    }
    let event = oldEventId ? calendar.getEventById(oldEventId) : null;

    const endAt = new Date(dueAt.getTime() + 5 * 60000);
    const description = [
      'این یادآور به‌صورت خودکار از برنامه پلنر ساخته شده است.',
      'مهلت نهایی: ' + dueAt.toLocaleString(),
      task.notes ? 'توضیحات: ' + String(task.notes) : ''
    ].filter(Boolean).join('\n');
    const title = 'مهلت پلنر: ' + String(task.title || 'وظیفه بدون عنوان');

    if (event) {
      event.setTitle(title);
      event.setTime(dueAt, endAt);
      event.setDescription(description);
      event.removeAllReminders();
      updated += 1;
    } else {
      event = calendar.createEvent(title, dueAt, endAt, { description: description });
      created += 1;
    }

    event.setVisibility(CalendarApp.Visibility.PRIVATE);
    event.setTransparency(CalendarApp.EventTransparency.TRANSPARENT);
    futureReminders.forEach(function(minutes) { event.addPopupReminder(minutes); });
    event.setTag('plannerTaskId', taskId);
    event.setTag('plannerSignature', signature);
    eventMap[taskId] = { eventId: event.getId(), signature: signature };
    taskCount += 1;
    reminderCount += futureReminders.length;
  });

  // Remove Calendar events whose tasks no longer exist in the synced data.
  Object.keys(eventMap).forEach(function(taskId) {
    if (!taskIds[taskId]) {
      const entry = eventMap[taskId];
      const eventId = typeof entry === 'string' ? entry : (entry && entry.eventId ? entry.eventId : '');
      const orphan = eventId ? calendar.getEventById(eventId) : null;
      if (orphan) { orphan.deleteEvent(); removed += 1; }
      delete eventMap[taskId];
    }
  });

  props.setProperty(TASK_EVENT_MAP_KEY, JSON.stringify(eventMap));
  return {
    ok: true,
    taskCount: taskCount,
    reminderCount: reminderCount,
    created: created,
    updated: updated,
    removed: removed,
    skipped: skipped
  };
}

function taskDueDate_(task) {
  if (task.dueAt) return new Date(task.dueAt);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(task.due || ''));
  if (!match) return null;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(task.dueTime || '')) ? task.dueTime : '23:59';
  return Utilities.parseDate(match[1] + '-' + match[2] + '-' + match[3] + ' ' + time, Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
}

function output_(obj, callback) {
  const json = JSON.stringify(obj);
  if (callback && /^[A-Za-z_$][0-9A-Za-z_$]*$/.test(callback)) {
    return ContentService.createTextOutput(callback + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}
