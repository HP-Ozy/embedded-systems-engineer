// Collaudo completo:  node validation/run.js [filtro]
'use strict';
const fs = require('fs'), path = require('path');
const h = require('./harness');
const filter = process.argv[2];
for (const f of fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js')).sort()) require(path.join(__dirname, f));
h.run(filter).then(({ ok, ko }) => {
  console.log(`\n${ok} prove superate, ${ko} fallite`);
  process.exit(ko ? 1 : 0);
});
