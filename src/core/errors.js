/** Fehler, den der Nutzer beheben kann. `key` verweist auf einen Text in src/texts.js. */
export class UserError extends Error {
  constructor(key, params = {}) {
    super(key);
    this.key = key;
    this.params = params;
  }
}
