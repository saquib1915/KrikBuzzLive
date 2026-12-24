import { spawn } from 'node:child_process';
import { once } from 'node:events';

// An available port avoids conflicts with other local applications.
process.env.PORT ||= '0';
try {
  const {server}=await import('./server.js');
  if(!server.listening) await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  if(process.env.NO_BROWSER==='1') {
    console.log('Ready at '+url);
  } else {
    console.log('Opening '+url+' in your browser.');
    const command=process.platform==='win32'?'rundll32.exe':process.platform==='darwin'?'open':'xdg-open';
    const args=process.platform==='win32'?['url.dll,FileProtocolHandler',url]:[url];
    const browser=spawn(command,args,{stdio:'ignore',windowsHide:true,detached:true});
    browser.on('error',()=>console.log('Open '+url+' in your browser.'));
    browser.on('exit',code=>{if(code)console.log('Open '+url+' in your browser.');});
    browser.unref();
  }
} catch(error) {
  console.error('Could not launch Krikbuzz Live:',error.message);
  process.exitCode=1;
}
