// PostCSS n'est utilisé qu'en production (voir themes/pragmatias/layouts/partials/head.html).
// PurgeCSS garde uniquement les sélecteurs présents dans hugo_stats.json (généré par Hugo).
const purgecss = require("@fullhuman/postcss-purgecss").default ?? require("@fullhuman/postcss-purgecss");

module.exports = {
  plugins: [
    purgecss({
      content: ["./hugo_stats.json"],
      defaultExtractor: (content) => {
        const els = JSON.parse(content).htmlElements;
        return [...(els.tags || []), ...(els.classes || []), ...(els.ids || [])];
      },
      safelist: {
        // Classes ajoutées dynamiquement par le JavaScript (Bootstrap collapse/dropdown, thème, sommaire, blocs de code…)
        standard: [/^prag-/, "show", "collapsing", "collapsed", "active", "disabled"],
        // Sélecteurs d'attributs posés par le JavaScript (absents de hugo_stats.json) :
        // data-theme (thèmes), data-bs-popper / data-popper-placement (position des menus déroulants),
        // data-lang (blocs de code),
        // [hidden] (flèches des rangées de cartes et filtre des archives, voir main.js)
        greedy: [/data-theme/, /data-lang/, /data-bs-theme/, /data-bs-popper/, /data-popper-placement/, /aria-pressed/, /hidden/],
        // Coloration syntaxique : les classes posées par Chroma (.ln, .line, .k, .s…) n'apparaissent pas
        // dans hugo_stats.json ; on garde tout sélecteur contenant .chroma et ses descendants
        deep: [/^chroma$/],
      },
    }),
  ],
};
