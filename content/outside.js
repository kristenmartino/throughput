// Links into the other study apps. Link, never copy (the topic homes in claude/study-apps-index.md).
// Same shape as Corner Office's content/outside.js. Each address is checked in that app's repo before it is added
// here (Read, with the date and commit). build.js refuses a lesson link whose key is not here.
'use strict';
const BR = 'https://claude.ai/artifact/QbeJDU4G7k8QAM4pEM5DJw';        // Blast Radius
module.exports = {
  // Blast Radius board module (content/board.js; ids Read at origin/main 4c71d3e, Dec 1; published-ids.json lists
  // bd-1..bd-6; its router accepts #lesson-<id>).
  'br-bd-1': ['Blast Radius: Oversight and management: what the board needs from you (bd-1)', BR + '#lesson-bd-1'],
  'br-bd-3': ['Blast Radius: The quarterly board update (bd-3)', BR + '#lesson-bd-3'],
  'br-bd-4': ['Blast Radius: Briefing the board on an outage or incident (bd-4)', BR + '#lesson-bd-4'],
  'br-bd-6': ['Blast Radius: Hard board questions (bd-6)', BR + '#lesson-bd-6']
};
