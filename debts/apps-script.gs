/**
 * مزامنة «سجل الديون». يخزّن ملفاً واحداً مشفّراً في Drive صاحب السكربت.
 * النشر: Deploy > New deployment > Web app، Execute as: Me، Who has access: Anyone.
 * السكربت لا يرى بياناتك: التشفير يتم على جهازك قبل الإرسال.
 */
var MAX_DATA = 5000000;

function doPost(e) {
  // الفحوص الرخيصة قبل القفل حتى لا يعطّل طلب غريب مزامنتك
  var req, bad = { error: 'bad' };
  try {
    if (e.postData.contents.length > MAX_DATA + 1000) return reply({ error: 'too-big' });
    req = JSON.parse(e.postData.contents);
    if (!/^[a-f0-9]{64}$/.test(req.id)) return reply(bad);
    if (req.action !== 'get') {
      if (req.action !== 'put' || typeof req.data !== 'string' || typeof req.rev !== 'number') return reply(bad);
      if (req.data.length > MAX_DATA) return reply({ error: 'too-big' });
    }
    if (!isOwner(req.id)) return reply({ error: 'forbidden' });
  } catch (err) {
    return reply(bad);
  }
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    // نعيد الفحص داخل القفل: ربما سبقنا جهاز آخر
    if (!isOwner(req.id)) return reply({ error: 'forbidden' });
    var props = PropertiesService.getScriptProperties();
    var file = openFile(props.getProperty('file'));
    var current = file ? JSON.parse(file.getBlob().getDataAsString()) : { rev: 0, data: null };
    // رقم أقل من آخر رقم كتبناه = الملف رجع لنسخة قديمة: نعطيه معرّفاً جديداً لتنتبه الأجهزة
    if (file && current.rev < Number(props.getProperty('rev') || 0)) {
      current = { store: Utilities.getUuid(), rev: current.rev, data: current.data };
      file.setContent(JSON.stringify(current));
      props.setProperty('rev', String(current.rev));
    }
    if (req.action === 'get') return reply(current);
    if (req.rev !== current.rev) return reply({ error: 'conflict' });
    var next = { store: current.store || Utilities.getUuid(), rev: current.rev + 1, data: req.data };
    if (file) {
      file.setContent(JSON.stringify(next));
    } else {
      file = DriveApp.createFile('debts-sync.json', JSON.stringify(next), 'application/json');
      props.setProperty('file', file.getId());
      props.setProperty('owner', req.id);
    }
    props.setProperty('rev', String(next.rev));
    return reply({ rev: next.rev, store: next.store });
  } catch (err) {
    return reply({ error: 'server' });
  } finally {
    lock.releaseLock();
  }
}

// أول جهاز يرفع يصبح صاحب السجل؛ أي رمز آخر يُرفض
function isOwner(id) {
  var owner = PropertiesService.getScriptProperties().getProperty('owner');
  return !owner || owner === id;
}

// ملف محذوف نهائياً أو في المهملات يُعتبر غير موجود، فيُنشأ غيره
function openFile(id) {
  if (!id) return null;
  var file;
  try {
    file = DriveApp.getFileById(id);
  } catch (first) {
    try { file = DriveApp.getFileById(id); } catch (gone) { return null; } // محاولة ثانية لخطأ عابر
  }
  return file.isTrashed() ? null : file;
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
