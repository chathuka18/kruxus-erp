import {createInterface} from 'node:readline/promises';
import {stdin,stdout} from 'node:process';
import {access,writeFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
if(Number(process.versions.node.split('.')[0])<22)throw Error('Install Node.js 22 before setup.');
try{await access('.env');console.error('.env already exists. Setup stopped to preserve your settings. Edit it directly, then run npm run bootstrap only for a new database.');process.exit(1);}catch(e){if(e.code!=='ENOENT')throw e;}
const rl=createInterface({input:stdin,output:stdout});
try{
 console.log('KRUXUS local setup. Use a NEW MongoDB test database. Your old MySQL project is not used.');
 const uri=(await rl.question('Paste your MongoDB Atlas connection URI: ')).trim();
 if(!/^mongodb(\+srv)?:\/\//.test(uri)||/[\r\n"']/.test(uri))throw Error('Enter a valid one-line MongoDB URI. URI password characters must be percent-encoded.');
 const database=(await rl.question('New database name [kruxus_mern_test]: ')).trim()||'kruxus_mern_test';if(!/^[a-zA-Z0-9_-]+$/.test(database))throw Error('Use only letters, numbers, underscores or hyphens for the database name.');
 const email=(await rl.question('Your administrator email: ')).trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw Error('Enter a valid email.');
 const password=randomBytes(18).toString('base64url'),secret=randomBytes(48).toString('base64url');
 const vars={MONGODB_URI:uri,MONGODB_DB:database,JWT_SECRET:secret,BOOTSTRAP_EMAIL:email,BOOTSTRAP_PASSWORD:password,PORT:'8080'};
 await writeFile('.env',Object.entries(vars).map(([k,v])=>`${k}=${JSON.stringify(v)}`).join('\n')+'\n',{mode:0o600,flag:'wx'});
 console.log('\nSaved .env. Keep it private.\nAdministrator email: '+email+'\nGenerated administrator password: '+password+'\n\nCopy the password somewhere private. Next run:\nnpm run bootstrap\nnpm run dev\n\nIn a second Terminal in this same folder:\nnpm run frontend');
}catch(e){console.error(e.message);process.exitCode=1;}finally{rl.close();}
