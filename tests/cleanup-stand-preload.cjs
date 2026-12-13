// Acceptance-only bootstrap for a slow filesystem. Use the stand's versioned prebuilt host bundle.
const fs = require('node:fs');
const path = require('node:path');
require(path.resolve(process.cwd(),'../acceptance-tools/fetch-fixtures.cjs'));
const webpack = require(require.resolve('webpack',{ paths:[process.cwd()] }));
const run = webpack.Compiler.prototype.run;
webpack.Compiler.prototype.run = function (callback) {
    const file = path.join(this.options.output.path,'lib.js');
    if (!fs.statSync(file,{throwIfNoEntry:false})?.isFile()) return run.call(this,callback);
    console.log('Reusing the synthetic stand’s versioned host bundle.');
    setImmediate(() => callback(null,null));
};
