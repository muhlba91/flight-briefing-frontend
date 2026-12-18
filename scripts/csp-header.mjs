// prints the header of csp.ts as a Caddyfile directive
import { contentSecurityPolicy } from "../csp.ts";

console.log(`header Content-Security-Policy "${contentSecurityPolicy}"`);
