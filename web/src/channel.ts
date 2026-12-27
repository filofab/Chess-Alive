// Two versions of the app live on the same site: the stable one, and the beta (in ./beta/) with what is being worked
// on. Browsers share storage between them, so each one uses names of its own.
export const BETA = __CHANNEL__ === "beta";

/** Start of the names of everything this version stores: "chess-alive:games", "chess-alive-app-…" */
export const STORE = BETA ? "chess-alive-beta" : "chess-alive";
