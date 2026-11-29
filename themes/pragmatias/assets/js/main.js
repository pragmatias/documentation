// Bouton « retour en haut » (navigation mobile) : visible après 900 px de défilement.
// La règle CSS .prag-sticky-bot le masque de toute façon sur les écrans >= 768 px.
(function () {
  "use strict";

  var btn = document.getElementById("showTopBtn");
  if (!btn) return;

  var ticking = false;

  function update() {
    var show = window.scrollY > 900;
    btn.classList.toggle("prag-sticky-bot", show);
    btn.classList.toggle("prag-sticky-hide", !show);
    ticking = false;
  }

  window.addEventListener("scroll", function () {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(update);
    }
  }, { passive: true });

  update();
})();

// Sommaire : met en évidence la section en cours de lecture.
(function () {
  "use strict";

  var main = document.querySelector(".blog-post-main");
  var tocLinks = document.querySelectorAll(".prag-toc a[href^='#']");
  if (!main || !tocLinks.length) return;

  var links = {};
  tocLinks.forEach(function (a) {
    links[decodeURIComponent(a.getAttribute("href").slice(1))] = a;
  });
  var heads = Array.prototype.filter.call(main.querySelectorAll("h2[id], h3[id], h4[id]"), function (h) {
    return links[h.id];
  });
  if (!heads.length) return;

  var current = null;
  var ticking = false;

  function update() {
    var found = null;
    for (var i = 0; i < heads.length; i++) {
      if (heads[i].getBoundingClientRect().top < 120) found = heads[i];
      else break;
    }
    var link = found ? links[found.id] : null;
    if (link !== current) {
      if (current) current.classList.remove("prag-toc-active");
      if (link) link.classList.add("prag-toc-active");
      current = link;
    }
    ticking = false;
  }

  window.addEventListener("scroll", function () {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(update);
    }
  }, { passive: true });

  update();
})();

// Barre de progression de lecture : avance avec le défilement du texte de l'article.
(function () {
  "use strict";

  var bar = document.getElementById("prag-progress");
  var main = document.querySelector(".blog-post-main");
  if (!bar || !main) return;

  var ticking = false;

  function update() {
    var r = main.getBoundingClientRect();
    var total = r.height - window.innerHeight;
    var pct = total > 0 ? Math.min(100, Math.max(0, -r.top / total * 100)) : 100;
    bar.style.width = pct + "%";
    ticking = false;
  }

  function request() {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(update);
    }
  }

  window.addEventListener("scroll", request, { passive: true });
  window.addEventListener("resize", request);
  update();
})();

// Sélecteur de thème : mémorise le choix du lecteur ; « auto » suit la préférence du système.
(function () {
  "use strict";

  var KEY = "prag-theme";
  var root = document.documentElement;
  var dark = window.matchMedia("(prefers-color-scheme: dark)");

  function stored() {
    var v;
    try { v = localStorage.getItem(KEY); } catch (e) { /* navigation privée */ }
    // Thème inconnu (par exemple supprimé depuis) : retour au mode automatique
    return v && document.querySelector('[data-theme-value="' + v + '"]') ? v : "auto";
  }

  function apply(choice) {
    var theme = choice === "auto" ? (dark.matches ? "sombre" : "creme") : choice;
    root.setAttribute("data-theme", theme);
    document.querySelectorAll("[data-theme-value]").forEach(function (b) {
      var on = b.getAttribute("data-theme-value") === choice;
      b.classList.toggle("prag-theme-current", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-theme-value]");
    if (!b) return;
    var choice = b.getAttribute("data-theme-value");
    try { localStorage.setItem(KEY, choice); } catch (err) { /* navigation privée */ }
    apply(choice);
  });

  dark.addEventListener("change", function () {
    if (stored() === "auto") apply("auto");
  });

  apply(stored());
})();

// En-tête fixe : sur mobile, il se masque quand on descend et réapparaît dès qu'on remonte.
(function () {
  "use strict";

  var header = document.querySelector(".prag-header");
  if (!header) return;

  var mobile = window.matchMedia("(max-width: 767.98px)");
  var last = window.scrollY;
  var ticking = false;

  function update() {
    var y = window.scrollY;
    var open = header.querySelector(".navbar-collapse.show, .navbar-collapse.collapsing, .dropdown-menu.show");
    if (!mobile.matches || open || y <= header.offsetHeight) {
      header.classList.remove("prag-header-hidden");
    } else if (y > last + 5) {
      header.classList.add("prag-header-hidden");
    } else if (y < last - 5) {
      header.classList.remove("prag-header-hidden");
    }
    if (Math.abs(y - last) > 5) last = y;
    ticking = false;
  }

  window.addEventListener("scroll", function () {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(update);
    }
  }, { passive: true });
  mobile.addEventListener("change", update);
})();

