import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { once } from 'node:events';

test('launcher starts the app and serves the page on an available port',{timeout:15000},async()=>{
  const dir=mkdtempSync(join(tmpdir(),'krikbuzz-start-'));
  const child=spawn(process.execPath,['launch.js'],{cwd:resolve('.'),env:{...process.env,PORT:'0',DATA_DIR:dir,NO_BROWSER:'1',SIMULATOR_INTERVAL_MS:'100'},stdio:['ignore','pipe','pipe']});
  try {
    const url=await new Promise((accept,reject)=>{
      let output='';
      child.stdout.on('data',chunk=>{output+=chunk;const m=/Ready at (http:\/\/127\.0\.0\.1:\d+)/.exec(output);if(m)accept(m[1]);});
      child.once('exit',code=>reject(Error('Launcher exited '+code)));
    });
    const page=await fetch(url);assert.equal(page.status,200);assert.match(await page.text(),/Krikbuzz/);
    for(const path of ['/app.js','/style.css','/manifest.webmanifest','/sw.js']) assert.equal((await fetch(url+path)).status,200);
    assert.deepEqual(await (await fetch(url+'/api/health')).json(),{status:'ok'});
    await new Promise(r=>setTimeout(r,300));
    const matches=await (await fetch(url+'/api/matches')).json();assert.ok(matches.matches[0].seq>0);
  } finally {
    child.kill();if(child.exitCode===null)await once(child,'exit');
    assert.equal(dirname(resolve(dir)),resolve(tmpdir()));
    assert.ok(dir.split(/[\\/]/).at(-1).startsWith('krikbuzz-start-'));
    rmSync(dir,{recursive:true,force:true});
  }
});
