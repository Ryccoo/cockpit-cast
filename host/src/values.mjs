// What a component's parts show or follow: values from the sim and small formulas of them (public/values.js has the
// rules; the component editor uses the same code).

import '../public/values.js';
import { SIMVARS } from './simvars.mjs';

const KNOWN = new Set(SIMVARS.map((v) => v.key));
export const { parseRef } = globalThis.CockpitValues;
export const compile = (text) => globalThis.CockpitValues.compile(text, KNOWN);
