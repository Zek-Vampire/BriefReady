import {jwtVerify} from 'jose'
// Synthetic test protocol only. These claims do not describe Atlassian tokens.
let enabled=false;export function enable(){enabled=true}; export const jiraProfile=()=>!enabled?undefined:({async verify(token:string,raw:Uint8Array){
 const {payload:p,protectedHeader:h}=await jwtVerify(token,new TextEncoder().encode('fixture-only-HMAC-signing-key-32-bytes'),{algorithms:['HS256'],issuer:'test-signer',audience:'test-receiver',requiredClaims:['exp','iat','jti'],maxTokenAge:120,clockTolerance:2})
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('')
 if(Object.keys(h).some(x=>x!=='alg')||p.digest!==digest||!p.site||!p.route||!p.registration)throw Error()
 return {site:p.site,route:p.route,registration:p.registration,delivery:p.jti}
}})
