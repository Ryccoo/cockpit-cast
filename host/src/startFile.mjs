// The start file for a PC that shows its screens in the web browser: public/start-screens.cmd with the addresses of this
// host in it. People get it from the screen list of /view ("Start with this PC").
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'start-screens.cmd');

/// [address]: http://<name or address>:<port> by which the other PC reached this host. The name of this PC goes in too, for
/// when the router gives it another address one day. Only plain names and addresses: this is text of a script.
export function startFile(address, name = os.hostname()) {
  const port = new URL(address).port || '80';
  const all = [...new Set([address, `http://${name}.local:${port}`].map((a) => a.toLowerCase()))].filter((a) => /^http:\/\/[a-z0-9._-]+:\d+$/.test(a));
  if (!all.length) throw new Error(`no address for the start file in ${address}`);
  return fs.readFileSync(FILE, 'utf8').replace('@ADDRESSES@', all.join(' ')).replace(/\r?\n/g, '\r\n'); // (cmd.exe wants CRLF)
}
