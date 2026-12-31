/**
 * Hash-targeted pesukim are meaningful before hydration. This bootstrap runs
 * from a parser-inserted inline script at the end of the flat perek article,
 * applying the same semantic state ScrollToPasuk owns after hydration.
 * Keep it dependency-free and ES5-compatible: unlike bundled code, inline
 * bootstrap scripts are not transpiled.
 */
export const PASUK_TARGET_BOOTSTRAP_JS = `(function(){var article=document.currentScript&&document.currentScript.parentElement;if(!article)return;function target(){var match=/^#pasuk-([1-9]\\d*)$/.exec(window.location.hash);if(!match)return null;var verse=document.getElementById("pasuk-"+match[1]);if(!verse||verse.parentElement!==article)return null;return verse}function deliver(){var current=target();if(current)current.scrollIntoView({behavior:"instant",block:"start"})}var verse=target();if(!verse)return;verse.setAttribute("data-pasuk-highlight","");verse.setAttribute("aria-current","location");deliver();if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",deliver,{once:true});window.addEventListener("load",deliver,{once:true});if(document.fonts&&document.fonts.ready)document.fonts.ready.then(deliver);if(typeof ResizeObserver!=="undefined"&&article.getClientRects().length===0){var observer=new ResizeObserver(function(){if(article.getClientRects().length===0)return;deliver();observer.disconnect()});observer.observe(article)}})();`;
