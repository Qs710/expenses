'use strict';
// ---------- القائمة ----------
// كل قسم في شاشة؛ نفتح شاشة العنصر من القائمة قبل التعامل معه
async function reveal(locator) {
  await locator.evaluate((el) => {
    const s = el.closest('[data-view]');
    if (s && s.hidden) document.querySelector(`#menu [data-go="${s.dataset.view.split(' ')[0]}"]`).click();
  }, null, { timeout: 3000 }).catch(() => {});
}
function autoNavigate(page) {
  const Locator = Object.getPrototypeOf(page.locator('body'));
  if (!Locator.patched) {
    Locator.patched = true;
    for (const m of ['click', 'fill', 'selectOption', 'setChecked', 'inputValue', 'boundingBox']) {
      const original = Locator[m];
      Locator[m] = async function (...args) { await reveal(this.first()); return original.apply(this, args); };
    }
  }
  for (const m of ['click', 'fill', 'selectOption', 'inputValue']) {
    const original = page[m].bind(page);
    page[m] = async (selector, ...args) => { await reveal(page.locator(selector).first()); return original(selector, ...args); };
  }
}

module.exports = { reveal, autoNavigate };
