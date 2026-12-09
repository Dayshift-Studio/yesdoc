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
  /* The opening is a hero with the agreement beside it. Six steps play one
     moment each on the agreement: pressing a step (or Play / Next) glides the
     story (t) from where that step starts to where it rests, at a pace you
     can follow. Nothing moves until the visitor asks, and scrolling the page
     never drives it. Reduced motion jumps straight to the result. */
  var BEATS = [
    { from: 0.455, to: 0.515, say: 'Alex asks a question on the line it\u2019s about. Half Light answers right there.', pdf: 'With a PDF: an email thread, separate from the document.' },
    { from: 0.515, to: 0.5425, say: 'Alex picks the coverage and extras. The total updates as they go.', pdf: 'With a PDF: \u201cTotal due: $______\u201d.' },
    { from: 0.5425, to: 0.63, say: 'Jordan asks for $550. Half Light accepts it beside the old price.', pdf: 'With a PDF: void it, fix it, send it again.' },
    { from: 0.63, to: 0.685, say: 'Alex signs right on the page. You both keep a sealed PDF.', pdf: 'With a PDF: a signing request, then a reminder.' },
    { from: 0.685, to: 0.79, say: 'Later, an engagement session is added to the same agreement. Both approve it; the first signature stands.', pdf: 'With a PDF: an addendum to sign separately.' },
    { from: 0.79, to: 0.9, say: 'Send it from any AI or agent you use. Your client\u2019s AI can read it and note what matters. A person signs.', pdf: '' }
  ];
  var RATE = 0.026, beat = -1, t = BEATS[0].from, goal = t, last = 0;
  var yesFloatEl = R.querySelector('.yes-float'), pills = act.querySelectorAll('.beats button'), say = R.getElementById('say'), pdfway = R.getElementById('pdfway'), nextb = R.getElementById('nextbeat');
  function layout() {}
  function play(i) {
    if (i >= BEATS.length) i = 0;
    var B = BEATS[i];
    if (!(i === beat + 1 && Math.abs(t - B.from) < 0.001)) t = B.from;
    beat = i; goal = B.to;
    say.textContent = B.say; pdfway.textContent = B.pdf;
    pills.forEach(function (p, k) { p.classList.toggle('on', k === i); p.classList.toggle('seen', k < i); });
    nextb.innerHTML = i === BEATS.length - 1 ? 'Watch again <span aria-hidden="true">&#8635;</span>' : 'Next <span aria-hidden="true">&rarr;</span>';
    act.classList.add('started');
    if (matchMedia('(max-width: 760px)').matches) {
      var top = yesFloatEl.getBoundingClientRect().top;
      if (top < 40 || top > innerHeight * 0.3) scrollTo({ top: Math.round(scrollY + top - 64), behavior: reduce ? 'auto' : 'smooth' });
    }
  }
  pills.forEach(function (p) { p.addEventListener('click', function () { play(+p.getAttribute('data-beat')); }); });
  nextb.addEventListener('click', function () { play(beat + 1); });
  function draw(now) {
    var dt = last ? Math.min((now - last) / 1000, 0.1) : 0;
    last = now;
    var d = goal - t;
    if (reduce || Math.abs(d) < 0.0005) t = goal;
    else t += Math.sign(d) * Math.min(Math.abs(d), RATE * dt);
    act.classList.toggle('ai-on', t > 0.815);
    act.classList.toggle('ai-says', t > 0.85);
    act.style.setProperty('--sc-t', t.toFixed(4));
    var p = t;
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
  requestAnimationFrame(frame);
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
  var yesHl = [[0.47, '.row.full'], [0.525, '.row.was'], [0.64, '.sign'], [0.71, '.added .row'], [0.78, '.total'], [0.8, null], [0.815, '.terms']];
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
