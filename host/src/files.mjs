// Files with what people saved, which another program (a backup, a virus scanner) may have open at any moment.

import fs from 'node:fs';
import path from 'node:path';

/// Another program has the file open.
export const IN_USE = ['EBUSY', 'EPERM', 'EACCES'];

/// Does this, and again for a moment while another program has the file open.
export const patiently = (tries, f) => {
  for (let n = 1; ; n++) {
    try { return f(); } catch (e) {
      if (n >= tries || !IN_USE.includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
};

/// Gives what is in the file, if there is one, to take(). Returns whether the file is held: it could be neither read nor
/// set aside, so nothing may be written over it. what: which settings count then. again: it was held before.
export function readSaved(file, take, { log, what, tries, again = false }) {
  try {
    if (fs.existsSync(file)) take(JSON.parse(patiently(tries, () => fs.readFileSync(file, 'utf8'))));
    if (again) log.info(`${file} can be read again`);
    return false;
  } catch (e) {
    // A damaged one is kept under another name: the next save would write over it. (One that is only in use stays where it is.)
    const aside = file.replace(/\.json$/, `.unreadable-${Date.now()}.json`);
    let held = IN_USE.includes(e.code);
    if (!held) try { fs.renameSync(file, aside); } catch { held = true; }
    if (!again || !held) log.warn(`cannot read ${file} (${e.message}); ${what} are used, and ${held ? 'nothing is saved until it can be read' : `it is kept as ${path.basename(aside)}`}`);
    return held;
  }
}

/// Writes the whole file, or leaves it as it was and throws. flush: waits for the disk too (a power cut).
export function replaceFile(file, text, { tries = 5, flush = true } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  try {
    patiently(tries, () => { fs.writeFileSync(tmp, text, { flush }); fs.renameSync(tmp, file); });
  } catch (e) {
    throw IN_USE.includes(e.code) ? new Error(`${path.basename(file)} cannot be written, probably because another program is using it: close it and try again`, { cause: e }) : e;
  }
}

/// A small file with the settings of one part of the host, or with what it learned. While it is in use, the part goes on
/// with what it has, and the file is read or written as soon as that ends.
export class SavedFile {
  /// take: gets what is in the file. give: the text to write. again: take() was called a second time, tell the others.
  constructor(file, { log, take, give, again = () => {} }) {
    Object.assign(this, { file, log, take, give, again });
    this.changes = []; // made while the file is held
    this.due = false; // there is something to write
    this.wait = 500;
    this.held = !!file && this.read(3);
    if (this.held) this.later();
  }

  read(tries) { return readSaved(this.file, this.take, { log: this.log, what: 'the usual settings', tries, again: this.held }); }

  /// A change people make. While the file is held it is made again on what is in the file.
  change(f) {
    f();
    if (this.held) this.changes.push(f);
    this.save();
  }

  save() {
    if (!this.file) return;
    if (this.held) return void (this.due = true);
    try {
      replaceFile(this.file, this.give(), { tries: 1, flush: false }); // (also during a flight: it never waits)
      this.due = false;
    } catch (e) {
      if (!this.due) this.log.warn(`cannot save ${this.file}: ${e.message}`);
      this.due = IN_USE.includes(e.cause?.code);
      if (this.due) this.later();
    }
  }

  /// Tries again, after a longer time each time.
  later() {
    if (this.timer) return;
    this.wait = Math.min(this.wait * 2, 30_000);
    this.timer = setTimeout(() => {
      this.timer = null;
      const was = this.held;
      if (was) this.held = this.read(1);
      if (this.held) return this.later();
      for (const f of this.changes.splice(0)) f();
      if (this.due) this.save();
      if (!this.due) this.wait = 500;
      if (was) this.again();
    }, this.wait);
    this.timer.unref?.();
  }
}