// Blocs de code : copier, retour à la ligne (lignes larges), tout afficher / réduire (blocs longs).
(function () {
  "use strict";

  var blocks = document.querySelectorAll(".prag-code");
  if (!blocks.length) return;

  // Texte du bloc sans les numéros de ligne (classe .ln de Chroma, ou style non sélectionnable)
  function codeText(code) {
    var lines = code.children;
    if (!lines.length) return code.textContent;
    var out = "";
    for (var i = 0; i < lines.length; i++) {
      var parts = lines[i].children;
      if (!parts.length) { out += lines[i].textContent; continue; }
      for (var j = 0; j < parts.length; j++) {
        var p = parts[j];
        if (p.classList.contains("ln") || p.style.userSelect === "none" || p.style.webkitUserSelect === "none") continue;
        out += p.textContent;
      }
    }
    return out.replace(/\n$/, "");
  }

  function copy(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { /* ignoré */ }
      document.body.removeChild(ta);
      if (ok) resolve(); else reject(new Error("copy"));
    });
  }

  function label(btn, text) {
    btn.querySelector(".prag-code-label").textContent = text;
  }

  // Affiche « retour à la ligne » et « tout afficher » seulement quand c'est utile
  function refresh(block) {
    var pre = block.querySelector("pre");
    var code = block.querySelector("pre code");
    if (!pre || !code) return;
    var wrap = block.querySelector('[data-code-action="wrap"]');
    var expand = block.querySelector('[data-code-action="expand"]');
    var wrapped = block.classList.contains("prag-code-wrapped");
    var open = block.classList.contains("prag-code-open");
    wrap.classList.toggle("prag-code-btn-on", wrapped || pre.scrollWidth > pre.clientWidth + 2);
    if (!open) {
      var tooLong = pre.scrollHeight > pre.clientHeight + 2;
      expand.classList.toggle("prag-code-btn-on", tooLong);
      if (tooLong) {
        var n = code.children.length || code.textContent.split("\n").length;
        label(expand, expand.getAttribute("data-label-expand").replace("{n}", n));
        expand.title = expand.querySelector(".prag-code-label").textContent;
      }
    }
  }

  blocks.forEach(function (block) {
    var copyBtn = block.querySelector('[data-code-action="copy"]');
    if (copyBtn) copyBtn.classList.add("prag-code-btn-on");
    refresh(block);
  });

  document.addEventListener("click", function (e) {
    var btn = e.target.closest(".prag-code-btn");
    if (!btn) return;
    var block = btn.closest(".prag-code");
    var action = btn.getAttribute("data-code-action");

    if (action === "copy") {
      copy(codeText(block.querySelector("pre code"))).then(function () {
        btn.classList.add("prag-code-copied");
        label(btn, btn.getAttribute("data-label-copied"));
      }, function () {
        label(btn, btn.getAttribute("data-label-error"));
      }).then(function () {
        clearTimeout(btn._pragTimer);
        btn._pragTimer = setTimeout(function () {
          btn.classList.remove("prag-code-copied");
          label(btn, btn.getAttribute("data-label-copy"));
        }, 2000);
      });
    } else if (action === "wrap") {
      var on = block.classList.toggle("prag-code-wrapped");
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      refresh(block);
    } else if (action === "expand") {
      var open = block.classList.toggle("prag-code-open");
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        label(btn, btn.getAttribute("data-label-collapse"));
        btn.title = btn.getAttribute("data-label-collapse");
      } else {
        refresh(block);
        // En repliant un long bloc, ramener son début à l'écran
        if (block.getBoundingClientRect().top < 0) block.scrollIntoView({ block: "start" });
      }
    }
  });

  var resizeTimer;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { blocks.forEach(refresh); }, 150);
  });
})();
