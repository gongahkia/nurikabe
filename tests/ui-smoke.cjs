const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert=require('node:assert/strict');const fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
 const context=await browser.newContext({viewport:{width:1120,height:900}});
 await context.addInitScript(()=>{
 let n=1; const callbacks={}; const events={}; window.calls=[]; window.sttActive=0; window.sttMaximum=0; window.emitTest=(name,payload)=>callbacks[events[name]]?.({event:name,payload,id:1});
 window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'dashboard'},currentWebview:{label:'dashboard'}},transformCallback:fn=>{const id=n++;callbacks[id]=fn;return id},unregisterCallback:id=>delete callbacks[id],invoke:async(cmd,args={})=>{
 window.calls.push({cmd,args});
 if(cmd==='plugin:event|listen'){events[args.event]=args.handler;return n++;}
 if(cmd==='check_system_audio_access')return true;
 if(cmd==='transcribe_local_audio'){window.sttMaximum=Math.max(window.sttMaximum,++window.sttActive);await new Promise(r=>setTimeout(r,150));window.sttActive--;return 'Speech '+window.calls.filter(c=>c.cmd==='transcribe_local_audio').length;}
 if(cmd==='plugin:sql|load')return 'sqlite:nurikabe.db';
 if(cmd==='plugin:sql|select')return args.query.includes('FROM system_prompts WHERE id')?[{id:1,name:'Coding practice · Python',prompt:'fixture coding prompt'}]:[];
 if(cmd==='plugin:sql|execute')return [1,1];
 if(cmd==='get_app_version')return '0.1.9-personal';
 if(cmd==='local_whisper_status')return {available:true,model_ready:true,python_path:'/test/python',model:'tiny.en'};
 if(cmd==='warmup_local_whisper')return {ok:true};
 if(cmd==='personal_key_get')return 'fixture-key';
 if(cmd==='get_capture_status')return false;
 if(cmd==='get_input_devices'||cmd==='get_output_devices')return [];
 if(cmd==='plugin:window|outer_position')return {x:0,y:0};
 if(cmd==='plugin:window|outer_size')return {width:1120,height:900};
 if(cmd==='plugin:window|scale_factor')return 1;
 if(cmd==='get_vad_config')return {enabled:true};
 return null;
 }};window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};
 });
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:1420/dashboard');
 await page.getByLabel('AI provider',{exact:true}).waitFor();
 await page.getByRole('combobox',{name:'AI provider',exact:true}).click();
 await page.getByRole('option',{name:'OpenAI',exact:true}).click();
 await page.getByLabel('Model',{exact:true}).fill('fixture-model');
 await context.route('https://api.openai.com/**',r=>r.fulfill({status:200,contentType:'text/event-stream',body:'data: {"choices":[{"delta":{"content":"Ready"}}]}\n\ndata: [DONE]\n\n'}));
 await page.getByLabel('API key',{exact:true}).fill('fixture-key');
 await page.getByRole('button',{name:'Save key',exact:true}).click();
 await page.getByText(/^API key saved in (macOS Keychain|system keyring)\.$/).waitFor();
 const saved=await page.evaluate(()=>localStorage.getItem('curl_selected_ai_provider'));
 assert.ok(saved.includes('@keychain:nurikabe.ai.openai'));assert.ok(!saved.includes('fixture-key'));
 await page.getByText('Connected via OpenAI · checked automatically',{exact:true}).waitFor(); // checked automatically after key save
 await page.getByRole('button',{name:'Prepare & use local Whisper',exact:true}).click();
 await page.getByText('Local Whisper is ready. Your first recording can now be transcribed.',{exact:true}).waitFor();
 fs.mkdirSync('tests/artifacts',{recursive:true});
 await page.screenshot({path:'tests/artifacts/setup.png'});
 for(const route of ['/chats','/dev-space','/settings','/audio','/responses','/shortcuts','/screenshot','/system-prompts']){
  await page.goto('http://127.0.0.1:1420'+route);await page.waitForTimeout(150);
  assert.ok(!(await page.locator('body').innerText()).includes('Get License'),route);
 }
 await page.goto('http://127.0.0.1:1420/');
 await page.getByPlaceholder('Ask me anything or @...').fill('Test question');
 await page.getByPlaceholder('Ask me anything or @...').press('Enter');
 await page.getByText('Ready',{exact:true}).first().waitFor();
 assert.ok((await page.evaluate(()=>window.calls)).some(c=>c.cmd==='save_conversation_atomic'));
 await context.route('https://api.openai.com/**',r=>r.fulfill({status:401,body:'Synthetic invalid key'}));
 await page.reload();await page.getByPlaceholder('Ask me anything or @...').fill('Failure test');await page.getByPlaceholder('Ask me anything or @...').press('Enter');
 await page.getByText(/API request failed \(401\)/).first().waitFor();
 assert.ok(!(await page.evaluate(()=>window.calls)).some(c=>c.cmd==='save_conversation_atomic'));
 await page.screenshot({path:'tests/artifacts/error-handling.png'});
 await context.route('https://api.openai.com/**',r=>r.fulfill({status:200,contentType:'text/event-stream',body:'data: {"choices":[{"delta":{"content":"Speech answer"}}]}\n\ndata: [DONE]\n\n'}));
 await page.reload();
 await page.getByTitle('Start system audio capture',{exact:true}).click();
 await page.getByRole('button',{name:'Auto reply',exact:false}).click();
 const wav=fs.readFileSync('tests/fixtures/speech.wav').toString('base64');
 await page.evaluate(wav=>{window.emitTest('speech-detected',wav);window.emitTest('speech-detected',wav);},wav);
 await page.waitForFunction(()=>window.calls.filter(c=>c.cmd==='save_conversation_atomic').length===2);
 const audio=await page.evaluate(()=>({maximum:window.sttMaximum,saves:window.calls.filter(c=>c.cmd==='save_conversation_atomic')}));
 assert.equal(audio.maximum,1);
 assert.deepEqual(audio.saves[1].args.conversation.messages.map(m=>m.role),['user','assistant','user','assistant']);
 await page.getByRole('button',{name:'Stop system audio capture',exact:true}).click();
 await page.waitForTimeout(200);
 const before=await page.evaluate(()=>window.calls.filter(c=>c.cmd==='transcribe_local_audio').length);
 await page.evaluate(wav=>window.emitTest('speech-detected',wav),wav);
 await page.waitForTimeout(250);
 assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.cmd==='transcribe_local_audio').length),before);
 assert.deepEqual(errors,[]);
 fs.writeFileSync('tests/artifacts/ui-results.json',JSON.stringify({passed:true,routes:10,keychainReference:true,successfulChatSaved:true,failedChatNotSaved:true,serializedAudio:true,stoppedAudioIgnored:true,errors},null,2));
 await browser.close();console.log('UI smoke passed: setup, Keychain reference, local speech selection, 10 routes, chat success/error persistence.');
})().catch(e=>{console.error(e);process.exit(1)});
