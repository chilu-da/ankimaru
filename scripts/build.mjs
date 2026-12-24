import {cp,mkdir,rm} from "node:fs/promises"; import {execFileSync} from "node:child_process"; import {build} from "esbuild";
await rm("dist",{recursive:true,force:true}); await mkdir("dist/assets",{recursive:true}); await cp("public","dist",{recursive:true});
await build({entryPoints:["src/app.jsx"],outfile:"dist/assets/app.js",bundle:true,minify:true,jsx:"automatic",target:"es2022",format:"esm",legalComments:"eof"});
execFileSync("node_modules/.bin/tailwindcss",["-i","src/style.css","-o","dist/assets/app.css","--minify"],{stdio:"inherit"});
