// Vdex Buyers: the window's saves, one at a time and in order. A change asks for a save; changes close together share one
// write. A write that fails (the folder gone or offline, a full disk, Windows refusing the file) is reported, so the window
// can say plainly that the change was not saved, and never stops the saves after it. Every change waiting on a save is
// told how it went (true or false), even one overtaken by a later change or by a lock or close (`flush`).
//
// `write({ force })` does the writing and throws when it fails; `force` asks for a dated copy of the book first (before
// a big change). `report(error)` is told of each failure, and of the next success (with null).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Saver = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  function create({ write, report = () => {}, delay = 300 }) {
    let chain = Promise.resolve(true), timer = null, waiting = [], force = false, failed = null;
    function run() {
      timer = null;
      const told = waiting, opts = { force };
      waiting = []; force = false;
      chain = chain.then(() => write(opts)).then(() => { if (failed) { failed = null; report(null); } return true; }, e => { failed = e || new Error('unknown error'); report(failed); return false; })
        .then(done => { for (const res of told) res(done); return done; });
      return chain;
    }
    return {
      save(opts = {}) {
        if (opts.force) force = true;
        clearTimeout(timer);
        const p = new Promise(res => waiting.push(res));
        timer = setTimeout(run, delay);
        return p;
      },
      // Writes what is waiting now (a lock or a close); true when everything is saved.
      flush() { if (timer) { clearTimeout(timer); return run(); } return chain.then(() => !failed); },
      get failed() { return failed; },
    };
  }
  return { create };
});
