// The front page's opening story (site.ts storySection). The section is a tall
// track with a sticky stage; this publishes how far the story has played as
// --sc-p (0 to 1), fades the copy marked data-sc-cue="from to [in] [out]" and
// drifts the data-sc-parallax pictures. The part below it plays the booking.
// Pinned-act timing after scrollcraft by Nate Herk (MIT).
(function () {
  var host = document.querySelector('.story'), R = host && host.shadowRoot;
  var act = R && R.getElementById('split');
  if (!act) return;
  act.classList.add('live');
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var span = parseFloat(act.getAttribute('data-sc-span')) || 1;
  var clamp01 = function (x) { return x < 0 ? 0 : x > 1 ? 1 : x; };
  var smooth = function (x) { x = clamp01(x); return x * x * (3 - 2 * x); };
  var cues = Array.prototype.map.call(act.querySelectorAll('[data-sc-cue]'), function (el) {
    var n = el.getAttribute('data-sc-cue').trim().split(/\s+/).map(parseFloat);
    return { el: el, from: n[0] || 0, to: n.length > 1 ? n[1] : null, rIn: n.length > 2 ? clamp01(n[2]) : 0.3, rOut: n.length > 3 ? clamp01(n[3]) : 0.3 };
  });
  var drift = Array.prototype.map.call(act.querySelectorAll('[data-sc-parallax]'), function (el) {
    return { el: el, rate: parseFloat(el.getAttribute('data-sc-parallax')) || 0 };
  });
  /* Scrolling moves the story one moment at a time. The track is cut into
     equal steps; the step under the scroll position is the target, and the
     story (t) glides to that moment's resting point at its own calm pace.
     Scrolling inside a step changes nothing, and a step only changes once the
     scroll is well past the line between two, so nothing flickers when the
     reader nudges up and down. Reduced motion jumps straight to the moment. */
  var REST = [0, 0.065, 0.088, 0.115, 0.15, 0.182, 0.212, 0.242, 0.272, 0.298, 0.33, 0.455, 0.485, 0.515, 0.5425, 0.5775, 0.63, 0.685, 0.7275, 0.7625, 0.79, 1];
  var N = REST.length, step = 0, t = 0, last = 0;
  var replay = R.getElementById('replay'), next = R.getElementById('next'), count = R.getElementById('count');
  function layout() { act.style.height = span * 100 + 'vh'; }
  function goTo(i) {
    var r = act.getBoundingClientRect(), travel = Math.max(r.height - innerHeight, 1);
    scrollTo({ top: Math.round(scrollY + r.top + travel * i / (N - 1)), behavior: reduce ? 'auto' : 'smooth' });
  }
  if (replay) replay.addEventListener('click', function () { goTo(0); });
  if (next) next.addEventListener('click', function () { goTo(Math.min(step + 1, N - 1)); });
  function draw(now) {
    var r = act.getBoundingClientRect(), travel = Math.max(r.height - innerHeight, 1);
    var p = clamp01(-r.top / travel), dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
    last = now;
    var at = p * (N - 1);
    if (Math.abs(at - step) > 0.55) step = Math.max(0, Math.min(N - 1, Math.round(at)));
    var goal = REST[step], d = goal - t;
    if (reduce || Math.abs(d) < 0.0005) t = goal;
    else { var v = Math.min(Math.max(Math.abs(d) * 3.2, 0.03), 0.5) * dt; t += Math.abs(d) <= v ? d : (d > 0 ? v : -v); }
    if (count && count.textContent !== (step + 1) + ' / ' + N) count.textContent = (step + 1) + ' / ' + N;
    act.classList.toggle('done', step === N - 1);
    act.classList.toggle('first', step === 0);
    act.style.setProperty('--sc-t', t.toFixed(4));
    p = t;
    act.style.setProperty('--sc-p', p.toFixed(4));
    cues.forEach(function (q) {
      var vis;
      if (q.to === null) vis = smooth((p - q.from) / 0.18);
      else {
        var win = Math.max(q.to - q.from, 0.001), inEnd = q.from + win * q.rIn, outStart = q.to - win * q.rOut;
        vis = p < inEnd ? smooth((p - q.from) / Math.max(inEnd - q.from, 0.001)) : p <= outStart ? 1 : smooth(1 - (p - outStart) / Math.max(q.to - outStart, 0.001));
      }
      q.el.style.opacity = vis.toFixed(3);
      q.el.style.transform = reduce ? 'none' : 'translate3d(0,' + ((1 - vis) * 2.4).toFixed(2) + 'vh,0)';
      q.el.style.pointerEvents = vis > 0.5 ? 'auto' : 'none';
    });
    if (!reduce) drift.forEach(function (d) { d.el.style.transform = 'translate3d(0,' + (d.rate * (p - 0.5) * 100).toFixed(2) + 'px,0)'; });
  }
  function frame(now) { draw(now); requestAnimationFrame(frame); }
  layout(); requestAnimationFrame(frame);
  addEventListener('resize', layout);
})();

