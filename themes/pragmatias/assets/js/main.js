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
    var theme = choice === "auto" ? (dark.matches ? "sombre" : "claire") : choice;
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

// Recherche Pagefind : chargement différé de l'interface à la première ouverture (loupe ou Ctrl+K).
(function () {
  "use strict";

  var modalEl = document.getElementById("prag-search-modal");
  if (!modalEl) return;
  var loaded = null;

  function load() {
    if (loaded) return loaded;
    loaded = new Promise(function (resolve, reject) {
      var css = document.createElement("link");
      css.rel = "stylesheet";
      css.href = modalEl.dataset.pagefindCss;
      document.head.appendChild(css);
      var js = document.createElement("script");
      js.src = modalEl.dataset.pagefindJs;
      js.onload = resolve;
      js.onerror = reject;
      document.head.appendChild(js);
    }).then(function () {
      document.querySelectorAll("[data-search-host], [data-search-page]").forEach(function (el) {
        new window.PagefindUI({ element: el, showSubResults: true, showImages: false, resetStyles: false });
      });
    });
    return loaded;
  }

  modalEl.addEventListener("shown.bs.modal", function () {
    load().then(function () {
      var input = modalEl.querySelector("input");
      if (input) input.focus();
    });
  });

  // Page /recherche/ : l'interface s'affiche directement, ?q=… est repris par Pagefind.
  if (document.querySelector("[data-search-page]")) load();

  document.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      bootstrap.Modal.getOrCreateInstance(modalEl).show();
    }
  });
})();

// Rangées de cartes (domaines / séries) : flèches ‹ › en plus du défilement natif.
(function () {
  "use strict";
  // Flèches affichées seulement si la rangée déborde de la largeur disponible.
  function updateArrows() {
    document.querySelectorAll(".prag-row").forEach(function (row) {
      var arrows = row.closest(".prag-row-section").querySelector(".prag-row-arrows");
      if (arrows) arrows.hidden = row.scrollWidth <= row.clientWidth + 1;
    });
  }
  updateArrows();
  window.addEventListener("resize", updateArrows);
  window.addEventListener("load", updateArrows);
  document.querySelectorAll("[data-row-scroll]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var row = document.getElementById(btn.dataset.rowTarget);
      if (row) row.scrollBy({ left: Number(btn.dataset.rowScroll) * 280, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    });
  });
})();

// Archives : le menu de gauche filtre la liste (ancre #c-domaine ou #s-serie).
(function () {
  "use strict";
  var items = document.querySelectorAll(".arch-post-item");
  var nav = document.querySelector("[data-archive-filter]");
  if (!items.length || !nav) return;
  function apply() {
    var key = decodeURIComponent(location.hash.replace("#", ""));
    items.forEach(function (li) {
      var terms = (li.dataset.terms || "").split(" ");
      li.hidden = !!key && terms.indexOf(key) === -1;
    });
    document.querySelectorAll(".arch-posts-group").forEach(function (g) {
      g.hidden = !g.querySelector(".arch-post-item:not([hidden])");
    });
    nav.querySelectorAll("a[href*='#']").forEach(function (a) {
      var on = key && a.getAttribute("href").split("#")[1] === key;
      a.parentElement.classList.toggle("prag-side-current", !!on);
      if (on) { var d = a.closest("details"); if (d) d.open = true; }
    });
    var reset = nav.querySelector(".prag-side-reset");
    if (reset) reset.style.display = key ? "block" : "none";
  }
  window.addEventListener("hashchange", apply);
  apply();
})();

// Rangées : la carte sélectionnée est amenée dans la zone visible.
document.querySelectorAll(".prag-card-active").forEach(function (c) {
  var row = c.closest(".prag-row");
  if (row) row.scrollLeft = Math.max(0, c.offsetLeft - row.offsetLeft - 16);
});

// Images : un clic ouvre un aperçu en taille réelle par-dessus la page.
(function () {
  "use strict";

  var main = document.querySelector(".blog-post-main");
  if (!main || !window.HTMLDialogElement) return;

  var IMAGE = /\.(png|jpe?g|gif|svg|webp)$/i;
  var dialog = null;
  var full = null;

  // Adresse à afficher ; null si l'image mène vers une page web (le lien garde son comportement)
  function source(img) {
    var link = img.closest("a");
    if (!link) return img.currentSrc || img.src;
    return IMAGE.test(link.pathname) ? link.href : null;
  }

  function create() {
    dialog = document.createElement("dialog");
    dialog.className = "prag-lightbox";

    var close = document.createElement("button");
    close.type = "button";
    close.className = "prag-lightbox-close";
    close.textContent = "×";
    close.title = main.getAttribute("data-label-close");
    close.setAttribute("aria-label", close.title);

    var stage = document.createElement("div");
    stage.className = "prag-lightbox-stage";
    full = document.createElement("img");
    full.className = "prag-lightbox-img";
    stage.appendChild(full);

    dialog.appendChild(close);
    dialog.appendChild(stage);
    document.body.appendChild(dialog);

    dialog.addEventListener("click", function () { dialog.close(); });
    dialog.addEventListener("close", function () {
      document.documentElement.style.overflow = "";
      if (opener && opener.isConnected) opener.focus(); // retour du focus sur l'image (ou son lien)
    });
  }

  // Nom accessible : « Agrandir l'image », suivi du texte alternatif s'il est parlant (pas un nom de fichier du type schema_02)
  var zoomLabel = main.getAttribute("data-label-zoom") || "";
  function zoomName(img) {
    var alt = (img.getAttribute("alt") || "").trim();
    var technical = !alt || (alt.indexOf(" ") < 0 && /[_\d]/.test(alt));
    return technical ? zoomLabel : zoomLabel + " : " + alt;
  }

  var opener = null;
  function open(img) {
    if (!dialog) create();
    opener = img.closest("a") || img;
    full.src = source(img);
    full.alt = img.alt;
    document.documentElement.style.overflow = "hidden";
    dialog.showModal();
    dialog.scrollTo(0, 0);
  }

  main.querySelectorAll("img").forEach(function (img) {
    if (!source(img)) return;
    img.classList.add("prag-zoomable");
    var link = img.closest("a");
    if (link) {
      link.setAttribute("aria-label", zoomName(img));
    } else {
      // Image sans lien : rendue atteignable et activable au clavier
      img.setAttribute("tabindex", "0");
      img.setAttribute("role", "button");
      img.setAttribute("aria-label", zoomName(img));
      img.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(img); }
      });
    }
  });

  // Clic sur l'image, ou Entrée sur son lien (le clic clavier cible alors le lien, pas l'image)
  main.addEventListener("click", function (e) {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    var img = e.target.closest("img.prag-zoomable");
    if (!img) {
      var link = e.target.closest("a");
      img = link && link.querySelector("img.prag-zoomable");
    }
    if (!img) return;
    e.preventDefault();
    open(img);
  });
})();

