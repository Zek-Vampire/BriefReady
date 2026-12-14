// Atlassian has not established a usable 3LO claim profile for this deployment.
// The test bundler substitutes a fixture module. No environment value enables it.
export interface JiraIdentity {site:string; route:string; registration:string; delivery:string}
export interface JiraVerifier {verify(token:string,raw:Uint8Array):Promise<JiraIdentity>}
export function jiraProfile():JiraVerifier|undefined{return undefined}