/* One booking, told twice: the PDF pile on the left, the same moments on one link on the right. */
(function () {
  var R = document.querySelector('.story') && document.querySelector('.story').shadowRoot;
  if (!R || !R.getElementById('split')) return;
  var act = R.getElementById('split'), doc = R.getElementById('doc');
  var pops = act.querySelectorAll('.pop'), plates = act.querySelectorAll('.back .plate');
  var pdf = R.getElementById('pdf'), pdfbar = R.getElementById('pdfbar'), cosheet = R.getElementById('cosheet');
  var ghost = R.querySelector('.ghost'), price = R.getElementById('pprice'), ptotal = R.getElementById('ptotal');
  var pdfFloat = R.querySelector('.pdf-float'), yesFloat = R.querySelector('.yes-float');
  var total = doc.querySelector('.t-new'), told = doc.querySelector('.t-old');
  function pick(list, p) { var t = null; list.forEach(function (x) { if (p >= x[0]) t = x.slice(1); }); return t; }
  function stage(list, p) { var n = 0; list.forEach(function (t, i) { if (p >= t) n = i + 1; }); return n; }

  /* PDF side: highlights only, no cursor */
  var oldHl = [[0.052, '#pdf .pk.full'], [0.107, '#pdf .envbar'], [0.137, '#pdf .pk.second'], [0.172, '#pdf .envbar'], [0.202, '#pdf .pk.second'], [0.232, '#pdf .flag'], [0.262, '#pdf .sigrow'], [0.28, null], [0.317, '#cosheet .pk.add'], [0.35, null]];
  /* YesDoc side: highlight the line, the cursor clicks as the person named */
  var yesHl = [[0.47, '.row.full'], [0.525, '.row.was'], [0.64, '.sign'], [0.71, '.added .row'], [0.78, '.total'], [0.8, null]];
  var yesCur = [[0.492, '.row.full .tick', 'Alex'], [0.522, '.row.was .tick', 'Alex'], [0.578, '.was .nt.in u', 'Half Light Photo'], [0.645, '.sign button', 'Alex'], [0.73, '.added .nt.in u', 'Alex'], [0.762, '.added .nt.in u', 'Half Light Photo'], [0.8, null]];
  var hlOn = {};
  function highlight(key, root, sel) {
    var el = sel && root.querySelector(sel);
    if (hlOn[key] !== el) { if (hlOn[key]) hlOn[key].classList.remove('hl'); if (el) el.classList.add('hl'); hlOn[key] = el; }
  }
  var cst = {};
  function cursor(fl, root, t) {
    var c = fl.querySelector('.cursor');
    var el = t && t[0] && root.querySelector(t[0]);
    if (!el) { c.classList.remove('show'); cst.key = null; return; }
    var f = fl.getBoundingClientRect(), r = el.getBoundingClientRect();
    var z = parseFloat(getComputedStyle(fl).zoom) || 1;
    var x = (r.left + r.width * (el.tagName === 'I' ? 0.6 : 0.7) - f.left) / z, y = (r.top + r.height * 0.7 - f.top) / z;
    var key = t[0] + t[1];
    if (cst.key !== key) {
      var fresh = !c.classList.contains('show');
      if (fresh) c.style.transition = 'none';
      c.style.left = x + 'px'; c.style.top = y + 'px';
      if (fresh) { c.offsetWidth; c.style.transition = ''; }
      c.querySelector('.who').textContent = t[1];
      c.classList.toggle('biz', t[1] !== 'Alex');
      c.classList.add('show'); c.classList.remove('tap');
      clearTimeout(cst.timer); cst.timer = setTimeout(function () { c.classList.add('tap'); }, fresh ? 250 : 950);
      cst.key = key;
    } else if (Math.abs(parseFloat(c.style.left) - x) > 2 || Math.abs(parseFloat(c.style.top) - y) > 2) {
      c.style.left = x + 'px'; c.style.top = y + 'px';   /* layout moved under a parked cursor */
    }
  }

  var lastOld = -1, lastY = -1;
  function frame() {
    var box = act.getBoundingClientRect();
    if (box.bottom < 0 || box.top > innerHeight) { requestAnimationFrame(frame); return; }
    var p = parseFloat(act.style.getPropertyValue('--sc-p')) || 0;
    var c = Math.min(1, Math.max(0, (p - 0.35) / 0.09));
    c = c * c * (3 - 2 * c);
    act.style.setProperty('--c', c.toFixed(4));
    act.classList.toggle('wide', c > 0.55);

    /* PDF stages: 0 draft, 1 sent, 2 voided, 3 revised, 4 signed, 5 addendum on top */
    var o = stage([0.107, 0.172, 0.202, 0.262, 0.317], p);
    if (o !== lastOld) {
      var grew = o > lastOld && lastOld >= 0;
      lastOld = o;
      pdf.className = 'pdf' + (o === 1 ? ' b1' : o === 2 ? ' b1 bv' : o === 3 ? ' b2' : o >= 4 ? ' b3' : '');
      pdfbar.textContent = o < 3 ? 'Booking.pdf' : 'Booking-revised.pdf';
      pdf.querySelector('.envbar').firstChild.textContent = o === 2 ? 'Voided by the sender ' : o >= 4 ? 'Completed. Everyone has signed. ' : 'Please review and sign ';
      price.textContent = o >= 3 ? '$550' : '$600';
      ptotal.textContent = o >= 4 ? '$4,350' : '$__________';
      pdf.querySelectorAll('.pk.full .box, .pk.second .box').forEach(function (b) { b.classList.toggle('x', o >= 4); });
      pdf.querySelector('.stamp').style.display = o === 2 ? '' : 'none';
      ghost.classList.toggle('in', o >= 3);
      cosheet.classList.toggle('in', o >= 5);
      pdf.classList.toggle('under', o >= 5);
      var pile = []; if (o >= 5) pile.push(pdf); if (o >= 3) pile.push(ghost);
      pdf.style.translate = ''; pdf.style.rotate = '';
      ghost.style.translate = '0 0'; ghost.style.rotate = '0deg';
      pile.forEach(function (g, i) { var k = i + 1; g.style.translate = (-k * 26) + 'px ' + (k * 18) + 'px'; g.style.rotate = (-k * 2.4) + 'deg'; });
      if (grew && o === 3) { pdf.classList.remove('drop'); pdf.offsetWidth; pdf.classList.add('drop'); }
      var beat = o <= 1 ? (p < 0.04 ? 0 : 1) : o <= 3 ? 2 : 3;
      plates.forEach(function (pl, i) { pl.classList.toggle('dim', i !== beat); });
    }

    /* YesDoc stages: 1 ask, 2 reply + full day, 3 second photographer, 4 $550 ask, 5 accepted, 6 signed, 7 addition asked, 8 Alex approved, 9 both agreed */
    var y = stage([0.47, 0.5, 0.53, 0.555, 0.6, 0.66, 0.71, 0.745, 0.78], p);
    if (y !== lastY) {
      lastY = y;
      doc.querySelector('.row.full').classList.toggle('on', y >= 2);
      doc.querySelector('.row.was').classList.toggle('on', y >= 3);
      doc.classList.toggle('repriced', y >= 5);
      doc.classList.toggle('signed', y >= 6);
      doc.classList.toggle('changed', y >= 7);
      doc.classList.toggle('agreed', y >= 9);
      told.textContent = y >= 9 ? '$4,350' : '$4,400';
      total.textContent = y >= 9 ? '$4,800' : y >= 5 ? '$4,350' : y >= 3 ? '$4,400' : y >= 2 ? '$3,800' : 'Pick a coverage';
      doc.querySelectorAll('.nt').forEach(function (n) { n.classList.toggle('in', y >= +n.dataset.a && (!n.dataset.b || y < +n.dataset.b)); });
    }

    var oh = pick(oldHl, p); highlight('old', pdfFloat, p < 0.35 && oh ? oh[0] : null);
    var yh = pick(yesHl, p); highlight('yes', doc, p > 0.45 && yh ? yh[0] : null);
    cursor(yesFloat, doc, p > 0.45 ? pick(yesCur, p) : null);
    pops.forEach(function (el) { var on = p >= +el.dataset.a && p < +el.dataset.b; if (on !== el.classList.contains('in')) el.classList.toggle('in', on); });
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
