/**
 * مزامنة «سجل الديون». يخزّن ملفاً واحداً مشفّراً في Drive صاحب السكربت.
 * النشر: Deploy > New deployment > Web app، Execute as: Me، Who has access: Anyone.
 * السكربت لا يرى بياناتك: التشفير يتم على جهازك قبل الإرسال.
 */
var MAX_DATA = 5000000;

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var req = JSON.parse(e.postData.contents);
    if (!/^[a-f0-9]{64}$/.test(req.id)) return reply({ error: 'bad' });
    var props = PropertiesService.getScriptProperties();
    // أول جهاز يرفع يصبح صاحب السجل؛ أي رمز آخر يُرفض
    var owner = props.getProperty('owner');
    if (owner && owner !== req.id) return reply({ error: 'forbidden' });
    var fileId = props.getProperty('file');
    var file = fileId ? DriveApp.getFileById(fileId) : null;
    var current = file ? JSON.parse(file.getBlob().getDataAsString()) : { rev: 0, data: null };
    if (req.action === 'get') return reply(current);
    if (req.action !== 'put' || typeof req.data !== 'string' || req.data.length > MAX_DATA) return reply({ error: 'bad' });
    if (req.rev !== current.rev) return reply({ error: 'conflict' });
    var next = JSON.stringify({ rev: current.rev + 1, data: req.data });
    if (file) {
      file.setContent(next);
    } else {
      file = DriveApp.createFile('debts-sync.json', next, 'application/json');
      props.setProperty('file', file.getId());
      props.setProperty('owner', req.id);
    }
    return reply({ rev: current.rev + 1 });
  } catch (err) {
    return reply({ error: 'server' });
  } finally {
    lock.releaseLock();
  }
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
