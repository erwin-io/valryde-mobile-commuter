import {appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const MAX_VERSION_CODE=2100000000;
const RELEASES_URL='https://firebaseappdistribution.googleapis.com/v1/projects/54394136379/apps/1:54394136379:android:fbcf187a2fcd37a6cc791e/releases';
function integer(value,name,min=1) {
  if (typeof value!=='string'||!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value))||Number(value)<min||Number(value)>MAX_VERSION_CODE) {
    throw new Error('Invalid '+name);
  }
  return Number(value);
}
export function buildIdentity(runNumber,offset,sha){
 const code=integer(runNumber,'run number')+integer(offset||'1','version offset');
 if(code>MAX_VERSION_CODE||!/^([a-f0-9]{40})$/.test(sha??''))throw new Error('Invalid build identity');
 return {code,name:'1.0-ci.'+code+'-'+sha.slice(0,12),sha};
}
/** Private tester list lives in the protected environment, never in Git. */
export function verifyTesterAllowlist(value) {
 const emails=typeof value==='string'?value.split(','):[];
 if(emails.length!==3||emails.some(email=>/\s/.test(email)||!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(email))
    ||new Set(emails.map(email=>email.toLowerCase())).size!==emails.length)
  throw new Error('Exactly three unique approved tester emails are required');
 return emails;
}
export async function requireNewRelease(code,token,request=fetch){
 if(!token)throw new Error('Distribution access token unavailable');
 let pageToken=null,max=0;const seen=new Set();
 for(let page=0;page<30;page++){
  const url=new URL(RELEASES_URL);url.searchParams.set('pageSize','100');
  if(pageToken)url.searchParams.set('pageToken',pageToken);
  const response=await request(url,{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw new Error('Firebase release verification HTTP '+response.status);
  const data=await response.json();
  if(!data||typeof data!=='object'||Array.isArray(data)||!Array.isArray(data.releases??[])||
    (data.nextPageToken!==undefined&&typeof data.nextPageToken!=='string'))throw new Error('Invalid Firebase release list');
  for(const release of data.releases??[])max=Math.max(max,integer(release.buildVersion,'Firebase build version'));
  if(!data.nextPageToken){
   if(max===0)throw new Error('Existing Firebase release history is missing; check app identity before distribution');
   if(code<=max)throw new Error('Android versionCode must exceed Firebase releases; raise the configured offset if needed');
   return max;
  }
  pageToken=data.nextPageToken;if(seen.has(pageToken))throw new Error('Firebase release pagination repeated');
  seen.add(pageToken);
 }
 throw new Error('Firebase release verification exceeded safe page limit');
}
export function verifyApkMetadata(badging,signature,expected){
 const matches=[...badging.matchAll(/^package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'/gm)];
 if(matches.length!==1||matches[0][1]!=='com.valryde.commuter'||matches[0][2]!==String(expected.code)||matches[0][3]!==expected.name)
  throw new Error('Unexpected signed APK package/version');
 const normalize=s=>s.replaceAll(':','').trim().toLowerCase();
 const cert=normalize(expected.cert??'');
 if(!/^[a-f0-9]{64}$/.test(cert))throw new Error('Expected signing certificate digest unavailable');
 const digests=[...signature.matchAll(/^Signer #\d+ certificate SHA-256 digest:\s*([a-fA-F0-9:]+)\s*$/gm)];
 if(digests.length!==1||normalize(digests[0][1])!==cert)throw new Error('Signing certificate does not match approved existing release');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const env=process.env,identity=buildIdentity(env.GITHUB_RUN_NUMBER,env.ANDROID_VERSION_CODE_OFFSET,env.GITHUB_SHA);
  if(process.argv[2]==='identity'){
   appendFileSync(env.GITHUB_OUTPUT,'version_code='+identity.code+'\nversion_name='+identity.name+'\n');
  }else if(process.argv[2]==='check-testers'){
   verifyTesterAllowlist(env.FIREBASE_TESTER_EMAILS);
   console.log('Private tester list verified');
  }else if(process.argv[2]==='check-release'){
   await requireNewRelease(identity.code,env.FIREBASE_ACCESS_TOKEN);
   console.log('Firebase versionCode guard passed');
  }else if(process.argv[2]==='verify-apk'){
   const {readFileSync}=await import('node:fs');
   verifyApkMetadata(readFileSync(process.argv[3],'utf8'),readFileSync(process.argv[4],'utf8'),{...identity,cert:env.ANDROID_SIGNING_CERT_SHA256});
   console.log('Android package, build version and approved signer verified');
  }else throw new Error('Unknown distribution verification command');
 }catch(error){console.error(error.message);process.exitCode=1;}
}
