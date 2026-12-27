import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildIdentity,requireNewRelease,verifyApkMetadata,verifyTesterAllowlist} from './android-distribution.mjs';
const sha='a'.repeat(40),cert='b'.repeat(64),identity=buildIdentity('1','1',sha);
test('CI identity increases above initial version 1, includes SHA, rejects invalid values',()=>{
 assert.deepEqual(identity,{code:2,name:'1.0-ci.2-aaaaaaaaaaaa',sha});
 assert.equal(buildIdentity('2','1',sha).code,3);
 assert.equal(buildIdentity('1','100',sha).code,101);
 for(const run of ['0','abc','1.5','2100000000'])assert.throws(()=>buildIdentity(run,'1',sha));
 assert.throws(()=>buildIdentity('1','1','injected'));
});
test('release guard checks all pages and fails on stale version or API failure',async()=>{
 const pages=[{releases:[{buildVersion:'1'}],nextPageToken:'next'},{releases:[{buildVersion:'3'}]}];
 let count=0;
 const request=async url=>{assert.equal(url.hostname,'firebaseappdistribution.googleapis.com');count++;return Response.json(pages.shift());};
 assert.equal(await requireNewRelease(4,'mock-token',request),3);
 assert.equal(count,2);
 await assert.rejects(requireNewRelease(2,'mock-token',async()=>Response.json({releases:[{buildVersion:'2'}]})),/must exceed/);
 await assert.rejects(requireNewRelease(2,'mock-token',async()=>new Response(null,{status:403})),/403/);
 await assert.rejects(requireNewRelease(2,'mock-token',async()=>Response.json({})),/history is missing/);
 await assert.rejects(requireNewRelease(2,'mock-token',async()=>Response.json({releases:[{buildVersion:'bad'}]})),/Invalid/);
});
test('APK verification requires exact package, build code/name and single matching certificate',()=>{
 const badging="package: name='com.valryde.commuter' versionCode='2' versionName='1.0-ci.2-aaaaaaaaaaaa' platformBuildVersionName='16'\n";
 const signature='Signer #1 certificate SHA-256 digest: '+cert+'\n';
 verifyApkMetadata(badging,signature,{...identity,cert});
 assert.throws(()=>verifyApkMetadata(badging.replace('commuter','driver'),signature,{...identity,cert}),/package/);
 assert.throws(()=>verifyApkMetadata(badging,signature,{...identity,cert:'c'.repeat(64)}),/certificate/);
 assert.throws(()=>verifyApkMetadata(badging,signature+signature.replace('#1','#2'),{...identity,cert}),/certificate/);
});

test('private tester list requires exactly three distinct valid emails without exposing them',()=>{
 const emails=['one@example.test','two@example.test','three@example.test'];
 assert.deepEqual(verifyTesterAllowlist(emails.join(',')),emails);
 for(const bad of [undefined,'',emails[0],emails.slice(0,2).join(','),[...emails,'four@example.test'].join(','),
   [emails[0],emails[0].toUpperCase(),emails[2]].join(','),[emails[0],'bad',emails[2]].join(','),
   emails.join(',')+'\n',emails.join(', '),emails.join(',')+','])
  assert.throws(()=>verifyTesterAllowlist(bad),/Exactly three unique approved tester emails/);
});
