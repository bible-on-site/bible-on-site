/**
 * Hash-targeted pesukim are meaningful before hydration. This bootstrap runs
 * from a parser-inserted inline script at the end of the flat perek article,
 * applying the same semantic state ScrollToPasuk owns after hydration.
 * Keep it dependency-free and ES5-compatible: unlike bundled code, inline
 * bootstrap scripts are not transpiled.
 */
export const PASUK_TARGET_BOOTSTRAP_JS = `(function(){var article=document.currentScript&&document.currentScript.parentElement;if(!article)return;var match=/^#pasuk-([1-9]\\d*)$/.exec(window.location.hash);if(!match)return;var verse=document.getElementById("pasuk-"+match[1]);if(!verse||verse.parentElement!==article)return;verse.setAttribute("data-pasuk-highlight","");verse.setAttribute("aria-current","location");verse.scrollIntoView({behavior:"instant",block:"start"})})();`;
