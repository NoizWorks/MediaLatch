const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const verify=path.join(root,'tools','verify.mjs');
const only='test_toolbar_badge.js'; // never this file: the child run must not recurse
const defaultFiles=['test_toolbar_badge.log',`summary-${only}.json`].map(f=>path.join(root,'local-notes','checks',f));
const snapshot=()=>defaultFiles.map(f=>fs.existsSync(f)?fs.readFileSync(f):null);
const run=(...args)=>spawnSync(process.execPath,[verify,`--only=${only}`,...args],{cwd:root,encoding:'utf8',timeout:60000});

const before=snapshot();
const tmpParent=fs.realpathSync(os.tmpdir());
const logDir=fs.mkdtempSync(path.join(tmpParent,'medialatch-verify-cli-'));
try{
  const ok=run(`--log-dir=${logDir}`);
  assert.equal(ok.status,0,ok.stdout+ok.stderr);
  const summary=JSON.parse(fs.readFileSync(path.join(logDir,`summary-${only}.json`),'utf8'));
  assert.equal(summary.selected_test,only);
  assert.deepEqual(summary.results.map(r=>[r.name,r.passed]),[['test_toolbar_badge',true]]);
  assert.ok(fs.statSync(path.join(logDir,'test_toolbar_badge.log')).isFile());
  assert.deepEqual(fs.readdirSync(logDir).sort(),[`summary-${only}.json`,'test_toolbar_badge.log']);
  assert.deepEqual(snapshot(),before,'a custom --log-dir must leave the default evidence untouched');

  const empty=run('--log-dir=');
  assert.equal(empty.status,2,empty.stdout+empty.stderr);
  assert.match(empty.stderr,/--log-dir/);
  assert.deepEqual(snapshot(),before,'an empty --log-dir must not fall back to the default directory');

  fs.mkdirSync(path.join(root,'local-notes','checks'),{recursive:true});
  const relativeParent=fs.realpathSync(path.join(root,'local-notes','checks'));
  const relativeDir=fs.mkdtempSync(path.join(relativeParent,'medialatch-verify-relative-'));
  try{
    const relative=spawnSync(process.execPath,[verify,`--only=${only}`,`--log-dir=${path.relative(root,relativeDir)}`],{cwd:tmpParent,encoding:'utf8',timeout:60000});
    assert.equal(relative.status,0,relative.stdout+relative.stderr);
    assert.equal(JSON.parse(fs.readFileSync(path.join(relativeDir,`summary-${only}.json`),'utf8')).selected_test,only);
    assert.deepEqual(snapshot(),before,'relative log paths resolve from the repo root without touching shared evidence');
  }finally{
    const resolved=path.resolve(relativeDir);
    if(path.dirname(resolved)===relativeParent&&path.basename(resolved).startsWith('medialatch-verify-relative-'))fs.rmSync(resolved,{recursive:true,force:true});
  }
  console.log('PASS verify CLI --log-dir');
}finally{
  const resolved=path.resolve(logDir);
  if(path.dirname(resolved)===tmpParent&&path.basename(resolved).startsWith('medialatch-verify-cli-'))fs.rmSync(resolved,{recursive:true,force:true});
}
