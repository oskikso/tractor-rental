import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
const text=await readFile(new URL('../backend/.env',import.meta.url),'utf8');
for(const line of text.split(/\r?\n/)){const match=line.match(/^([A-Z0-9_]+)=(.*)$/);if(match)process.env[match[1]]=match[2]}
const child=spawn(process.execPath,['backend/server.js'],{stdio:'inherit',env:process.env});
child.on('exit',code=>process.exit(code??1));
