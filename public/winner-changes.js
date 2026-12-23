(function () {
  var panel = document.getElementById('winners');
  if (!panel) return;
  var weekSel = document.getElementById('wc-week');
  var kindSel = document.getElementById('wc-kind');
  var search = document.getElementById('wc-search');
  var expandBtn = document.getElementById('wc-expand');
  var countEl = document.getElementById('wc-count');
  var emptyEl = document.getElementById('wc-empty');
  var feed = document.getElementById('wc-feed');
  if (!feed) return;

  function norm(s) {
    return String(s || '').replace(/^\s+|\s+$/g, '').toLowerCase();
  }

  function cardMatch(card, week, kind, q) {
    if (week && card.getAttribute('data-date') !== week) return false;
    var brand = card.getAttribute('data-brand') || '';
    var cardKind = card.getAttribute('data-kind') || '';
    if (kind === 'platform' && cardKind !== 'platform') return false;
    if (kind === 'brand' && cardKind !== 'brand') return false;
    if (kind.indexOf('brand:') === 0 && brand !== kind.slice(6)) return false;
    if (q) {
      var blob = norm(card.getAttribute('data-search') || card.textContent || '');
      if (blob.indexOf(q) < 0) return false;
    }
    return true;
  }

  function apply() {
    var week = weekSel ? weekSel.value : '';
    var kind = kindSel ? kindSel.value : 'all';
    var q = search ? norm(search.value) : '';
    var cards = feed.querySelectorAll('.wc-card');
    var shown = 0;
    Array.prototype.forEach.call(cards, function (card) {
      var ok = cardMatch(card, week, kind, q);
      card.hidden = !ok;
      if (ok) shown++;
    });
    Array.prototype.forEach.call(feed.querySelectorAll('.wc-week'), function (weekEl) {
      var any = Array.prototype.some.call(weekEl.querySelectorAll('.wc-card'), function (c) { return !c.hidden; });
      weekEl.hidden = !any;
      Array.prototype.forEach.call(weekEl.querySelectorAll('.wc-grid'), function (grid) {
        var vis = Array.prototype.some.call(grid.querySelectorAll('.wc-card'), function (c) { return !c.hidden; });
        grid.hidden = !vis;
        var h = grid.previousElementSibling;
        if (h && h.classList.contains('wc-h')) h.hidden = !vis;
      });
    });
    if (countEl) countEl.textContent = shown === cards.length ? cards.length + ' עדכונים' : shown + ' מתוך ' + cards.length + ' עדכונים';
    if (emptyEl) emptyEl.hidden = shown !== 0;
  }

  function setExpanded(on) {
    Array.prototype.forEach.call(feed.querySelectorAll('.wc-week-box'), function (box) { box.open = !!on; });
    if (expandBtn) {
      expandBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      expandBtn.textContent = on ? 'כווץ שבועות' : 'הרחב שבועות';
    }
  }

  if (weekSel) weekSel.addEventListener('change', apply);
  if (kindSel) kindSel.addEventListener('change', apply);
  if (search) search.addEventListener('input', apply);
  if (expandBtn) expandBtn.addEventListener('click', function () {
    setExpanded(expandBtn.getAttribute('aria-pressed') !== 'true');
  });
  apply();
})();
