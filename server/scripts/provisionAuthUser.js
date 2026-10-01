import dotenv from 'dotenv';
import { emitKeypressEvents } from 'node:readline';
dotenv.config({path:new URL('../.env',import.meta.url),quiet:true});

function hiddenPassword(label) {
  if(!process.stdin.isTTY)throw new Error('Use an interactive terminal so the password is not exposed in command history.');
  process.stdout.write(label);emitKeypressEvents(process.stdin);process.stdin.setRawMode(true);process.stdin.resume();
  return new Promise((resolve,reject)=>{
    let value='';
    const finish=()=>{process.stdin.removeListener('keypress',handle);process.stdin.setRawMode(false);process.stdin.pause();process.stdout.write('\n');};
    const handle=(text,key={})=>{
      if(key.ctrl&&key.name==='c'){finish();reject(new Error('Cancelled.'));}
      else if(key.name==='return'){finish();resolve(value);}
      else if(key.name==='backspace')value=value.slice(0,-1);
      else if(text&&!key.ctrl&&!key.meta)value+=text;
    };process.stdin.on('keypress',handle);
  });
}
try {
  const args=process.argv.slice(2),get=k=>args[args.indexOf(k)+1];
  if(!['--email','--name','--role'].every(k=>args.includes(k)))throw new Error('Usage: node server/scripts/provisionAuthUser.js --email EMAIL --name NAME --role student|staff|admin');
  const account={email:get('--email'),name:get('--name'),role:get('--role'),password:await hiddenPassword('Password (hidden, at least 12 characters): ')};
  if(account.password!==await hiddenPassword('Confirm password (hidden): '))throw new Error('Passwords did not match.');
  const {accountInput,createAccount}=await import('../routes/auth.js');
  if(!accountInput(account))throw new Error('Invalid account details. Check the email, role and password length.');
  if(!await createAccount(account))throw new Error('Account already exists; no existing credentials or roles were changed.');
  console.log('Account provisioned. Sign in with the selected role.');
}catch(error){console.error(error.message?.startsWith('Usage:')?error.message:'Provisioning did not complete. Use a valid unique email, role and matching password in an interactive terminal.');process.exitCode=1;}
