/**
 * Parser-executed bootstrap for `/929` book deep links, rendered as an
 * inline script in the perek layout so it runs while the document is still
 * parsing — before first paint, before any chunk loads, before hydration.
 *
 * A book deep link never shows the flat chapter: the overlay covers it from
 * the moment it opens, and opening it is what the URL already asked for.
 * Laying out and painting that whole chapter first — pesukim, commentaries,
 * carousels — is the dominant main-thread work before activation, and it is
 * thrown away unread. On a loaded host that waste starved the activation
 * itself past its deadlines (#3972). Hiding it here keeps it out of the
 * rendering pipeline from the very first style resolution.
 *
 * The gates mirror `warmSeferBookResources` and the composite's preference
 * effect: tablet+ width, `?book` in the URL or a stored book preference
 * without a pasuk citation. `SeferComposite`'s effect owns the attribute
 * from the first effect flush and clears it whenever the book is not open,
 * so a misfired gate self-corrects after hydration.
 */
export const BOOK_VIEW_BOOTSTRAP_JS = `(function(){try{if(window.innerWidth<768)return;var book=new URLSearchParams(window.location.search).has("book");if(!book){if(/^#pasuk-[1-9]\\d*(?:-[1-9]\\d*)?$/.test(window.location.hash))return;book=localStorage.getItem("perekViewMode")==="book"}if(book)document.documentElement.dataset.bookView=""}catch(e){}})();`;
