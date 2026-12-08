const COLUMNS = [
  'participantId', 'session', 'phase', 'puzzleId', 'role', 'text', 'answers',
  'correct', 'score', 'estimatedScore', 'secondsSpent', 'tabSwitchCount', 'timestamp'
];

function doPost(e) {
  const respond = ok => ContentService.createTextOutput(JSON.stringify({ ok }))
    .setMimeType(ContentService.MimeType.JSON);
  try {
    const body = JSON.parse(e.postData.contents);
    const props = PropertiesService.getScriptProperties();
    const token = props.getProperty('SHEET_TOKEN');
    if (!token || body.token !== token || !['results', 'chat'].includes(body.type) ||
        !Array.isArray(body.records) || body.records.length !== (body.type === 'results' ? 1 : 2)) {
      return respond(false);
    }

    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const sheet = SpreadsheetApp.openById(props.getProperty('SPREADSHEET_ID'));
      const tab = sheet.getSheetByName(body.type) || sheet.insertSheet(body.type);
      const lastRow = tab.getLastRow();
      if (!lastRow) {
        tab.getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS]);
        tab.setFrozenRows(1);
      }
      // A response can be lost after a write. The first saved phase is authoritative.
      if (body.type === 'results' && lastRow > 1) {
        const { participantId, session, phase } = body.records[0];
        const previous = tab.getRange(2, 1, lastRow - 1, 3).getValues();
        if (previous.some(row => String(row[0]) === participantId && row[1] === session && row[2] === phase)) {
          return respond(true);
        }
      }

      const timestamp = new Date().toISOString();
      const rows = body.records.map(record => COLUMNS.map(column =>
        column === 'timestamp' ? timestamp : cellValue(record[column])
      ));
      tab.getRange(Math.max(lastRow, 1) + 1, 1, rows.length, COLUMNS.length).setValues(rows);
      SpreadsheetApp.flush();
      return respond(true);
    } finally {
      lock.releaseLock();
    }
  } catch {
    return respond(false);
  }
}

function cellValue(value) {
  if (value == null) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  // Store participant IDs and chat text as literal strings, including leading zeroes and formulas.
  if (typeof value === 'string') return "'" + value;
  return value;
}
