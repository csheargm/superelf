// The saved file of one assistant connection, on a throwaway root.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {rmTemp} from './helpers-tmp.mjs';
import {grantStore,storedGrants} from '../lib/assistant-store.mjs';

test('a connection whose file cannot be removed is not restored by the next start',t=>{
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'grant-store-')));
  t.after(()=>rmTemp(root));
  const user={id:'member',role:'member',status:'active',token:'synthetic-token',passHash:'synthetic-hash',workspace:path.join(root,'workspace')};
  const cfg={userById:new Map([[user.id,user]])};
  const g={id:randomUUID(),assistant:'Claude',write:false,capture:false,sharedNotes:false,journal:true,items:[],refs:[]};
  const store=grantStore(root,cfg,user,g);
  store.persist({expiresAt:Date.now()+60000});
  assert.equal(storedGrants(root,cfg.userById).length,1,'the control: a saved connection is restored');
  // The folder refuses removals (as a read-only folder does). The account is active again at the next start.
  const rm=t.mock.method(fs,'rmSync',()=>{ throw Object.assign(new Error('EPERM'),{code:'EPERM'}); });
  assert.throws(()=>store.persist(null),{code:'EPERM'},'the caller still hears of the failure and retries');
  rm.mock.restore();
  assert.deepEqual(storedGrants(root,cfg.userById),[]);
  store.persist(null);
  assert.deepEqual(fs.readdirSync(path.join(root,'assistant-sessions')),[]);
});