// Lecture des articles : commande de masquage du menu (classe prag-no-menu posée dans head.html), enrobage des tableaux, légendes d'images ; CSS dans la section lecture de assets/css/pragmatias.css.
(function () {
  "use strict";

  var root = document.documentElement;

  // Commande pour masquer / réafficher le menu de gauche (choix mémorisé, classe posée dans head.html)
  var ICON = {
    menu: '<svg class="prag-panel-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><rect x="3" y="4" width="7" height="16" rx="2" fill="currentColor"/></svg>'
  };
  var CHEVRON = '<svg class="prag-panel-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M15.4 7.4 14 6l-6 6 6 6 1.4-1.4-4.6-4.6z" fill="currentColor"/></svg>';

  function panelButton(kind) {
    var key = "prag-hide-" + kind;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "prag-panel-btn prag-panel-" + kind;
    btn.innerHTML = ICON[kind] + CHEVRON;
    function sync() {
      var hidden = root.classList.contains("prag-no-" + kind);
      var title = document.querySelector(".blog-post-main").getAttribute("data-label-" + kind + (hidden ? "-show" : "-hide")) || "";
      btn.title = title;
      btn.setAttribute("aria-label", title);
      btn.setAttribute("aria-expanded", hidden ? "false" : "true");
    }
    btn.addEventListener("click", function () {
      var hidden = root.classList.toggle("prag-no-" + kind);
      try { localStorage.setItem(key, hidden ? "1" : "0"); } catch (err) { /* navigation privée */ }
      sync();
    });
    sync();
    document.body.appendChild(btn);
  }

  var main = document.querySelector(".blog-post-main");
  if (!main) return;

  if (document.querySelector(".prag-sidebar") && document.querySelector(".prag-article")) panelButton("menu");

  // Tableaux : conteneur qui porte le défilement horizontal sur petit écran
  main.querySelectorAll("table").forEach(function (t) {
    if (t.parentElement.classList.contains("prag-table")) return;
    var wrap = document.createElement("div");
    wrap.className = "prag-table";
    t.parentNode.insertBefore(wrap, t);
    wrap.appendChild(t);
  });

  // Zones qui défilent (tableaux, blocs de code) : atteignables au clavier seulement si elles débordent
  function scrollable() {
    [[".prag-table, .prag-table > table", "table"], [".prag-code .highlight pre", "code"]].forEach(function (k) {
      var name = main.getAttribute("data-label-" + k[1]) || "";
      main.querySelectorAll(k[0]).forEach(function (box) {
        var over = box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1;
        if (over) {
          box.setAttribute("tabindex", "0");
          box.classList.add("prag-scrollable");
          box.setAttribute("role", "region");
          box.setAttribute("aria-label", name);
        } else if (box.getAttribute("role") === "region") {
          box.removeAttribute("tabindex");
          box.classList.remove("prag-scrollable");
          box.removeAttribute("role");
          box.removeAttribute("aria-label");
        }
      });
    });
  }
  scrollable();
  window.addEventListener("load", scrollable);
  window.addEventListener("resize", scrollable);
  // « Tout afficher » et « retour à la ligne » changent le débordement des blocs de code
  main.addEventListener("click", function (e) {
    if (e.target.closest(".prag-code-btn")) setTimeout(scrollable, 0);
  });

  // Images seules dans un paragraphe : légende tirée du titre markdown (data-caption, render-image.html), affichée sous l'image.
  // L'alt (description pour lecteurs d'écran) n'est plus affiché : sans titre, pas de légende.
  main.querySelectorAll("p > a > img, p > img").forEach(function (img) {
    var text = (img.getAttribute("data-caption") || "").trim();
    var p = img.closest("p");
    if (!text || !p || p.querySelector(".prag-figcaption") || p.textContent.trim() !== "") return;
    p.classList.add("prag-figure");
    var cap = document.createElement("span");
    cap.className = "prag-figcaption";
    cap.textContent = text;
    p.appendChild(cap);
  });
})();
