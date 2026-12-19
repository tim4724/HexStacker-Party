import * as lobby from './lobby.mjs';
import * as match from './match.mjs';
import * as pause from './pause.mjs';
import * as presence from './presence.mjs';
import * as link from './link.mjs';
import * as lanes from './lanes.mjs';
import * as stall from './stall.mjs';
import * as airconsole from './airconsole.mjs';

// Fixture name -> { run, platform, seed, stored, endsHere }.
export const SCENARIOS = Object.assign({}, ...[lobby, match, pause, presence, link, lanes, stall, airconsole].map((m) => m.scenarios));
