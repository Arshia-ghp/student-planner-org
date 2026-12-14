/**
 * Run once from the existing Planner Cloud Sync Apps Script project to stop
 * the old five-minute Gmail reminder trigger. This does not change SYNC_PIN,
 * Spreadsheet data, doGet, doPost, or the Google Sheets sync endpoint.
 */
function disablePlannerEmailReminders() {
  const handlerName = 'checkPlannerReminders';
  let removed = 0;
  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if (trigger.getHandlerFunction() === handlerName) {
      ScriptApp.deleteTrigger(trigger);
      removed += 1;
    }
  });

  const props = PropertiesService.getScriptProperties();
  props.deleteProperty('REMINDER_EMAIL');
  props.deleteProperty('REMINDER_LAST_CHECK_MS');

  const message = 'تعداد ' + removed + ' محرک ایمیل یادآوری حذف شد. همگام‌سازی Google Sheets و PIN دست‌نخورده باقی ماند.';
  Logger.log(message);
  return message;
}
